import { Hono } from 'hono';
import { asJson, getSql, toIsoOrNull, type SqlClient } from '../db';
import { toSqlLikePattern } from '../lib/clustering';
import { DEFAULT_PUBLIC_BASE_URL, isSafeHttpUrl } from '../seo';
import { PACK_CATALOG, type AppEnv, type WorkerEnv } from '../types';

export type RssFeedLang = 'zh' | 'en';

export const DEFAULT_RSS_MIN_SCORE = 75;
export const DEFAULT_RSS_LIMIT = 30;
export const MAX_RSS_LIMIT = 100;
export const DEFAULT_RSS_LANG: RssFeedLang = 'zh';
export const MAX_RSS_QUERY_LENGTH = 80;
const MAX_HIGHLIGHTS = 3;

const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export interface CuratedRssItem {
  id: number;
  title: string;
  titleZh?: string | null;
  titleEn?: string | null;
  canonicalUrl: string;
  sourceName?: string | null;
  packCode: string;
  publishedAt: string | null;
  fetchedAt: string | null;
  score: number | null;
  verdict: string;
  oneLiner: string;
  summaryZh?: string | null;
  summaryEn?: string | null;
  highlights: string[];
  highlightsZh?: string[];
  highlightsEn?: string[];
  tags: string[];
  hasSkillMd: boolean;
  riskLevel: string;
}

export interface CuratedFeedOptions {
  pack?: string | null;
  minScore?: string | number | null;
  limit?: string | number | null;
  lang?: string | null;
  q?: string | null;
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

export function normalizeRssLang(raw: string | null | undefined): RssFeedLang {
  if (!raw) return DEFAULT_RSS_LANG;
  const lower = raw.trim().toLowerCase();
  if (lower === 'en' || lower.startsWith('en-') || lower.startsWith('en_')) {
    return 'en';
  }
  return DEFAULT_RSS_LANG;
}

export function normalizeRssQuery(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_RSS_QUERY_LENGTH) {
    trimmed = trimmed.slice(0, MAX_RSS_QUERY_LENGTH).trim();
  }
  return trimmed.length > 0 ? trimmed : null;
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

function normalizeNullableText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asStringList(raw: unknown): string[] {
  const parsed = asJson<unknown>(raw, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function firstNonBlank(...candidates: Array<string | null | undefined>): string | null {
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim().length > 0) {
      return c.trim();
    }
  }
  return null;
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

function resolveChannelTitle(lang: RssFeedLang, pack: string | null, query: string | null): string {
  const packLabel = pack ? (lookupPackCatalog(pack)?.name ?? pack) : null;

  if (lang === 'en') {
    const base = packLabel
      ? `Fathom — ${packLabel}`
      : 'Fathom — Curated AI & Developer Signals';
    return query ? `${base} · Query: ${query}` : base;
  }

  let title = 'Fathom 精选 AI 工程信号';
  if (packLabel) {
    title += ` · ${packLabel}`;
  }
  if (query) {
    title += ` · 关键词: ${query}`;
  }
  return title;
}

function resolveChannelDescription(lang: RssFeedLang): string {
  if (lang === 'en') {
    return 'Curated high-signal AI engineering, agent, and developer feed verified by Fathom.';
  }
  return 'Fathom AI 工程与开发者信号雷达精选流：AI 验货打分、大白话中文拆解与双语摘要。';
}

function buildSelfUrl(
  baseUrl: string,
  pack: string | null,
  minScore: number,
  limit: number,
  lang: RssFeedLang,
  query: string | null
): string {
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
  if (lang !== DEFAULT_RSS_LANG) {
    params.push(`lang=${encodeURIComponent(lang)}`);
  }
  if (query) {
    params.push(`q=${encodeURIComponent(query)}`);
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
    return DEFAULT_PUBLIC_BASE_URL;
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

  const rawScore = row.score;
  let score: number | null = null;
  if (rawScore !== null && rawScore !== undefined && rawScore !== '') {
    const parsedScore = Number(rawScore);
    if (Number.isFinite(parsedScore)) {
      score = parsedScore;
    }
  }

  return {
    id: Number(row.id),
    title: String(row.title ?? ''),
    titleZh: normalizeNullableText(row.title_zh),
    titleEn: normalizeNullableText(row.title_en),
    canonicalUrl: String(row.canonical_url ?? ''),
    sourceName: normalizeNullableText(row.source_name) ?? 'Manual Ingest',
    packCode: sourcePack ?? metaPack,
    publishedAt: toIsoOrNull(row.published_at),
    fetchedAt: toIsoOrNull(row.fetched_at),
    score,
    verdict: typeof row.verdict === 'string' && row.verdict.trim() ? row.verdict.trim() : 'skim',
    oneLiner: typeof row.one_liner === 'string' ? row.one_liner.trim() : '',
    summaryZh: normalizeNullableText(row.summary_zh),
    summaryEn: normalizeNullableText(row.summary_en),
    highlights: asStringList(row.highlights_json),
    highlightsZh: asStringList(row.highlights_zh_json),
    highlightsEn: asStringList(row.highlights_en_json),
    tags: asStringList(row.tags_json),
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
  const query = normalizeRssQuery(options.q);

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

  if (query) {
    const likePattern = toSqlLikePattern(query);
    if (likePattern) {
      params.push(likePattern);
      const p = `$${params.length}`;
      conditions.push(
        `(` +
          `COALESCE(i.title, '') ILIKE ${p} ESCAPE '\\' ` +
          `OR COALESCE(a.title_zh, '') ILIKE ${p} ESCAPE '\\' ` +
          `OR COALESCE(a.title_en, '') ILIKE ${p} ESCAPE '\\' ` +
          `OR COALESCE(a.summary_zh, '') ILIKE ${p} ESCAPE '\\' ` +
          `OR COALESCE(a.summary_en, '') ILIKE ${p} ESCAPE '\\' ` +
          `OR COALESCE(a.one_liner, '') ILIKE ${p} ESCAPE '\\' ` +
          `OR COALESCE(a.tags_json::text, '') ILIKE ${p} ESCAPE '\\' ` +
          `OR COALESCE(s.name, '') ILIKE ${p} ESCAPE '\\'` +
        `)`
      );
    }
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
      s.name AS source_name,
      s.pack_code AS source_pack_code,
      a.title_zh,
      a.title_en,
      a.summary_zh,
      a.summary_en,
      a.highlights_zh_json,
      a.highlights_en_json,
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

function resolveLocalizedHighlights(item: CuratedRssItem, lang: RssFeedLang): string[] {
  const preferred = lang === 'en' ? item.highlightsEn : item.highlightsZh;
  const candidates = preferred && preferred.length > 0 ? preferred : item.highlights;
  return candidates
    .map((h) => h.trim())
    .filter(Boolean)
    .slice(0, MAX_HIGHLIGHTS);
}

function buildItemDescriptionHtml(
  item: CuratedRssItem,
  lang: RssFeedLang,
  baseUrl: string
): string {
  const parts: string[] = [];

  const summary =
    lang === 'en'
      ? firstNonBlank(item.summaryEn, item.oneLiner)
      : firstNonBlank(item.summaryZh, item.oneLiner);

  if (summary) {
    parts.push(`<p>${escapeXml(summary)}</p>`);
  }

  const cleanHighlights = resolveLocalizedHighlights(item, lang);
  if (cleanHighlights.length > 0) {
    const listItems = cleanHighlights.map((h) => `<li>${escapeXml(h)}</li>`).join('');
    parts.push(`<ul>${listItems}</ul>`);
  }

  const sourceName = firstNonBlank(item.sourceName, 'Fathom') ?? 'Fathom';
  const readerUrl = `${baseUrl}/items/${item.id}`;
  const hasScore = item.score !== null && item.score !== undefined && Number.isFinite(item.score);
  const safeOriginalUrl = isSafeHttpUrl(item.canonicalUrl) ? item.canonicalUrl.trim() : null;

  if (lang === 'en') {
    const scorePart = hasScore ? ` · Score ${item.score}/100` : '';
    const originalPart = safeOriginalUrl
      ? ` · <a href="${escapeXml(safeOriginalUrl)}">Original source</a>`
      : '';
    parts.push(
      `<p>Source: ${escapeXml(sourceName)}${scorePart} · <a href="${escapeXml(readerUrl)}">Read full bilingual breakdown on Fathom</a>${originalPart}</p>`
    );
  } else {
    const scorePart = hasScore ? ` · AI 评分 ${item.score}/100` : '';
    const originalPart = safeOriginalUrl
      ? ` · <a href="${escapeXml(safeOriginalUrl)}">查看原文</a>`
      : '';
    parts.push(
      `<p>来源：${escapeXml(sourceName)}${scorePart} · <a href="${escapeXml(readerUrl)}">在 Fathom 查看双语拆解与相关动态</a>${originalPart}</p>`
    );
  }

  return parts.join('');
}

export function buildCuratedRssXml(
  items: CuratedRssItem[],
  options: {
    pack?: string | null;
    minScore?: number;
    limit?: number;
    lang?: string | null;
    q?: string | null;
    baseUrl?: string;
    fallbackNow?: Date;
  } = {}
): string {
  const normalizedPack = normalizeRssPack(options.pack);
  const effectiveMinScore = normalizeRssMinScore(options.minScore);
  const effectiveLimit = normalizeRssLimit(options.limit);
  const normalizedLang = normalizeRssLang(options.lang);
  const normalizedQuery = normalizeRssQuery(options.q);
  const cleanBaseUrl = stripTrailingSlashes(
    options.baseUrl && options.baseUrl.trim() ? options.baseUrl : DEFAULT_PUBLIC_BASE_URL
  );
  const fallbackNow = options.fallbackNow ?? new Date();

  const channelTitle = resolveChannelTitle(normalizedLang, normalizedPack, normalizedQuery);
  const channelDescription = resolveChannelDescription(normalizedLang);
  const channelLanguage = normalizedLang === 'en' ? 'en' : 'zh-CN';
  const channelLink = `${cleanBaseUrl}/`;
  const selfUrl = buildSelfUrl(
    cleanBaseUrl,
    normalizedPack,
    effectiveMinScore,
    effectiveLimit,
    normalizedLang,
    normalizedQuery
  );
  const lastBuildSource =
    items.length > 0 ? (items[0].publishedAt ?? items[0].fetchedAt) : fallbackNow;

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${escapeXml(channelTitle)}</title>`,
    `    <link>${escapeXml(channelLink)}</link>`,
    `    <description>${escapeXml(channelDescription)}</description>`,
    `    <language>${channelLanguage}</language>`,
    `    <lastBuildDate>${escapeXml(formatRfc2822Utc(lastBuildSource, fallbackNow))}</lastBuildDate>`,
    `    <atom:link href="${escapeXml(selfUrl)}" rel="self" type="application/rss+xml"/>`,
  ];

  for (const item of items) {
    const localizedTitle =
      normalizedLang === 'en'
        ? (firstNonBlank(item.titleEn, item.title) ?? '')
        : (firstNonBlank(item.titleZh, item.title) ?? '');
    const hasScore = item.score !== null && item.score !== undefined && Number.isFinite(item.score);
    const itemTitle = hasScore
      ? normalizedLang === 'en'
        ? `[${item.score}/100] ${localizedTitle}`
        : `[${item.score}分] ${localizedTitle}`
      : localizedTitle;
    const readerUrl = `${cleanBaseUrl}/items/${item.id}`;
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

    const descriptionHtml = buildItemDescriptionHtml(item, normalizedLang, cleanBaseUrl);
    // Preserve the existing canonicalUrl as <guid> to avoid duplicate pushes for existing RSS subscribers;
    // fall back to readerUrl only if canonicalUrl is missing or not a valid http(s) URL.
    const guidValue = isSafeHttpUrl(item.canonicalUrl) ? item.canonicalUrl.trim() : readerUrl;

    lines.push('    <item>');
    lines.push(`      <title>${escapeXml(itemTitle)}</title>`);
    lines.push(`      <link>${escapeXml(readerUrl)}</link>`);
    lines.push(`      <guid isPermaLink="true">${escapeXml(guidValue)}</guid>`);
    lines.push(`      <comments>${escapeXml(readerUrl)}</comments>`);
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
  const lang = normalizeRssLang(c.req.query('lang'));
  const q = normalizeRssQuery(c.req.query('q'));

  const sql = getSql(c.env);
  const items = await queryCuratedFeedItems(sql, { pack, minScore, limit, q });
  const baseUrl = resolveBaseUrl(c.env, c.req.url);
  const xml = buildCuratedRssXml(items, { pack, minScore, limit, lang, q, baseUrl });

  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/rss+xml; charset=UTF-8',
      'Cache-Control': 'public, max-age=300, s-maxage=1800, stale-while-revalidate=3600',
    },
  });
});
