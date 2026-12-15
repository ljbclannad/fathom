import { Hono } from 'hono';
import { asJson, getSql, toIsoOrNull, type SqlClient } from '../db';
import { PACK_CATALOG, type AppEnv, type WorkerEnv } from '../types';

export const DEFAULT_RSS_MIN_SCORE = 75;
export const DEFAULT_RSS_LIMIT = 30;
export const MAX_RSS_LIMIT = 100;
const MAX_HIGHLIGHTS = 5;

const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export interface CuratedRssItem {
  id: number;
  title: string;
  canonicalUrl: string;
  packCode: string;
  publishedAt: string | null;
  fetchedAt: string | null;
  score: number;
  verdict: string;
  oneLiner: string;
  highlights: string[];
  tags: string[];
  hasSkillMd: boolean;
  riskLevel: string;
}

export interface CuratedFeedOptions {
  pack?: string | null;
  minScore?: string | number | null;
  limit?: string | number | null;
}

export function normalizeRssMinScore(raw: string | number | null | undefined): number {
  if (raw === undefined || raw === null) {
    return DEFAULT_RSS_MIN_SCORE;
  }
  if (typeof raw === 'string' && !raw.trim()) {
    return DEFAULT_RSS_MIN_SCORE;
  }
  const parsed = typeof raw === 'number' ? raw : Number(raw.trim());
  if (!Number.isFinite(parsed)) {
    return DEFAULT_RSS_MIN_SCORE;
  }
  return Math.max(0, Math.min(Math.trunc(parsed), 100));
}

export function normalizeRssLimit(raw: string | number | null | undefined): number {
  if (raw === undefined || raw === null) {
    return DEFAULT_RSS_LIMIT;
  }
  if (typeof raw === 'string' && !raw.trim()) {
    return DEFAULT_RSS_LIMIT;
  }
  const parsed = typeof raw === 'number' ? raw : Number(raw.trim());
  if (!Number.isFinite(parsed)) {
    return DEFAULT_RSS_LIMIT;
  }
  return Math.max(1, Math.min(Math.trunc(parsed), MAX_RSS_LIMIT));
}

export function normalizeRssPack(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'all') {
    return null;
  }
  return trimmed;
}

export function formatRfc2822Utc(val: Date | string | number | null | undefined, fallbackDate?: Date): string {
  let d: Date | null = null;
  if (val instanceof Date) {
    d = Number.isNaN(val.getTime()) ? null : val;
  } else if (typeof val === 'number') {
    const candidate = new Date(val);
    d = Number.isNaN(candidate.getTime()) ? null : candidate;
  } else if (typeof val === 'string' && val.trim()) {
    const candidate = new Date(val.trim());
    d = Number.isNaN(candidate.getTime()) ? null : candidate;
  }
  return (d ?? fallbackDate ?? new Date()).toUTCString();
}

export function escapeXml(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(INVALID_XML_CHARS, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeCdata(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.replace(INVALID_XML_CHARS, '').replace(/]]>/g, ']]]]><![CDATA[>');
}

function stripTrailingSlashes(url: string): string {
  let result = url.trim();
  while (result.endsWith('/') && result.length > 1) {
    result = result.slice(0, -1);
  }
  return result;
}

function lookupPackCatalog(pack: string): { name: string; subtitle: string } | null {
  const lower = pack.toLowerCase();
  for (const [key, value] of Object.entries(PACK_CATALOG)) {
    if (key.toLowerCase() === lower) {
      return value;
    }
  }
  return null;
}

function resolveChannelTitle(pack: string | null): string {
  if (!pack) {
    return 'Fathom — Curated AI & Developer Signals';
  }
  const meta = lookupPackCatalog(pack);
  return meta ? `Fathom — ${meta.name}` : `Fathom — ${pack}`;
}

function resolveChannelDescription(pack: string | null): string {
  if (!pack) {
    return 'AI-verified high-signal feed covering AI agents, engineering deep dives, and open-source developer tools.';
  }
  const meta = lookupPackCatalog(pack);
  return meta
    ? `${meta.subtitle} Curated and AI-verified by Fathom.`
    : `AI-verified high-signal feed for ${pack} curated by Fathom.`;
}

function buildSelfUrl(baseUrl: string, pack: string | null, minScore: number, limit: number): string {
  const params: string[] = [];
  if (pack) {
    params.push(`pack=${encodeURIComponent(pack)}`);
  }
  if (minScore !== DEFAULT_RSS_MIN_SCORE) {
    params.push(`minScore=${minScore}`);
  }
  if (limit !== DEFAULT_RSS_LIMIT) {
    params.push(`limit=${limit}`);
  }
  if (params.length === 0) {
    return `${baseUrl}/api/feed.xml`;
  }
  return `${baseUrl}/api/feed.xml?${params.join('&')}`;
}

function resolveBaseUrl(env: WorkerEnv, reqUrl: string): string {
  const configured = env.FATHOM_FRONTEND_BASE_URL?.trim();
  if (configured) {
    return stripTrailingSlashes(configured);
  }
  try {
    return stripTrailingSlashes(new URL(reqUrl).origin);
  } catch {
    return 'http://localhost:3000';
  }
}

function mapRowToCuratedRssItem(row: Record<string, unknown>): CuratedRssItem {
  const metadata = asJson<Record<string, unknown>>(row.metadata_json, {});
  const sourcePack =
    typeof row.source_pack_code === 'string' && row.source_pack_code.trim()
      ? row.source_pack_code.trim()
      : null;
  const metaPack =
    typeof metadata.pack_code === 'string' && metadata.pack_code.trim()
      ? metadata.pack_code.trim()
      : 'ai_agent';

  const sec = asJson<Record<string, unknown>>(row.security_report_json, {});
  const hasSkillMd = Boolean(sec.has_skill_md ?? sec.hasSkillMd ?? false);
  const rawRisk = sec.risk_level ?? sec.riskLevel;
  const riskLevel = typeof rawRisk === 'string' && rawRisk.trim() ? rawRisk.trim() : 'low';

  const highlights = asJson<unknown[]>(row.highlights_json, [])
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter(Boolean);

  const tags = asJson<unknown[]>(row.tags_json, [])
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter(Boolean);

  return {
    id: Number(row.id),
    title: String(row.title ?? ''),
    canonicalUrl: String(row.canonical_url ?? ''),
    packCode: sourcePack ?? metaPack,
    publishedAt: toIsoOrNull(row.published_at),
    fetchedAt: toIsoOrNull(row.fetched_at),
    score: row.score !== null && row.score !== undefined ? Number(row.score) : 0,
    verdict: typeof row.verdict === 'string' && row.verdict.trim() ? row.verdict.trim() : 'skim',
    oneLiner: typeof row.one_liner === 'string' ? row.one_liner.trim() : '',
    highlights,
    tags,
    hasSkillMd,
    riskLevel,
  };
}

export async function queryCuratedFeedItems(
  sql: SqlClient,
  options: CuratedFeedOptions = {}
): Promise<CuratedRssItem[]> {
  const pack = normalizeRssPack(options.pack);
  const minScore = normalizeRssMinScore(options.minScore);
  const limit = normalizeRssLimit(options.limit);

  const params: unknown[] = [minScore];
  const conditions: string[] = [
    `COALESCE(a.score, 0) >= $1`,
    `LOWER(COALESCE(a.verdict, '')) <> 'skip'`,
  ];

  if (pack) {
    params.push(pack.toLowerCase());
    conditions.push(
      `LOWER(COALESCE(NULLIF(s.pack_code, ''), NULLIF(i.metadata_json->>'pack_code', ''), 'ai_agent')) = $${params.length}`
    );
  }

  params.push(limit);
  const limitPlaceholder = `$${params.length}`;

  const queryText = `
    SELECT
      i.id,
      i.canonical_url,
      i.title,
      (COALESCE(i.metadata_json, '{}'::jsonb) - 'skill_md_content') AS metadata_json,
      i.published_at,
      i.fetched_at,
      s.pack_code AS source_pack_code,
      a.one_liner,
      a.verdict,
      a.score,
      a.highlights_json,
      a.tags_json,
      a.security_report_json
    FROM items i
    LEFT JOIN sources s ON s.id = i.source_id
    INNER JOIN item_analyses a ON a.item_id = i.id
    WHERE ${conditions.join(' AND ')}
    ORDER BY COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, COALESCE(a.score, 0) DESC, i.id DESC
    LIMIT ${limitPlaceholder}
  `;

  const rows = (await sql.query(queryText, params)) as Record<string, unknown>[];
  return rows.map(mapRowToCuratedRssItem);
}

function buildItemDescriptionHtml(item: CuratedRssItem, baseUrl: string): string {
  const parts: string[] = [];

  if (item.oneLiner.trim()) {
    parts.push(`<p><strong>${escapeXml(item.oneLiner.trim())}</strong></p>`);
  }

  const cleanHighlights = item.highlights
    .map((h) => h.trim())
    .filter(Boolean)
    .slice(0, MAX_HIGHLIGHTS);
  if (cleanHighlights.length > 0) {
    const listItems = cleanHighlights.map((h) => `<li>${escapeXml(h)}</li>`).join('');
    parts.push(`<ul>${listItems}</ul>`);
  }

  const securitySuffix = item.hasSkillMd
    ? ` | Security Risk: ${escapeXml(item.riskLevel || 'low')}`
    : '';
  parts.push(
    `<p>Verdict: ${escapeXml(item.verdict || 'skim')} (${item.score}/100)${securitySuffix}</p>`
  );

  const readerUrl = `${baseUrl}/items/${item.id}`;
  parts.push(`<p><a href="${escapeXml(readerUrl)}">Read on Fathom</a></p>`);

  return parts.join('');
}

export function buildCuratedRssXml(
  items: CuratedRssItem[],
  options: {
    pack?: string | null;
    minScore?: number;
    limit?: number;
    baseUrl?: string;
    fallbackNow?: Date;
  } = {}
): string {
  const normalizedPack = normalizeRssPack(options.pack);
  const effectiveMinScore = normalizeRssMinScore(options.minScore);
  const effectiveLimit = normalizeRssLimit(options.limit);
  const cleanBaseUrl = stripTrailingSlashes(
    options.baseUrl && options.baseUrl.trim() ? options.baseUrl : 'http://localhost:3000'
  );
  const fallbackNow = options.fallbackNow ?? new Date();

  const channelTitle = resolveChannelTitle(normalizedPack);
  const channelDescription = resolveChannelDescription(normalizedPack);
  const selfUrl = buildSelfUrl(cleanBaseUrl, normalizedPack, effectiveMinScore, effectiveLimit);
  const lastBuildSource =
    items.length > 0 ? (items[0].publishedAt ?? items[0].fetchedAt) : fallbackNow;

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${escapeXml(channelTitle)}</title>`,
    `    <link>${escapeXml(cleanBaseUrl)}</link>`,
    `    <description>${escapeXml(channelDescription)}</description>`,
    `    <lastBuildDate>${escapeXml(formatRfc2822Utc(lastBuildSource, fallbackNow))}</lastBuildDate>`,
    `    <atom:link href="${escapeXml(selfUrl)}" rel="self" type="application/rss+xml"/>`,
  ];

  for (const item of items) {
    const itemTitle = `[${item.score}/100] ${item.title}`;
    const pubSource = item.publishedAt ?? item.fetchedAt ?? fallbackNow;
    const seenCategories = new Set<string>();
    const categories: string[] = [];

    if (item.packCode.trim()) {
      const p = item.packCode.trim();
      seenCategories.add(p.toLowerCase());
      categories.push(p);
    }
    for (const rawTag of item.tags) {
      const tag = rawTag.trim();
      if (!tag) continue;
      const lower = tag.toLowerCase();
      if (!seenCategories.has(lower)) {
        seenCategories.add(lower);
        categories.push(tag);
      }
    }

    const descriptionHtml = buildItemDescriptionHtml(item, cleanBaseUrl);

    lines.push('    <item>');
    lines.push(`      <title>${escapeXml(itemTitle)}</title>`);
    lines.push(`      <link>${escapeXml(item.canonicalUrl)}</link>`);
    lines.push(`      <guid isPermaLink="true">${escapeXml(item.canonicalUrl)}</guid>`);
    lines.push(`      <pubDate>${escapeXml(formatRfc2822Utc(pubSource, fallbackNow))}</pubDate>`);
    for (const cat of categories) {
      lines.push(`      <category>${escapeXml(cat)}</category>`);
    }
    lines.push(`      <description><![CDATA[${sanitizeCdata(descriptionHtml)}]]></description>`);
    lines.push('    </item>');
  }

  lines.push('  </channel>');
  lines.push('</rss>');
  return `${lines.join('\n')}\n`;
}

export const feedRoutes = new Hono<AppEnv>();

feedRoutes.get('/', async (c) => {
  const pack = normalizeRssPack(c.req.query('pack'));
  const minScore = normalizeRssMinScore(c.req.query('minScore'));
  const limit = normalizeRssLimit(c.req.query('limit'));

  const sql = getSql(c.env);
  const items = await queryCuratedFeedItems(sql, { pack, minScore, limit });
  const baseUrl = resolveBaseUrl(c.env, c.req.url);
  const xml = buildCuratedRssXml(items, { pack, minScore, limit, baseUrl });

  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/rss+xml; charset=UTF-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
});
