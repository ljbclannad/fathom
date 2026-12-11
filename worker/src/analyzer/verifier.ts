import type { WorkerEnv } from '../types';
import type { SecurityReport } from './securityScanner';

export interface VerifiableItem {
  id?: number;
  canonicalUrl: string;
  contentType: string;
  provenance: string;
  title: string;
  author: string;
  rawSummary: string;
  rawContent: string;
  metadata: Record<string, unknown>;
}

export interface VerificationResult {
  oneLiner: string;
  verdict: 'must_read' | 'skim' | 'skip';
  score: number;
  highlights: string[];
  fitScenarios: string;
  tags: string[];
  securityReport: SecurityReport;
  securitySummary: string;
  modelName: string;
  analyzedAt: string;
}

const DEFAULT_LLM_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_LLM_MODEL = 'gpt-4o-mini';

const TECHNICAL_SIGNAL_MARKERS: readonly string[] = [
  'technical report',
  'system card',
  'model card',
  'architecture',
  'benchmark',
  'evals',
  'evaluation',
  'postmortem',
  'harness',
  'agent',
  'skill.md',
  'agent skill',
  'mcp',
  'sandbox',
  'context engineering',
  'inference',
  'kernel',
  'quantization',
  'fine-tuning',
  'reinforcement learning',
  'rlhf',
  'reasoning',
  'world model',
  'open weights',
  'open-weights',
  'arxiv',
  'ablation',
  'latency',
  'throughput',
  'compiler',
  'migrating',
  'tool use',
  'memory',
  'transformer',
  'moe',
  'mixture-of-experts',
];

const PR_FLUFF_MARKERS: readonly string[] = [
  'investing in',
  'honoring',
  'celebrating',
  'partners with',
  'partnership with',
  'announces partnership',
  'strategic partnership',
  'sponsoring',
  'sponsorship',
  'demo day',
  'summit',
  'conference recap',
  'expanding our office',
  'new office',
  'joins our board',
  'board of directors',
  'human rights',
  'philanthropy',
  'nonprofit',
  'climate and nature',
  'fireside chat',
  'press release',
  'customer story',
  'pricing plan',
  'enterprise plan',
  'subscription plan',
  'try your',
  'webinar',
  'award',
  'welcomes our new',
];

function toInt(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number.parseInt(value.trim(), 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function toStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((v) => String(v)).filter((s) => s.trim().length > 0);
}

function buildSignalCorpus(item: VerifiableItem): string {
  const title = item.title ?? '';
  const summary = item.rawSummary ?? '';
  const content = (item.rawContent ?? '').slice(0, 1500);
  return `${title} ${summary} ${content}`.toLowerCase();
}

function countDistinctMatches(corpus: string, markers: readonly string[]): number {
  let count = 0;
  for (const marker of markers) {
    if (corpus.includes(marker)) count++;
  }
  return count;
}

function buildSecuritySummary(securityReport: SecurityReport): string {
  if (securityReport.findings.length > 0) {
    return `Security scan flagged ${securityReport.findings.length} finding(s) at ${securityReport.risk_level} risk.`;
  }
  if (securityReport.has_skill_md) {
    return 'SKILL.md inspected with zero risky shell or prompt-injection rule matches.';
  }
  return `Deterministic security scan: ${securityReport.risk_level} risk (0 findings).`;
}

function buildOneLiner(
  item: VerifiableItem,
  stars: number,
  hnPoints: number,
  upvotes: number,
  securityReport: SecurityReport
): string {
  if (item.rawSummary && item.rawSummary.trim()) {
    const summary = item.rawSummary.replace(/\s+/g, ' ').trim();
    return summary.length > 165 ? `${summary.slice(0, 162)}...` : summary;
  }
  if (stars > 0) {
    return `${item.title} (${stars} GitHub stars) — ${item.contentType} signal with ${securityReport.risk_level} security risk.`;
  }
  if (hnPoints > 0) {
    return `${item.title} (${hnPoints} HN points) — community-validated developer signal.`;
  }
  if (upvotes > 0) {
    return `${item.title} (${upvotes} Hugging Face upvotes) — high-traction research paper.`;
  }
  return `${item.title} — captured for engineering verification.`;
}

function buildHighlights(
  item: VerifiableItem,
  meta: Record<string, unknown>,
  stars: number,
  hnPoints: number,
  upvotes: number,
  detectedFiles: string[],
  securityReport: SecurityReport,
  isLikelyPrFluff: boolean
): string[] {
  const highlights: string[] = [
    `Provenance classified as ${item.provenance} (${item.contentType}).`,
  ];
  if (stars > 0) {
    const lang = typeof meta.language === 'string' ? meta.language.trim() : '';
    highlights.push(
      `GitHub traction: ${stars.toLocaleString('en-US')} stars${
        lang ? ` · Primary language: ${lang}` : ''
      }.`
    );
  }
  if (hnPoints > 0) {
    highlights.push(
      `Community traction: ${hnPoints} Hacker News points (${toInt(meta.hn_comments)} comments).`
    );
  }
  if (upvotes > 0) {
    const arxivId = typeof meta.arxivId === 'string' ? meta.arxivId.trim() : '';
    highlights.push(
      `Hugging Face Daily Papers traction: ${upvotes} upvotes${
        arxivId ? ` · arXiv:${arxivId}` : ''
      }.`
    );
  }
  if (typeof meta.githubRepo === 'string' && meta.githubRepo.trim()) {
    highlights.push(`Includes public code repository: ${meta.githubRepo.trim()}.`);
  }
  if (isLikelyPrFluff) {
    highlights.push(
      'Down-ranked as likely corporate PR, marketing, or event-only announcement with low technical depth.'
    );
  }
  if (detectedFiles.length > 0) {
    highlights.push(`Key repository artifacts detected: ${detectedFiles.join(', ')}.`);
  }
  if (securityReport.findings.length > 0) {
    highlights.push(
      `Security scanner flagged ${securityReport.findings.length} rule match(es) — highest risk: ${securityReport.risk_level}.`
    );
  } else if (securityReport.has_skill_md) {
    highlights.push('SKILL.md inspected with zero risky shell/exfiltration rule matches.');
  }
  return highlights;
}

function inferTags(
  item: VerifiableItem,
  meta: Record<string, unknown>,
  securityReport: SecurityReport
): string[] {
  const tags = new Set<string>();
  if (item.contentType) tags.add(item.contentType.toLowerCase());
  const corpus = `${item.title ?? ''} ${item.rawSummary ?? ''}`.toLowerCase();
  if (corpus.includes('mcp')) tags.add('mcp');
  if (corpus.includes('skill')) tags.add('agent-skills');
  if (corpus.includes('harness')) tags.add('harness');
  if (corpus.includes('eval')) tags.add('evals');
  if (corpus.includes('agent')) tags.add('ai-agents');
  if (corpus.includes('rag') || corpus.includes('pgvector')) tags.add('retrieval');
  if (corpus.includes('show hn')) tags.add('show-hn');
  if (corpus.includes('system card')) tags.add('system-card');
  if (corpus.includes('technical report')) tags.add('technical-report');
  if (corpus.includes('benchmark')) tags.add('benchmarks');
  if ('arxivId' in meta || toInt(meta.upvotes) > 0) tags.add('paper');
  if (securityReport.has_skill_md) tags.add('skill-md');
  const lang = typeof meta.language === 'string' ? meta.language.trim().toLowerCase() : '';
  if (lang && lang !== 'null') tags.add(lang);
  return Array.from(tags).slice(0, 5);
}

function buildFitScenarios(
  item: VerifiableItem,
  securityReport: SecurityReport,
  isLikelyPrFluff: boolean
): string {
  if (securityReport.risk_level === 'high') {
    return 'Inspect in an isolated sandbox first — automated security rules flagged potentially dangerous commands or prompt-injection patterns.';
  }
  if (isLikelyPrFluff) {
    return 'Likely non-technical corporate PR or event news — safe to skip unless tracking organizational announcements.';
  }
  switch ((item.contentType || 'article').toLowerCase()) {
    case 'skill':
      return 'Teams adopting portable Agent Skills (SKILL.md) who want auditable tool instructions before enabling them in coding agents.';
    case 'harness':
      return 'Engineers designing agent runtimes, MCP tool servers, sandboxes, or reliable multi-step execution harnesses.';
    case 'agent':
      return 'Developers evaluating autonomous coding agents, workflow orchestration loops, and human-in-the-loop ergonomics.';
    case 'repo':
      return 'Builders studying clean OSS system architecture, developer UX, or self-hostable infrastructure patterns.';
    default:
      return 'Engineers staying sharp on production LLM engineering, evals, context design, and practical AI architecture.';
  }
}

export function analyzeItemHeuristically(
  item: VerifiableItem,
  securityReport: SecurityReport
): VerificationResult {
  const meta = item.metadata ?? {};
  const stars = toInt(meta.stars);
  const hnPoints = toInt(meta.hn_points);
  const upvotes = toInt(meta.upvotes);
  const githubRepo = typeof meta.githubRepo === 'string' ? meta.githubRepo.trim() : '';
  const detectedFiles = toStringList(meta.detected_files);

  const signalCorpus = buildSignalCorpus(item);
  const technicalMatches = countDistinctMatches(signalCorpus, TECHNICAL_SIGNAL_MARKERS);
  const prFluffMatches = countDistinctMatches(signalCorpus, PR_FLUFF_MARKERS);
  const hasPaperSignal = upvotes > 0 || 'arxivId' in meta;
  const isLikelyPrFluff =
    prFluffMatches > 0 && technicalMatches === 0 && stars < 50 && upvotes < 15;

  let score = 58;
  const prov = (item.provenance || '').toLowerCase();
  if (prov === 'official') score += 16;
  else if (prov === 'engineering_blog') score += 14;
  else if (prov === 'github_radar') score += 6;

  if (stars >= 5000) score += 18;
  else if (stars >= 1000) score += 14;
  else if (stars >= 200) score += 9;
  else if (stars >= 50) score += 4;

  if (hnPoints >= 200) score += 16;
  else if (hnPoints >= 80) score += 10;
  else if (hnPoints >= 40) score += 5;

  if (upvotes >= 100) score += 22;
  else if (upvotes >= 50) score += 16;
  else if (upvotes >= 30) score += 12;
  else if (upvotes >= 10) score += 6;

  if (hasPaperSignal && githubRepo) {
    score += 4;
  }

  if (technicalMatches >= 2) score += 10;
  else if (technicalMatches === 1) score += 5;

  if (isLikelyPrFluff) {
    score -= 34;
  } else if (prFluffMatches > 0 && technicalMatches === 1 && stars < 50 && upvotes < 15) {
    score -= 16;
  }

  if (securityReport.has_skill_md) score += 5;
  if (
    detectedFiles.some(
      (f) => f.toLowerCase() === 'agents.md' || f.toLowerCase() === 'mcp.json'
    )
  ) {
    score += 4;
  }
  if (detectedFiles.some((f) => f.toLowerCase().includes('test'))) {
    score += 4;
  }

  if (securityReport.risk_level === 'high') {
    score -= 18;
  } else if (securityReport.risk_level === 'medium') {
    score -= 6;
  }

  score = Math.max(15, Math.min(97, score));

  let verdict: 'must_read' | 'skim' | 'skip';
  if (securityReport.risk_level === 'high' && score < 65) {
    verdict = 'skip';
  } else if (score >= 78) {
    verdict = 'must_read';
  } else if (score >= 55) {
    verdict = 'skim';
  } else {
    verdict = 'skip';
  }

  return {
    oneLiner: buildOneLiner(item, stars, hnPoints, upvotes, securityReport),
    verdict,
    score,
    highlights: buildHighlights(
      item,
      meta,
      stars,
      hnPoints,
      upvotes,
      detectedFiles,
      securityReport,
      isLikelyPrFluff
    ),
    fitScenarios: buildFitScenarios(item, securityReport, isLikelyPrFluff),
    tags: inferTags(item, meta, securityReport),
    securityReport,
    securitySummary: buildSecuritySummary(securityReport),
    modelName: 'heuristic-v1',
    analyzedAt: new Date().toISOString(),
  };
}

export const DEFAULT_ANALYSIS_LANGUAGE = 'zh-CN';

export function normalizeAnalysisLanguage(raw?: string | null): string {
  const trimmed = raw?.trim();
  return trimmed ? trimmed : DEFAULT_ANALYSIS_LANGUAGE;
}

export function buildSystemPrompt(analysisLanguage?: string | null): string {
  const normalizedLang = normalizeAnalysisLanguage(analysisLanguage);
  const lower = normalizedLang.toLowerCase();
  let languageInstruction: string;
  if (lower.startsWith('zh')) {
    languageInstruction =
      'Output language: Write `oneLiner`, `highlights`, `fitScenarios`, and `securitySummary` in crisp, natural technical ' +
      'Simplified Chinese (简体中文) tailored for staff engineers. Preserve original English technical nouns, ' +
      'identifiers, and proper names verbatim (e.g., SKILL.md, MCP, Worktree, FlashMLA, framework/model/library names). ' +
      "Keep `verdict` as 'must_read'|'skim'|'skip' and `tags` as 3-5 concise lowercase slugs. ";
  } else if (lower.startsWith('en')) {
    languageInstruction =
      'Output language: Write `oneLiner`, `highlights`, `fitScenarios`, and `securitySummary` in concise, natural technical English. ';
  } else {
    languageInstruction =
      `Output language: Write \`oneLiner\`, \`highlights\`, \`fitScenarios\`, and \`securitySummary\` in crisp, natural technical ${normalizedLang} ` +
      'while preserving original English technical nouns and framework/model names. ';
  }

  return (
    'You are Fathom, a rigorous staff-engineer signal verification analyst. ' +
    'Evaluate technical depth, real-world engineering leverage, and security hygiene. ' +
    'Scoring policy: score pure marketing, corporate PR, partnership/sponsorship/award announcements, ' +
    "funding/office press releases, or event-only recaps from AI lab blogs LOW (verdict 'skip', score < 45) " +
    'when they lack concrete engineering substance. ' +
    'Boost genuine technical reports, System Cards, architecture deep-dives, postmortems, benchmarks/evals, ' +
    'Agent/Harness/Skill engineering posts, open-weight releases, and high-upvote research papers ' +
    "(verdict 'must_read', score >= 80). " +
    languageInstruction +
    "Return ONLY valid JSON with keys: oneLiner (string), verdict ('must_read'|'skim'|'skip'), " +
    'score (int 0-100), highlights (array of 3-4 concise strings), fitScenarios (string), ' +
    'tags (array of 3-5 lowercase tags), securitySummary (string).'
  );
}

function buildUserPrompt(item: VerifiableItem, securityReport: SecurityReport): string {
  const rawExcerpt = item.rawContent || item.rawSummary || '';
  const excerpt = rawExcerpt.length > 4500 ? rawExcerpt.slice(0, 4500) : rawExcerpt;
  return [
    `Title: ${item.title}`,
    `URL: ${item.canonicalUrl}`,
    `Content Type: ${item.contentType}`,
    `Provenance: ${item.provenance}`,
    `Author: ${item.author}`,
    `Metadata: ${JSON.stringify(item.metadata ?? {})}`,
    `Deterministic Security Scan: risk_level=${securityReport.risk_level}, has_skill_md=${securityReport.has_skill_md}, findings=${securityReport.findings.length}`,
    `Summary: ${item.rawSummary ?? ''}`,
    'Content Excerpt:',
    excerpt,
  ].join('\n');
}

function stripCodeFences(text: string): string {
  let trimmed = text.trim();
  if (trimmed.startsWith('```')) {
    const firstNewline = trimmed.indexOf('\n');
    if (firstNewline > 0) {
      trimmed = trimmed.slice(firstNewline + 1);
    }
    if (trimmed.endsWith('```')) {
      trimmed = trimmed.slice(0, -3);
    }
  }
  return trimmed.trim();
}

export async function analyzeItem(
  item: VerifiableItem,
  securityReport: SecurityReport,
  env?: Partial<WorkerEnv>
): Promise<VerificationResult> {
  const apiKey = env?.FATHOM_LLM_API_KEY?.trim();
  if (!apiKey) {
    return analyzeItemHeuristically(item, securityReport);
  }

  const baseUrl = (env?.FATHOM_LLM_BASE_URL?.trim() || DEFAULT_LLM_BASE_URL).replace(/\/+$/, '');
  const model = env?.FATHOM_LLM_MODEL?.trim() || DEFAULT_LLM_MODEL;
  const analysisLanguage = normalizeAnalysisLanguage(env?.FATHOM_ANALYSIS_LANGUAGE);

  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: buildSystemPrompt(analysisLanguage) },
          { role: 'user', content: buildUserPrompt(item, securityReport) },
        ],
      }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!response.ok) {
      throw new Error(`LLM HTTP ${response.status}`);
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = payload?.choices?.[0]?.message?.content?.trim() ?? '';
    if (!content) {
      throw new Error('Empty LLM completion content');
    }

    const parsed = JSON.parse(stripCodeFences(content)) as Record<string, unknown>;
    const rawOneLiner = parsed.oneLiner ?? parsed.one_liner;
    const oneLiner =
      typeof rawOneLiner === 'string' && rawOneLiner.trim() ? rawOneLiner.trim() : item.title;

    const rawVerdict = String(parsed.verdict ?? 'skim').toLowerCase();
    const verdict: 'must_read' | 'skim' | 'skip' =
      rawVerdict === 'must_read' || rawVerdict === 'skim' || rawVerdict === 'skip'
        ? rawVerdict
        : 'skim';

    const rawScore = toInt(parsed.score);
    const score = Math.max(0, Math.min(100, rawScore || 65));

    const highlights = Array.isArray(parsed.highlights)
      ? parsed.highlights
          .map((h) => String(h).trim())
          .filter((h) => h.length > 0)
      : [];
    if (highlights.length === 0) {
      highlights.push(oneLiner);
    }

    const rawFit = parsed.fitScenarios ?? parsed.fit_scenarios;
    const defaultFitScenarios = analysisLanguage.toLowerCase().startsWith('en')
      ? 'Useful for engineers evaluating tooling and patterns in this domain.'
      : '适合评估该领域工程工具与架构实践的研发工程师参考。';
    const fitScenarios =
      typeof rawFit === 'string' && rawFit.trim() ? rawFit.trim() : defaultFitScenarios;

    const tags = Array.isArray(parsed.tags)
      ? parsed.tags
          .map((t) => String(t).trim().toLowerCase())
          .filter((t) => t.length > 0)
      : [];

    const rawSecSummary = parsed.securitySummary ?? parsed.security_summary;
    const securitySummary =
      typeof rawSecSummary === 'string' && rawSecSummary.trim()
        ? rawSecSummary.trim()
        : buildSecuritySummary(securityReport);

    return {
      oneLiner,
      verdict,
      score,
      highlights,
      fitScenarios,
      tags,
      securityReport,
      securitySummary,
      modelName: model,
      analyzedAt: new Date().toISOString(),
    };
  } catch {
    return analyzeItemHeuristically(item, securityReport);
  }
}
