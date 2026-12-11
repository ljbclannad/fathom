import { asJson, getSql, toIso, toIsoOrNull } from '../db';
import { sendWebhookPayload } from '../routes/webhooks';
import type { DigestItem, ItemAskResponse, WorkerEnv } from '../types';
import type { SecurityReport } from './securityScanner';

type DbRow = Record<string, unknown>;

export const QA_FALLBACK_MODEL_NAME = 'extractive-fallback-v1';

const DEFAULT_LLM_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_LLM_MODEL = 'gpt-4o-mini';

const WORD_REGEX = /[a-zA-Z0-9_-]{2,}|[\u4e00-\u9fff]{2,}/g;
const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'what',
  'when',
  'where',
  'which',
  'how',
  'why',
  'does',
  'do',
  'is',
  'are',
  'was',
  'were',
  'can',
  'could',
  'should',
  'would',
  'about',
  'into',
  'your',
  'their',
  'have',
  'has',
  'had',
  'not',
  'but',
  'you',
  'its',
  'it',
  'in',
  'on',
  'of',
  'to',
  'as',
  'at',
  'by',
  'or',
  'an',
  'be',
  'we',
  'they',
]);

interface QaItemContext {
  id: number;
  title: string;
  canonicalUrl: string;
  contentType: string;
  provenance: string;
  author: string;
  rawSummary: string;
  rawContent: string;
  metadata: Record<string, unknown>;
}

interface QaAnalysisContext {
  oneLiner: string;
  verdict: string;
  score: number;
  highlights: string[];
  fitScenarios: string;
  securityReport: SecurityReport | null;
}

interface ScoredPassage {
  label: string;
  text: string;
  score: number;
}

function truncateText(value: string, max: number): string {
  if (!value) return '';
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

function extractKeywords(lowerQuestion: string): string[] {
  const keywords = new Set<string>();
  const matches = lowerQuestion.match(WORD_REGEX) ?? [];
  for (const token of matches) {
    if (!STOP_WORDS.has(token)) {
      keywords.add(token);
    }
  }
  return Array.from(keywords);
}

function containsAny(text: string, needles: string[]): boolean {
  return needles.some((n) => text.includes(n));
}

function splitIntoPassages(text: string): string[] {
  const passages: string[] = [];
  for (const block of text.split(/\r?\n+/)) {
    const trimmed = block.replace(/^#+\s*/, '').replace(/^[-*]\s*/, '').trim();
    if (trimmed.length < 12 || trimmed.startsWith('```') || trimmed === '---') {
      continue;
    }
    if (trimmed.length <= 360) {
      passages.push(trimmed);
    } else {
      for (const sentence of trimmed.split(/(?<=[.!?。！？])\s+/)) {
        const s = sentence.trim();
        if (s.length >= 12) passages.push(s);
      }
    }
  }
  return passages;
}

function addCandidate(
  out: ScoredPassage[],
  seen: Set<string>,
  label: string,
  rawText: string | null | undefined,
  keywords: string[],
  baseBoost: number
): void {
  if (!rawText) return;
  const clean = rawText.replace(/\s+/g, ' ').trim();
  const key = clean.toLowerCase();
  if (clean.length < 8 || seen.has(key)) return;
  seen.add(key);

  let score = baseBoost;
  for (const kw of keywords) {
    if (key.includes(kw)) score += 3;
  }
  out.push({ label, text: truncateText(clean, 360), score });
}

export function buildExtractiveFallbackAnswer(
  item: QaItemContext,
  analysis: QaAnalysisContext | null,
  question: string
): string {
  const lowerQuestion = question.toLowerCase();
  const keywords = extractKeywords(lowerQuestion);

  const asksSecurity = containsAny(lowerQuestion, [
    'security',
    'risk',
    'safe',
    'audit',
    'danger',
    'injection',
    '安全',
    '风险',
  ]);
  const asksFit = containsAny(lowerQuestion, [
    'fit',
    'scenario',
    'use case',
    'who',
    'when',
    '适用',
    '场景',
  ]);
  const asksSummary = containsAny(lowerQuestion, [
    'summary',
    'tldr',
    'overview',
    'about',
    'what is',
    '总结',
    '概述',
  ]);

  const candidates: ScoredPassage[] = [];
  const seen = new Set<string>();

  if (analysis) {
    addCandidate(
      candidates,
      seen,
      'Verification Summary',
      analysis.oneLiner,
      keywords,
      asksSummary ? 4 : 1
    );
    for (const h of analysis.highlights) {
      addCandidate(candidates, seen, 'Verified Highlight', h, keywords, 1);
    }
    addCandidate(
      candidates,
      seen,
      'Fit Scenarios',
      analysis.fitScenarios,
      keywords,
      asksFit ? 5 : 1
    );
    if (analysis.securityReport) {
      const sr = analysis.securityReport;
      const secSummary = `Security scan risk level: ${sr.risk_level} (SKILL.md present: ${sr.has_skill_md}, findings: ${sr.findings.length}).`;
      addCandidate(candidates, seen, 'Security Scan', secSummary, keywords, asksSecurity ? 6 : 0);
      for (const f of sr.findings) {
        addCandidate(
          candidates,
          seen,
          'Security Finding',
          `[${f.severity}] ${f.title} — ${f.recommendation}`,
          keywords,
          asksSecurity ? 6 : 0
        );
      }
    }
  }

  addCandidate(candidates, seen, 'Summary', item.rawSummary, keywords, asksSummary ? 3 : 1);

  if (item.rawContent) {
    for (const segment of splitIntoPassages(item.rawContent)) {
      addCandidate(candidates, seen, 'Content Excerpt', segment, keywords, 0);
    }
  }

  const skillMd = item.metadata?.skill_md_content;
  if (typeof skillMd === 'string' && skillMd.trim()) {
    for (const segment of splitIntoPassages(skillMd)) {
      addCandidate(candidates, seen, 'SKILL.md Excerpt', segment, keywords, 0);
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  let topMatches = candidates.filter((p) => p.score > 0).slice(0, 4);
  if (topMatches.length === 0) {
    topMatches = candidates.slice(0, 3);
  }

  const lines: string[] = [`**Grounded Answer for:** ${item.title}`, ''];
  if (analysis) {
    lines.push(`- **Verdict:** \`${analysis.verdict}\` (Score ${analysis.score}/100)`);
  }
  if (topMatches.length === 0) {
    lines.push(
      '',
      `No stored content excerpts were available to match your question directly. Inspect the original source at ${item.canonicalUrl}.`
    );
  } else {
    lines.push('', '### Most Relevant Excerpts');
    for (const match of topMatches) {
      lines.push(`- **${match.label}:** ${match.text}`);
    }
  }
  lines.push(
    '',
    '_Generated via deterministic extractive fallback (configure `FATHOM_LLM_API_KEY` for generative LLM Q&A)._'
  );
  return lines.join('\n');
}

async function callQaLlm(
  env: WorkerEnv,
  item: QaItemContext,
  analysis: QaAnalysisContext | null,
  question: string
): Promise<string> {
  const apiKey = env.FATHOM_LLM_API_KEY?.trim() ?? '';
  const baseUrl = (env.FATHOM_LLM_BASE_URL?.trim() || DEFAULT_LLM_BASE_URL).replace(/\/+$/, '');
  const model = env.FATHOM_LLM_MODEL?.trim() || DEFAULT_LLM_MODEL;

  const ctxLines: string[] = [
    `Title: ${item.title}`,
    `URL: ${item.canonicalUrl}`,
    `Type: ${item.contentType} | Provenance: ${item.provenance} | Author: ${item.author}`,
  ];
  if (analysis) {
    ctxLines.push(`Verdict: ${analysis.verdict} (Score: ${analysis.score}/100)`);
    ctxLines.push(`One-liner: ${analysis.oneLiner}`);
    if (analysis.highlights.length > 0) {
      ctxLines.push(`Highlights: ${analysis.highlights.join(' | ')}`);
    }
    if (analysis.fitScenarios) {
      ctxLines.push(`Fit Scenarios: ${analysis.fitScenarios}`);
    }
    if (analysis.securityReport) {
      ctxLines.push(
        `Security Risk: ${analysis.securityReport.risk_level} (findings: ${analysis.securityReport.findings.length})`
      );
    }
  }
  if (item.rawSummary) {
    ctxLines.push('', 'Summary:', item.rawSummary);
  }
  if (item.rawContent) {
    ctxLines.push('', 'Content / README:', item.rawContent.slice(0, 7500));
  }

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        {
          role: 'system',
          content:
            "You are Fathom, a concise staff-engineer reading assistant. Answer the user's question strictly " +
            'using the provided article/README and analysis context. Quote concrete details and say clearly ' +
            'if the context does not contain the answer.',
        },
        {
          role: 'user',
          content: `Context:\n${ctxLines.join('\n')}\n\nQuestion:\n${question}`,
        },
      ],
    }),
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    throw new Error(`LLM Q&A HTTP ${response.status}`);
  }
  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return payload?.choices?.[0]?.message?.content?.trim() ?? '';
}

export async function askAboutItem(
  env: WorkerEnv,
  itemId: number,
  question: string
): Promise<ItemAskResponse | null> {
  const trimmedQuestion = question?.trim() ?? '';
  if (!trimmedQuestion) {
    throw new Error('Question must not be blank');
  }

  const sql = getSql(env);
  const rows = (await sql`
    SELECT
      i.*,
      a.one_liner,
      a.verdict,
      a.score,
      a.highlights_json,
      a.fit_scenarios,
      a.security_report_json
    FROM items i
    LEFT JOIN item_analyses a ON a.item_id = i.id
    WHERE i.id = ${itemId}
    LIMIT 1
  `) as DbRow[];

  const row = rows[0];
  if (!row) return null;

  const item: QaItemContext = {
    id: Number(row.id),
    title: String(row.title ?? ''),
    canonicalUrl: String(row.canonical_url ?? ''),
    contentType: String(row.content_type ?? 'article'),
    provenance: String(row.provenance ?? 'community'),
    author: String(row.author ?? ''),
    rawSummary: String(row.raw_summary ?? ''),
    rawContent: String(row.raw_content ?? ''),
    metadata: asJson<Record<string, unknown>>(row.metadata_json, {}),
  };

  const hasAnalysis = row.one_liner != null || row.verdict != null;
  const analysis: QaAnalysisContext | null = hasAnalysis
    ? {
        oneLiner: String(row.one_liner ?? ''),
        verdict: String(row.verdict ?? 'skim'),
        score: Number(row.score ?? 50),
        highlights: asJson<string[]>(row.highlights_json, []),
        fitScenarios: String(row.fit_scenarios ?? ''),
        securityReport: asJson<SecurityReport | null>(row.security_report_json, null),
      }
    : null;

  if (env.FATHOM_LLM_API_KEY?.trim()) {
    try {
      const llmAnswer = await callQaLlm(env, item, analysis, trimmedQuestion);
      if (llmAnswer) {
        return {
          answer: llmAnswer,
          modelName: env.FATHOM_LLM_MODEL?.trim() || DEFAULT_LLM_MODEL,
        };
      }
    } catch {
      // fall through to extractive fallback
    }
  }

  return {
    answer: buildExtractiveFallbackAnswer(item, analysis, trimmedQuestion),
    modelName: QA_FALLBACK_MODEL_NAME,
  };
}

// =============================================================================
// Daily Digest Service
// =============================================================================

interface DigestCandidate {
  itemId: number;
  title: string;
  canonicalUrl: string;
  rawSummary: string;
  sourceName: string;
  packCode: string;
  score: number;
  verdict: string;
  oneLiner: string;
  highlights: string[];
  securityReport: SecurityReport | null;
  effectiveTime: string;
}

function formatDateOnly(val: unknown): string {
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === 'string' && val.trim()) {
    const trimmed = val.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      return trimmed.slice(0, 10);
    }
    const ms = Date.parse(trimmed);
    if (!Number.isNaN(ms)) return new Date(ms).toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

function mapDigestRow(row: DbRow): DigestItem {
  return {
    id: Number(row.id),
    digestDate: formatDateOnly(row.digest_date),
    title: String(row.title ?? ''),
    summaryMarkdown: String(row.summary_markdown ?? ''),
    itemCount: Number(row.item_count ?? 0),
    mustReadCount: Number(row.must_read_count ?? 0),
    topItems: asJson<DigestItem['topItems']>(row.top_items_json, []),
    pushedAt: toIsoOrNull(row.pushed_at),
    createdAt: toIso(row.created_at),
  };
}

export async function listDigests(env: WorkerEnv, limit = 30): Promise<DigestItem[]> {
  const sql = getSql(env);
  const max = limit <= 0 ? 30 : Math.min(Math.trunc(limit), 100);
  const rows = (await sql`
    SELECT * FROM daily_digests
    ORDER BY digest_date DESC, created_at DESC
    LIMIT ${max}
  `) as DbRow[];
  return rows.map(mapDigestRow);
}

function appendCandidateEntry(lines: string[], rank: number, c: DigestCandidate): void {
  lines.push(
    `${rank}. **[${c.title}](${c.canonicalUrl})** — Score \`${c.score}/100\` · \`${c.packCode}\` · ${c.sourceName}`
  );
  const oneLiner = c.oneLiner || c.rawSummary;
  if (oneLiner) {
    lines.push(`   - ${oneLiner.trim()}`);
  }
  if (c.highlights.length > 0) {
    lines.push(`   - Key takeaway: ${c.highlights[0]}`);
  }
  lines.push('');
}

export function buildDeterministicDigestMarkdown(
  digestDate: string,
  hours: number,
  totalCount: number,
  mustReadCount: number,
  topCandidates: DigestCandidate[]
): string {
  const lines: string[] = [
    `# Fathom Daily Signal Digest — ${digestDate}`,
    '',
    `> Window: Last **${hours}h** | Signals Captured: **${totalCount}** | Must-Read: **${mustReadCount}**`,
    '',
  ];

  if (topCandidates.length === 0) {
    lines.push(
      `No new developer signals were captured in the last ${hours} hours. Run a source fetch or expand the digest time window.`
    );
    return `${lines.join('\n')}\n`;
  }

  const mustReads = topCandidates.filter((c) => c.verdict.toLowerCase() === 'must_read');
  const notable = topCandidates.filter(
    (c) => c.verdict.toLowerCase() !== 'must_read' && c.verdict.toLowerCase() !== 'skip'
  );
  const securityAlerts = topCandidates.filter((c) => {
    const risk = c.securityReport?.risk_level?.toLowerCase();
    return risk === 'high' || risk === 'medium';
  });

  if (mustReads.length > 0) {
    lines.push('## Must-Read Signals', '');
    mustReads.forEach((c, idx) => appendCandidateEntry(lines, idx + 1, c));
  }

  if (notable.length > 0) {
    lines.push('## Worth Skimming', '');
    notable.forEach((c, idx) => appendCandidateEntry(lines, idx + 1, c));
  }

  if (securityAlerts.length > 0) {
    lines.push('## Security & Hygiene Alerts', '');
    for (const c of securityAlerts) {
      const sr = c.securityReport!;
      lines.push(
        `- **${c.title}** (\`${sr.risk_level}\` risk, ${sr.findings.length} finding(s)) — ${c.canonicalUrl}`
      );
    }
    lines.push('');
  }

  const byPack = new Map<string, number>();
  for (const c of topCandidates) {
    byPack.set(c.packCode, (byPack.get(c.packCode) ?? 0) + 1);
  }
  lines.push('## Signal Breakdown', '');
  for (const [pack, count] of byPack.entries()) {
    lines.push(`- \`${pack}\`: ${count} top item(s)`);
  }

  return `${lines.join('\n')}\n`;
}

export function buildDigestSystemPrompt(analysisLanguage?: string | null): string {
  const normalizedLang = analysisLanguage?.trim() || 'zh-CN';
  const lower = normalizedLang.toLowerCase();
  if (lower.startsWith('zh')) {
    return (
      'You are Fathom, an engineering signal curator. Write a crisp, scannable Markdown daily digest ' +
      'in natural technical Simplified Chinese (简体中文) for staff engineers covering the provided signals. ' +
      'Preserve original English technical nouns, identifiers, and proper names verbatim ' +
      '(e.g., SKILL.md, MCP, Worktree, FlashMLA, framework/model/library names). ' +
      'Group into 必读精选 (Must-Read Highlights), 值得速览 (Notable Signals), and 关键趋势 (Key Themes). ' +
      "Include markdown links to each item's URL and keep every bullet concrete."
    );
  }
  if (lower.startsWith('en')) {
    return (
      'You are Fathom, an engineering signal curator. Write a crisp, scannable Markdown daily digest ' +
      'in concise technical English for staff engineers covering the provided signals. ' +
      'Group into Must-Read Highlights, Notable Signals, and Key Themes. ' +
      "Include markdown links to each item's URL and keep every bullet concrete."
    );
  }
  return (
    'You are Fathom, an engineering signal curator. Write a crisp, scannable Markdown daily digest ' +
    `in natural technical ${normalizedLang} for staff engineers covering the provided signals, ` +
    'preserving original English technical nouns and framework/model names. ' +
    'Group into Must-Read Highlights, Notable Signals, and Key Themes. ' +
    "Include markdown links to each item's URL and keep every bullet concrete."
  );
}

async function generateDigestMarkdownWithLlm(
  env: WorkerEnv,
  digestDate: string,
  hours: number,
  itemCount: number,
  mustReadCount: number,
  topSlice: DigestCandidate[]
): Promise<string> {
  const apiKey = env.FATHOM_LLM_API_KEY?.trim() ?? '';
  const baseUrl = (env.FATHOM_LLM_BASE_URL?.trim() || DEFAULT_LLM_BASE_URL).replace(/\/+$/, '');
  const model = env.FATHOM_LLM_MODEL?.trim() || DEFAULT_LLM_MODEL;

  const ctxLines: string[] = [
    `Digest Date: ${digestDate}, Window: ${hours}h, Total Items: ${itemCount}, Must-Read Count: ${mustReadCount}`,
    '',
  ];
  for (const c of topSlice) {
    ctxLines.push(`- Title: ${c.title}`);
    ctxLines.push(`  URL: ${c.canonicalUrl}`);
    ctxLines.push(`  Pack: ${c.packCode} | Verdict: ${c.verdict} | Score: ${c.score}`);
    if (c.oneLiner) ctxLines.push(`  One-liner: ${c.oneLiner}`);
    if (c.highlights.length > 0) {
      ctxLines.push(`  Highlights: ${c.highlights.join('; ')}`);
    }
  }

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      temperature: 0.3,
      messages: [
        {
          role: 'system',
          content: buildDigestSystemPrompt(env.FATHOM_ANALYSIS_LANGUAGE),
        },
        {
          role: 'user',
          content: ctxLines.join('\n'),
        },
      ],
    }),
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    throw new Error(`LLM digest HTTP ${response.status}`);
  }
  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return payload?.choices?.[0]?.message?.content?.trim() ?? '';
}

export async function generateDigest(
  env: WorkerEnv,
  options?: { hours?: number; push?: boolean }
): Promise<DigestItem> {
  const hours =
    options?.hours && options.hours > 0 ? Math.min(Math.trunc(options.hours), 720) : 24;
  const push = Boolean(options?.push);
  const cutoffIso = new Date(Date.now() - hours * 3_600_000).toISOString();
  const digestDate = new Date().toISOString().slice(0, 10);

  const sql = getSql(env);
  const rows = (await sql`
    SELECT
      i.id,
      i.title,
      i.canonical_url,
      i.raw_summary,
      i.metadata_json,
      i.published_at,
      i.fetched_at,
      s.name AS source_name,
      s.pack_code AS source_pack_code,
      a.one_liner,
      a.verdict,
      a.score,
      a.highlights_json,
      a.security_report_json
    FROM items i
    LEFT JOIN sources s ON s.id = i.source_id
    LEFT JOIN item_analyses a ON a.item_id = i.id
    WHERE COALESCE(i.published_at, i.fetched_at) >= ${cutoffIso}::timestamptz
    ORDER BY COALESCE(a.score, 50) DESC, COALESCE(i.published_at, i.fetched_at) DESC
  `) as DbRow[];

  const candidates: DigestCandidate[] = rows.map((row) => {
    const metadata = asJson<Record<string, unknown>>(row.metadata_json, {});
    const packCode =
      typeof row.source_pack_code === 'string' && row.source_pack_code.trim()
        ? row.source_pack_code
        : typeof metadata.pack_code === 'string' && metadata.pack_code.trim()
          ? metadata.pack_code
          : 'ai_agent';
    return {
      itemId: Number(row.id),
      title: String(row.title ?? ''),
      canonicalUrl: String(row.canonical_url ?? ''),
      rawSummary: String(row.raw_summary ?? ''),
      sourceName:
        typeof row.source_name === 'string' && row.source_name.trim()
          ? row.source_name
          : 'Manual Ingest',
      packCode,
      score: row.score == null ? 50 : Number(row.score),
      verdict: row.verdict == null ? 'skim' : String(row.verdict),
      oneLiner: String(row.one_liner ?? row.raw_summary ?? ''),
      highlights: asJson<string[]>(row.highlights_json, []),
      securityReport: asJson<SecurityReport | null>(row.security_report_json, null),
      effectiveTime: toIso(row.published_at ?? row.fetched_at),
    };
  });

  const itemCount = candidates.length;
  const mustReadCount = candidates.filter((c) => c.verdict.toLowerCase() === 'must_read').length;
  const topSlice = candidates.slice(0, 10);

  const topItemsJson = topSlice.map((c) => ({
    itemId: c.itemId,
    title: c.title,
    canonicalUrl: c.canonicalUrl,
    url: c.canonicalUrl,
    packCode: c.packCode,
    sourceName: c.sourceName,
    verdict: c.verdict,
    score: c.score,
    oneLiner: c.oneLiner,
    publishedAt: c.effectiveTime,
  }));

  const title = `Fathom Daily Signal Digest — ${digestDate}`;
  let summaryMarkdown = '';
  if (env.FATHOM_LLM_API_KEY?.trim() && topSlice.length > 0) {
    try {
      summaryMarkdown = await generateDigestMarkdownWithLlm(
        env,
        digestDate,
        hours,
        itemCount,
        mustReadCount,
        topSlice
      );
    } catch {
      // fall back to deterministic template
    }
  }
  if (!summaryMarkdown) {
    summaryMarkdown = buildDeterministicDigestMarkdown(
      digestDate,
      hours,
      itemCount,
      mustReadCount,
      topSlice
    );
  }

  const inserted = (await sql`
    INSERT INTO daily_digests (
      digest_date,
      title,
      summary_markdown,
      item_count,
      must_read_count,
      top_items_json,
      created_at
    )
    VALUES (
      ${digestDate}::date,
      ${title},
      ${summaryMarkdown},
      ${itemCount},
      ${mustReadCount},
      ${JSON.stringify(topItemsJson)}::jsonb,
      NOW()
    )
    RETURNING *
  `) as DbRow[];

  let digestRow = inserted[0];
  const digestId = Number(digestRow.id);

  if (push) {
    const enabledWebhooks = (await sql`
      SELECT id, name, provider, webhook_url
      FROM webhooks
      WHERE enabled = TRUE
      ORDER BY id ASC
    `) as DbRow[];

    let pushedSuccess = 0;
    for (const wh of enabledWebhooks) {
      const whId = Number(wh.id);
      const provider = String(wh.provider ?? 'generic');
      const webhookUrl = String(wh.webhook_url ?? '');
      try {
        const res = await sendWebhookPayload(provider, webhookUrl, title, summaryMarkdown);
        if (res.ok) pushedSuccess++;
        await sql`
          UPDATE webhooks
          SET
            last_pushed_at = NOW(),
            last_status = ${res.ok ? 'ok' : 'error'},
            last_error = ${res.ok ? null : truncateText(res.message, 500)},
            updated_at = NOW()
          WHERE id = ${whId}
        `;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await sql`
          UPDATE webhooks
          SET
            last_pushed_at = NOW(),
            last_status = 'error',
            last_error = ${truncateText(msg, 500)},
            updated_at = NOW()
          WHERE id = ${whId}
        `.catch(() => {});
      }
    }

    if (pushedSuccess > 0) {
      const updated = (await sql`
        UPDATE daily_digests
        SET pushed_at = NOW()
        WHERE id = ${digestId}
        RETURNING *
      `) as DbRow[];
      if (updated[0]) {
        digestRow = updated[0];
      }
    }
  }

  return mapDigestRow(digestRow);
}
