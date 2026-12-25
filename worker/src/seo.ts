import { MODEL_CATALOG_UPDATED_AT } from './lib/modelsCatalog';
import { asJson, toIsoOrNull, type SqlClient } from './db';
import { TRACTION_RANK_SQL } from './routes/items';
import type { ItemCard, ModelCatalogResponse, WeeklyTopResponse } from './types';

export const DEFAULT_PUBLIC_BASE_URL = 'https://radar.manbangbang.com';
export const SITEMAP_MAX_ITEMS = 100;
export const SITEMAP_MIN_SCORE = 75;
export const SITEMAP_FALLBACK_MIN_COUNT = 20;
export const SITEMAP_FALLBACK_MIN_SCORE = 70;
export const SITEMAP_FALLBACK_MAX_ITEMS = 30;
export const DIGEST_SSR_LIMIT = 7;
export const SOURCES_SSR_LIMIT = 100;
export const ITEM_RELATED_SSR_LIMIT = 5;
export const ITEM_RELATED_MIN_SCORE = 70;
export const HOME_SSR_LIMIT = 20;
export const HOME_SSR_MIN_24H_ITEMS = 8;

const SEO_PACK_LABELS: Readonly<Record<string, string>> = {
  ai_agent: 'AI 智能体与技能',
  ai_engineering: 'AI 工程前沿',
  oss_design: 'Show HN 与开发者新品',
};

const SEO_PACK_ORDER: readonly string[] = ['ai_agent', 'ai_engineering', 'oss_design'];

const SEO_SOURCE_TYPE_LABELS: Readonly<Record<string, string>> = {
  rss: 'RSS 博客',
  github_release: 'GitHub 发布',
  github_search: 'GitHub 雷达',
  hn: 'Hacker News',
  hf_papers: 'Hugging Face 论文',
  web_index: '官方博客索引',
};

export function resolveSeoPackLabel(packCode: string | null | undefined): string {
  const trimmed = packCode?.trim() ?? '';
  if (!trimmed) return '';
  return SEO_PACK_LABELS[trimmed.toLowerCase()] ?? trimmed;
}

export function resolveSeoSourceTypeLabel(sourceType: string | null | undefined): string {
  const trimmed = sourceType?.trim() ?? '';
  if (!trimmed) return '信源';
  return SEO_SOURCE_TYPE_LABELS[trimmed.toLowerCase()] ?? trimmed;
}

const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export interface SitemapItemRecord {
  id: number;
  updatedAt: string | null;
  score: number;
}

export interface RelatedItemSeoLink {
  id: number;
  title: string;
  titleZh?: string | null;
  sourceName?: string | null;
  score?: number | null;
}

export interface ItemResonanceSeoInfo {
  count: number;
  sources: string[];
}

export interface ItemSeoInput {
  id: number;
  title: string;
  author?: string | null;
  canonicalUrl?: string | null;
  contentType?: string | null;
  provenance?: string | null;
  packCode?: string | null;
  rawSummary?: string | null;
  publishedAt?: string | null;
  sourceName: string | null;
  titleZh: string | null;
  titleEn?: string | null;
  summaryZh: string | null;
  summaryEn: string | null;
  oneLiner: string | null;
  fitScenarios?: string | null;
  highlights?: string[];
  highlightsZh?: string[];
  highlightsEn?: string[];
  tags?: string[];
  topics?: string[];
  verdict?: string | null;
  score: number | null;
  resonance?: ItemResonanceSeoInfo | null;
  relatedItems?: RelatedItemSeoLink[];
}

export interface DigestSeoTopItem {
  itemId: number;
  title: string;
  titleZh: string | null;
  titleEn: string | null;
  sourceName: string | null;
  packCode: string | null;
  verdict: string | null;
  score: number | null;
  oneLiner: string | null;
}

export interface DigestSeoEntry {
  id: number;
  digestDate: string;
  title: string;
  itemCount: number;
  mustReadCount: number;
  topItems: DigestSeoTopItem[];
}

export interface SourceSeoEntry {
  id: number;
  name: string;
  packCode: string;
  sourceType: string;
  endpoint: string | null;
}

export interface HeadMetaTags {
  title: string;
  description: string;
  canonicalUrl: string;
  ogType: 'article' | 'website';
}

export interface LlmsTxtItem {
  id: number;
  title: string;
  titleZh?: string | null;
  summaryZh?: string | null;
  summaryEn?: string | null;
  oneLiner?: string | null;
  score?: number | null;
  sourceName?: string | null;
  canonicalUrl?: string | null;
}

export interface LlmsTxtStats {
  totalSources: number;
  totalWeeklySignals: number;
  mustReadWeekly: number;
}

export interface HomeSeoItem {
  id: number;
  title: string;
  titleZh: string | null;
  titleEn: string | null;
  summaryZh: string | null;
  summaryEn: string | null;
  oneLiner: string | null;
  rawSummary: string | null;
  sourceName: string | null;
  score: number | null;
  publishedAt: string | null;
}

export interface HomeSeoData {
  items: HomeSeoItem[];
  windowDays: number | null;
}

const BENIGN_HOME_QUERY_PARAMS = new Set([
  'fbclid',
  'gclid',
  'msclkid',
  'ref',
  'spm',
]);

/**
 * Returns true when a GET / request represents the default homepage view
 * (no search/filter query parameters that alter the feed). Benign referral/tracking
 * params such as utm_* or ref are allowed and normalized to the canonical "/" cache key.
 */
export function isDefaultHomeSeoRequest(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  for (const key of parsed.searchParams.keys()) {
    const lower = key.toLowerCase();
    if (lower.startsWith('utm_') || BENIGN_HOME_QUERY_PARAMS.has(lower)) {
      continue;
    }
    return false;
  }
  return true;
}

export function stripTrailingSlashes(url: string): string {
  let result = url.trim();
  while (result.endsWith('/') && result.length > 1) {
    result = result.slice(0, -1);
  }
  return result;
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

export function truncateDescription(raw: string, maxLength = 150): string {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return '';
  }
  const chars = Array.from(normalized);
  if (chars.length <= maxLength) {
    return normalized;
  }
  const safeMax = Math.max(2, maxLength);
  return `${chars.slice(0, safeMax - 1).join('').trimEnd()}…`;
}

export function isSafeHttpUrl(raw: string | null | undefined): raw is string {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Serializes a JSON-LD object safely for embedding inside `<script type="application/ld+json">`.
 * Escapes `<`, `>`, `&`, and line/paragraph separators so `</script>` can never break HTML.
 */
export function safeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function replaceHeadMetaTags(html: string, meta: HeadMetaTags): string {
  const safeTitle = escapeHtml(meta.title);
  const safeDescription = escapeHtml(meta.description);
  const safeUrl = escapeHtml(meta.canonicalUrl);
  const safeOgType = escapeHtml(meta.ogType);

  let result = html;
  result = result.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${safeTitle}</title>`);
  result = result.replace(
    /<link\b[^>]*\brel=["']canonical["'][^>]*>/i,
    () => `<link rel="canonical" href="${safeUrl}" />`
  );
  result = result.replace(
    /<meta\b[^>]*\bname=["']description["'][^>]*>/i,
    () => `<meta name="description" content="${safeDescription}" />`
  );
  result = result.replace(
    /<meta\b[^>]*\bproperty=["']og:type["'][^>]*>/i,
    () => `<meta property="og:type" content="${safeOgType}" />`
  );
  result = result.replace(
    /<meta\b[^>]*\bproperty=["']og:url["'][^>]*>/i,
    () => `<meta property="og:url" content="${safeUrl}" />`
  );
  result = result.replace(
    /<meta\b[^>]*\bproperty=["']og:title["'][^>]*>/i,
    () => `<meta property="og:title" content="${safeTitle}" />`
  );
  result = result.replace(
    /<meta\b[^>]*\bproperty=["']og:description["'][^>]*>/i,
    () => `<meta property="og:description" content="${safeDescription}" />`
  );
  result = result.replace(
    /<meta\b[^>]*\bname=["']twitter:title["'][^>]*>/i,
    () => `<meta name="twitter:title" content="${safeTitle}" />`
  );
  result = result.replace(
    /<meta\b[^>]*\bname=["']twitter:description["'][^>]*>/i,
    () => `<meta name="twitter:description" content="${safeDescription}" />`
  );

  return result;
}

export function injectJsonLdIntoHead(html: string, jsonLd: Record<string, unknown>): string {
  const scriptTag = `<script type="application/ld+json">${safeJsonLd(jsonLd)}</script>`;
  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, () => `    ${scriptTag}\n  </head>`);
  }
  return `${scriptTag}\n${html}`;
}

export function injectSemanticRootHtml(html: string, innerHtml: string): string {
  if (!innerHtml) {
    return html;
  }
  return html.replace(
    /<div\s+id=["']root["']\s*><\/div>/i,
    () => `<div id="root">${innerHtml}</div>`
  );
}

export function setRobotsMetaTag(html: string, content: string): string {
  const safeContent = escapeHtml(content);
  const robotsPattern = /<meta\b[^>]*\bname=["']robots["'][^>]*>/i;
  if (robotsPattern.test(html)) {
    return html.replace(robotsPattern, () => `<meta name="robots" content="${safeContent}" />`);
  }
  if (/<\/head>/i.test(html)) {
    return html.replace(
      /<\/head>/i,
      () => `    <meta name="robots" content="${safeContent}" />\n  </head>`
    );
  }
  return `<meta name="robots" content="${safeContent}" />\n${html}`;
}

export function stripCanonicalAndOgUrl(html: string): string {
  return html
    .replace(/\s*<link\b[^>]*\brel=["']canonical["'][^>]*>/gi, '')
    .replace(/\s*<meta\b[^>]*\bproperty=["']og:url["'][^>]*>/gi, '');
}

export function buildNotFoundSemanticHtml(
  reason: 'invalid_id' | 'not_found' = 'not_found'
): string {
  const message =
    reason === 'invalid_id'
      ? '链接中的信号编号格式无效，请检查地址或从以下频道继续浏览最新 AI 工程与开发者信号。'
      : '该信号可能不存在、已过期清理，或已被过滤为低价值内容。你可以从以下频道继续浏览高分 AI 工程信号。';

  return [
    `<main style="max-width:760px;margin:40px auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.6">`,
    `  <p><a href="/">Fathom AI 工程与开发者信号雷达</a> · 404</p>`,
    `  <h1>404 — 未找到该信号</h1>`,
    `  <p>${escapeHtml(message)}</p>`,
    `  <nav aria-label="Primary"><a href="/">实时信号雷达</a> · <a href="/weekly">本周必读 Top 10</a> · <a href="/models">新模型速览</a> · <a href="/digest">每日简报</a> · <a href="/sources">信源目录</a></nav>`,
    `</main>`,
  ].join('\n');
}

export function buildStandaloneNotFoundHtml(
  reason: 'invalid_id' | 'not_found' = 'not_found'
): string {
  const title = '404 — 未找到该信号 · Fathom';
  const description =
    '未找到对应的 AI 工程信号，请返回 Fathom 信号雷达首页或浏览本周必读、新模型速览、每日简报与信源目录。';
  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '  <head>',
    '    <meta charset="UTF-8" />',
    '    <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    `    <title>${escapeHtml(title)}</title>`,
    '    <meta name="robots" content="noindex, follow" />',
    `    <meta name="description" content="${escapeHtml(description)}" />`,
    '  </head>',
    '  <body>',
    `    <div id="root">${buildNotFoundSemanticHtml(reason)}</div>`,
    '  </body>',
    '</html>',
  ].join('\n');
}

export function injectNotFoundSeoHtml(
  html: string,
  reason: 'invalid_id' | 'not_found' = 'not_found'
): string {
  const hasRoot = /<div\s+id=["']root["']\s*><\/div>/i.test(html);
  const hasHeadClose = /<\/head>/i.test(html);
  if (!html || (!hasRoot && !hasHeadClose)) {
    return buildStandaloneNotFoundHtml(reason);
  }

  const title = '404 — 未找到该信号 · Fathom';
  const description =
    '未找到对应的 AI 工程信号，请返回 Fathom 信号雷达首页或浏览本周必读、新模型速览、每日简报与信源目录。';

  let result = replaceHeadMetaTags(html, {
    title,
    description,
    canonicalUrl: '',
    ogType: 'website',
  });
  result = stripCanonicalAndOgUrl(result);
  result = setRobotsMetaTag(result, 'noindex, follow');
  result = injectSemanticRootHtml(result, buildNotFoundSemanticHtml(reason));
  return result;
}

// --- Dynamic Sitemap ---

const SITEMAP_SQL = `
  SELECT i.id, COALESCE(i.published_at, i.fetched_at) AS updated_at, COALESCE(a.score, 0) AS score
  FROM items i
  LEFT JOIN item_analyses a ON a.item_id = i.id
  WHERE LOWER(COALESCE(a.verdict, '')) <> 'skip'
    AND COALESCE(a.score, 0) >= $1
    AND COALESCE(
      NULLIF(BTRIM(COALESCE(a.summary_zh, '')), ''),
      NULLIF(BTRIM(COALESCE(a.summary_en, '')), ''),
      NULLIF(BTRIM(COALESCE(a.one_liner, '')), '')
    ) IS NOT NULL
  ORDER BY COALESCE(i.published_at, i.fetched_at) DESC, i.id DESC
  LIMIT $2
`;

function mapAndDedupeSitemapRows(
  rows: Record<string, unknown>[] | null | undefined,
  cap: number
): SitemapItemRecord[] {
  const seen = new Set<number>();
  const result: SitemapItemRecord[] = [];
  for (const row of rows ?? []) {
    const id = Number(row.id);
    if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) {
      continue;
    }
    seen.add(id);
    result.push({
      id,
      updatedAt: toIsoOrNull(row.updated_at),
      score: row.score !== null && row.score !== undefined ? Number(row.score) : 0,
    });
    if (result.length >= cap) {
      break;
    }
  }
  return result;
}

export async function querySitemapItems(
  sql: SqlClient,
  limit = SITEMAP_MAX_ITEMS
): Promise<SitemapItemRecord[]> {
  const safeLimit = Math.max(1, Math.min(Math.trunc(limit), SITEMAP_MAX_ITEMS));
  const primaryRows = (await sql.query(SITEMAP_SQL, [
    SITEMAP_MIN_SCORE,
    safeLimit,
  ])) as Record<string, unknown>[];
  const primaryItems = mapAndDedupeSitemapRows(primaryRows, safeLimit);

  if (primaryItems.length >= SITEMAP_FALLBACK_MIN_COUNT || primaryItems.length >= safeLimit) {
    return primaryItems;
  }

  const fallbackLimit = Math.min(safeLimit, SITEMAP_FALLBACK_MAX_ITEMS);
  const fallbackRows = (await sql.query(SITEMAP_SQL, [
    SITEMAP_FALLBACK_MIN_SCORE,
    fallbackLimit,
  ])) as Record<string, unknown>[];
  const fallbackItems = mapAndDedupeSitemapRows(fallbackRows, fallbackLimit);

  const seen = new Set<number>();
  const merged: SitemapItemRecord[] = [];
  for (const item of [...primaryItems, ...fallbackItems]) {
    if (seen.has(item.id)) {
      continue;
    }
    seen.add(item.id);
    merged.push(item);
    if (merged.length >= fallbackLimit) {
      break;
    }
  }
  return merged;
}

function findNewestIsoDate(items: SitemapItemRecord[]): string | null {
  let latestMs = -Infinity;
  let latestIso: string | null = null;
  for (const item of items) {
    if (!item.updatedAt) continue;
    const ms = Date.parse(item.updatedAt);
    if (Number.isFinite(ms) && ms > latestMs) {
      latestMs = ms;
      latestIso = new Date(ms).toISOString();
    }
  }
  return latestIso;
}

function renderUrlEntry(entry: {
  loc: string;
  lastmod?: string | null;
  changefreq: string;
  priority: string;
}): string {
  const lines = ['  <url>', `    <loc>${escapeXml(entry.loc)}</loc>`];
  if (entry.lastmod) {
    lines.push(`    <lastmod>${escapeXml(entry.lastmod)}</lastmod>`);
  }
  lines.push(`    <changefreq>${escapeXml(entry.changefreq)}</changefreq>`);
  lines.push(`    <priority>${escapeXml(entry.priority)}</priority>`);
  lines.push('  </url>');
  return lines.join('\n');
}

export function buildSitemapXml(
  items: SitemapItemRecord[],
  baseUrl: string = DEFAULT_PUBLIC_BASE_URL,
  modelsUpdatedAt: string = MODEL_CATALOG_UPDATED_AT
): string {
  const cleanBase = stripTrailingSlashes(baseUrl || DEFAULT_PUBLIC_BASE_URL);
  const newestIso = findNewestIsoDate(items);
  const trimmedModelsDate = String(modelsUpdatedAt ?? '').trim();
  const modelsLastMod = /^\d{4}-\d{2}-\d{2}$/.test(trimmedModelsDate)
    ? `${trimmedModelsDate}T00:00:00.000Z`
    : `${MODEL_CATALOG_UPDATED_AT}T00:00:00.000Z`;

  const entries: string[] = [
    renderUrlEntry({
      loc: `${cleanBase}/`,
      lastmod: newestIso,
      changefreq: 'hourly',
      priority: '1.0',
    }),
    renderUrlEntry({
      loc: `${cleanBase}/weekly`,
      lastmod: newestIso,
      changefreq: 'daily',
      priority: '0.9',
    }),
    renderUrlEntry({
      loc: `${cleanBase}/models`,
      lastmod: modelsLastMod,
      changefreq: 'weekly',
      priority: '0.9',
    }),
    renderUrlEntry({
      loc: `${cleanBase}/digest`,
      lastmod: newestIso,
      changefreq: 'daily',
      priority: '0.8',
    }),
    renderUrlEntry({
      loc: `${cleanBase}/sources`,
      changefreq: 'weekly',
      priority: '0.6',
    }),
  ];

  const seenIds = new Set<number>();
  for (const item of items) {
    if (!Number.isSafeInteger(item.id) || item.id <= 0 || seenIds.has(item.id)) {
      continue;
    }
    seenIds.add(item.id);
    const priority = item.score >= 80 ? '0.8' : '0.7';
    entries.push(
      renderUrlEntry({
        loc: `${cleanBase}/items/${item.id}`,
        lastmod: item.updatedAt,
        changefreq: 'weekly',
        priority,
      })
    );
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries,
    '</urlset>',
    '',
  ].join('\n');
}

// --- /items/:id JSON-LD & Semantic Pre-Render ---

function mergeUniqueKeywords(
  tags: readonly string[] | undefined,
  topics: readonly string[] | undefined,
  maxCount?: number
): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const raw of [...(tags ?? []), ...(topics ?? [])]) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(clean);
    if (typeof maxCount === 'number' && merged.length >= maxCount) {
      break;
    }
  }
  return merged;
}

function formatIsoDateOnly(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    return trimmed.slice(0, 10);
  }
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) {
    return null;
  }
  return new Date(ms).toISOString().slice(0, 10);
}

export function buildItemJsonLd(
  item: ItemSeoInput,
  baseUrl: string = DEFAULT_PUBLIC_BASE_URL
): Record<string, unknown> {
  const cleanBase = stripTrailingSlashes(baseUrl || DEFAULT_PUBLIC_BASE_URL);
  const itemUrl = `${cleanBase}/items/${item.id}`;
  const headline = item.titleZh?.trim() || item.title.trim() || 'AI 工程与开发者信号';
  const rawTitle = item.title.trim();
  const altTitle =
    (rawTitle && rawTitle !== headline ? rawTitle : null) ||
    (item.titleEn?.trim() && item.titleEn.trim() !== headline ? item.titleEn.trim() : null);

  const rawDescription =
    item.summaryZh?.trim() ||
    item.oneLiner?.trim() ||
    item.summaryEn?.trim() ||
    item.rawSummary?.trim() ||
    item.title.trim() ||
    'Fathom — AI 工程与开发者信号雷达';
  const description = truncateDescription(rawDescription, 150);

  const authorName = item.author?.trim() || item.sourceName?.trim() || 'Fathom';
  const cleanKeywords = mergeUniqueKeywords(item.tags, item.topics);

  const jsonLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    headline,
    ...(altTitle ? { alternativeHeadline: altTitle } : {}),
    description,
    url: itemUrl,
    mainEntityOfPage: itemUrl,
    ...(isSafeHttpUrl(item.canonicalUrl) ? { isBasedOn: item.canonicalUrl.trim() } : {}),
    ...(item.publishedAt ? { datePublished: item.publishedAt } : {}),
    author: {
      '@type': 'Person',
      name: authorName,
    },
    publisher: {
      '@type': 'Organization',
      name: 'Fathom',
      url: cleanBase,
    },
    ...(cleanKeywords.length > 0 ? { keywords: cleanKeywords } : {}),
  };

  return jsonLd;
}

export function buildItemSemanticHtml(item: ItemSeoInput): string {
  const headline = item.titleZh?.trim() || item.title.trim() || 'AI 工程与开发者信号';
  const rawTitle = item.title.trim();
  const secondaryTitle =
    rawTitle && rawTitle !== headline
      ? rawTitle
      : item.titleEn?.trim() && item.titleEn.trim() !== headline
        ? item.titleEn.trim()
        : null;

  const packLabel = resolveSeoPackLabel(item.packCode);
  const metaParts: string[] = ['<a href="/">Fathom AI 工程与开发者信号雷达</a>'];
  if (packLabel) {
    metaParts.push(escapeHtml(packLabel));
  }
  if (item.sourceName?.trim()) {
    metaParts.push(escapeHtml(item.sourceName.trim()));
  }
  if (item.score !== null && Number.isFinite(item.score)) {
    metaParts.push(`AI 评分 ${Math.round(item.score)}/100`);
  }
  const dateLabel = formatIsoDateOnly(item.publishedAt);
  if (dateLabel) {
    metaParts.push(escapeHtml(dateLabel));
  }
  if (item.author?.trim() && item.author.trim() !== item.sourceName?.trim()) {
    metaParts.push(`作者：${escapeHtml(item.author.trim())}`);
  }

  const primarySummary =
    item.summaryZh?.trim() || item.oneLiner?.trim() || item.rawSummary?.trim() || '';
  const secondarySummary =
    item.summaryEn?.trim() && item.summaryEn.trim() !== primarySummary
      ? item.summaryEn.trim()
      : '';

  const zhHighlights = (item.highlightsZh ?? [])
    .map((h) => h.trim())
    .filter(Boolean)
    .slice(0, 3);
  const enHighlights = (item.highlightsEn ?? [])
    .map((h) => h.trim())
    .filter(Boolean)
    .slice(0, 3);
  const fallbackHighlights = (item.highlights ?? [])
    .map((h) => h.trim())
    .filter(Boolean)
    .slice(0, 3);

  const blocks: string[] = [
    `<article style="max-width:760px;margin:40px auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.6">`,
    `  <p>${metaParts.join(' · ')}</p>`,
    `  <h1>${escapeHtml(headline)}</h1>`,
  ];

  if (secondaryTitle) {
    blocks.push(`  <p>${escapeHtml(secondaryTitle)}</p>`);
  }
  if (primarySummary) {
    blocks.push(`  <p>${escapeHtml(primarySummary)}</p>`);
  }
  if (secondarySummary) {
    blocks.push(`  <p>${escapeHtml(secondarySummary)}</p>`);
  }

  // Prominent "What You Can Use It For" section aligned with product detail UX
  if (item.fitScenarios?.trim()) {
    blocks.push(
      `  <section style="margin:20px 0;padding:16px 20px;border-left:4px solid #10b981;background:#ecfdf5;border-radius:8px">`,
      `    <h2>能用来干嘛 · 适用场景</h2>`,
      `    <p>${escapeHtml(item.fitScenarios.trim())}</p>`,
      `  </section>`
    );
  }

  if (zhHighlights.length > 0) {
    const zhList = zhHighlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('');
    blocks.push(`  <section>`);
    blocks.push(`    <h2>核心要点</h2>`);
    blocks.push(`    <ul>${zhList}</ul>`);
    const enDiffers =
      enHighlights.length > 0 &&
      (enHighlights.length !== zhHighlights.length ||
        enHighlights.some((h, idx) => h !== zhHighlights[idx]));
    if (enDiffers) {
      const enList = enHighlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('');
      blocks.push(`    <h3>Key Takeaways</h3>`);
      blocks.push(`    <ul>${enList}</ul>`);
    }
    blocks.push(`  </section>`);
  } else {
    const chosenHighlights = enHighlights.length > 0 ? enHighlights : fallbackHighlights;
    if (chosenHighlights.length > 0) {
      const listItems = chosenHighlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('');
      blocks.push(`  <section>`);
      blocks.push(`    <h2>核心要点</h2>`);
      blocks.push(`    <ul>${listItems}</ul>`);
      blocks.push(`  </section>`);
    }
  }

  if (item.resonance && item.resonance.count > 1) {
    const seenSources = new Set<string>();
    const uniqueSources: string[] = [];
    for (const src of item.resonance.sources ?? []) {
      const trimmed = src.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seenSources.has(key)) continue;
      seenSources.add(key);
      uniqueSources.push(trimmed);
    }
    const sourcesText = uniqueSources.join('、');
    blocks.push(
      `  <section>`,
      `    <h2>多源共振</h2>`,
      `    <p>该信号已在 ${Math.trunc(item.resonance.count)} 个信源同步出现${sourcesText ? `：${escapeHtml(sourcesText)}` : ''}。</p>`,
      `  </section>`
    );
  }

  const mergedKeywords = mergeUniqueKeywords(item.tags, item.topics, 12);
  if (mergedKeywords.length > 0) {
    blocks.push(
      `  <section>`,
      `    <h2>标签与主题</h2>`,
      `    <p>${mergedKeywords.map((kw) => `#${escapeHtml(kw)}`).join(' · ')}</p>`,
      `  </section>`
    );
  }

  const seenRelatedIds = new Set<number>();
  const uniqueRelated: RelatedItemSeoLink[] = [];
  for (const rel of item.relatedItems ?? []) {
    if (!Number.isSafeInteger(rel.id) || rel.id <= 0 || rel.id === item.id || seenRelatedIds.has(rel.id)) {
      continue;
    }
    seenRelatedIds.add(rel.id);
    uniqueRelated.push(rel);
    if (uniqueRelated.length >= ITEM_RELATED_SSR_LIMIT) {
      break;
    }
  }
  if (uniqueRelated.length > 0) {
    const relatedHeading = packLabel
      ? `相关高分信号（${escapeHtml(packLabel)}）`
      : '相关高分信号';
    const relItemsHtml = uniqueRelated
      .map((rel) => {
        const relTitle = rel.titleZh?.trim() || rel.title.trim() || `Signal #${rel.id}`;
        const relMeta: string[] = [];
        if (typeof rel.score === 'number' && Number.isFinite(rel.score)) {
          relMeta.push(`AI 评分 ${Math.round(rel.score)}/100`);
        }
        if (rel.sourceName?.trim()) {
          relMeta.push(`来源：${rel.sourceName.trim()}`);
        }
        const suffix = relMeta.length > 0 ? `（${relMeta.join(' · ')}）` : '';
        return `      <li><a href="/items/${rel.id}">${escapeHtml(relTitle)}</a>${escapeHtml(suffix)}</li>`;
      })
      .join('\n');
    blocks.push(
      `  <section>`,
      `    <h2>${relatedHeading}</h2>`,
      `    <ul>\n${relItemsHtml}\n    </ul>`,
      `  </section>`
    );
  }

  const footerLinks: string[] = [];
  if (isSafeHttpUrl(item.canonicalUrl)) {
    footerLinks.push(
      `<a href="${escapeHtml(item.canonicalUrl.trim())}" rel="noopener noreferrer">查看原文</a>`
    );
  }
  footerLinks.push(
    `<a href="/">实时信号雷达</a>`,
    `<a href="/weekly">本周必读 Top 10</a>`,
    `<a href="/models">新模型速览</a>`,
    `<a href="/digest">每日简报</a>`,
    `<a href="/sources">信源目录</a>`
  );
  blocks.push(`  <footer><nav aria-label="Primary">${footerLinks.join(' · ')}</nav></footer>`);
  blocks.push(`</article>`);

  return blocks.join('\n');
}

// --- /weekly SEO Injection (Meta + ItemList JSON-LD + Semantic Pre-Render) ---

export function formatWeeklyDateRange(weekStart: string, weekEnd: string): string {
  const start = new Date(weekStart);
  const end = new Date(weekEnd);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return '';
  }
  const fmt = (d: Date) =>
    `${String(d.getUTCMonth() + 1).padStart(2, '0')}.${String(d.getUTCDate()).padStart(2, '0')}`;
  return `${fmt(start)}–${fmt(end)}`;
}

function resolveCardHeadline(item: ItemCard): string {
  return (
    item.titleZh?.trim() ||
    item.analysis?.titleZh?.trim() ||
    item.title.trim() ||
    `Signal #${item.id}`
  );
}

function resolveCardSummary(item: ItemCard): string {
  return (
    item.summaryZh?.trim() ||
    item.analysis?.summaryZh?.trim() ||
    item.analysis?.oneLiner?.trim() ||
    item.summaryEn?.trim() ||
    item.analysis?.summaryEn?.trim() ||
    item.rawSummary?.trim() ||
    ''
  );
}

export function buildWeeklyJsonLd(
  weekly: WeeklyTopResponse,
  baseUrl: string = DEFAULT_PUBLIC_BASE_URL,
  description?: string
): Record<string, unknown> {
  const cleanBase = stripTrailingSlashes(baseUrl || DEFAULT_PUBLIC_BASE_URL);
  const weeklyUrl = `${cleanBase}/weekly`;
  const dateRange = formatWeeklyDateRange(weekly.weekStart, weekly.weekEnd);
  const listName = dateRange
    ? `本周 AI 工程必读 Top ${weekly.items.length || 10}（${dateRange}）`
    : '本周 AI 工程必读 Top 10';

  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: listName,
    ...(description ? { description } : {}),
    url: weeklyUrl,
    numberOfItems: weekly.items.length,
    itemListElement: weekly.items.map((item, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: resolveCardHeadline(item),
      url: `${cleanBase}/items/${item.id}`,
    })),
  };
}

export function buildWeeklySemanticHtml(
  weekly: WeeklyTopResponse,
  description: string
): string {
  const dateRange = formatWeeklyDateRange(weekly.weekStart, weekly.weekEnd);
  const headerParts = ['<a href="/">Fathom AI 工程与开发者信号雷达</a>'];
  if (dateRange) {
    headerParts.push(escapeHtml(dateRange));
  }
  if (weekly.totalSignals > 0) {
    headerParts.push(`共追踪 ${weekly.totalSignals} 条信号`);
  }

  const listItems = weekly.items
    .map((item) => {
      const title = resolveCardHeadline(item);
      const summary = truncateDescription(resolveCardSummary(item), 180);
      const score = item.analysis?.score;
      const scoreText =
        typeof score === 'number' && Number.isFinite(score)
          ? `（AI 评分 ${Math.round(score)}/100）`
          : '';
      const summaryHtml = summary ? `<p>${escapeHtml(summary)}</p>` : '';
      return `    <li><a href="/items/${item.id}">${escapeHtml(title)}</a>${escapeHtml(scoreText)}${summaryHtml}</li>`;
    })
    .join('\n');

  const blocks = [
    `<main style="max-width:760px;margin:40px auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.6">`,
    `  <p>${headerParts.join(' · ')}</p>`,
    `  <h1>本周 AI 工程必读 Top 10</h1>`,
    `  <p>${escapeHtml(description)}</p>`,
    listItems ? `  <ol>\n${listItems}\n  </ol>` : '',
    `  <p><a href="/">返回实时信号雷达</a> · <a href="/digest">每日简报</a> · <a href="/sources">信源目录</a></p>`,
    `</main>`,
  ].filter(Boolean);

  return blocks.join('\n');
}

export function injectWeeklySeoHtml(
  html: string,
  weekly: WeeklyTopResponse | null,
  baseUrl: string = DEFAULT_PUBLIC_BASE_URL
): string {
  if (!weekly) {
    return html;
  }

  const cleanBase = stripTrailingSlashes(baseUrl || DEFAULT_PUBLIC_BASE_URL);
  const canonicalUrl = `${cleanBase}/weekly`;
  const dateRange = formatWeeklyDateRange(weekly.weekStart, weekly.weekEnd);
  const title = dateRange
    ? `本周必读 Top 10（${dateRange}）— Fathom AI 工程与开发者信号雷达`
    : '本周必读 Top 10 — Fathom AI 工程与开发者信号雷达';

  const topPreview = weekly.items
    .slice(0, 3)
    .map((item) => resolveCardHeadline(item))
    .filter(Boolean)
    .join('、');

  const rawDescription = topPreview
    ? `过去 ${weekly.days} 天从 ${weekly.totalSignals} 条 AI 与开发者信号中精选 Top ${weekly.items.length}：${topPreview}。`
    : `过去 ${weekly.days} 天精选 AI 工程、Agent、MCP 与开发者高分必读 Top 10 信号汇总。`;
  const description = truncateDescription(rawDescription, 150);

  let result = replaceHeadMetaTags(html, {
    title,
    description,
    canonicalUrl,
    ogType: 'website',
  });

  const jsonLd = buildWeeklyJsonLd(weekly, cleanBase, description);
  result = injectJsonLdIntoHead(result, jsonLd);

  const semanticHtml = buildWeeklySemanticHtml(weekly, description);
  result = injectSemanticRootHtml(result, semanticHtml);

  return result;
}

// --- /models SEO Injection (Meta + ItemList JSON-LD + Semantic Pre-Render) ---

export function buildModelsJsonLd(
  catalog: ModelCatalogResponse,
  baseUrl: string = DEFAULT_PUBLIC_BASE_URL,
  description?: string
): Record<string, unknown> {
  const cleanBase = stripTrailingSlashes(baseUrl || DEFAULT_PUBLIC_BASE_URL);
  const modelsUrl = `${cleanBase}/models`;

  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: '新模型速览 — 2026 主流 AI 模型大白话指南',
    ...(description ? { description } : {}),
    url: modelsUrl,
    numberOfItems: catalog.models.length,
    itemListElement: catalog.models.map((model, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: `${model.name}（${model.vendor}）— ${model.taglineZh}`,
      url: isSafeHttpUrl(model.officialUrl) ? model.officialUrl : modelsUrl,
    })),
  };
}

export function buildModelsSemanticHtml(
  catalog: ModelCatalogResponse,
  description: string
): string {
  const headerParts = [
    '<a href="/">Fathom AI 信号雷达</a>',
    `共收录 ${catalog.models.length} 款主流与新发模型`,
    `更新于 ${escapeHtml(catalog.updatedAt)}`,
  ];

  const listItems = catalog.models
    .map((model) => {
      const accessLabel = model.accessType === 'direct_cn' ? '国内直连' : '需海外网络';
      const newBadge = model.isNew ? '【新发布】' : '';
      const officialLink = isSafeHttpUrl(model.officialUrl)
        ? ` · <a href="${escapeHtml(model.officialUrl)}" rel="noopener noreferrer">官网入口</a>`
        : '';
      return [
        `    <li>`,
        `      <h2>${escapeHtml(`${newBadge}${model.name}（${model.vendor}）`)}</h2>`,
        `      <p>${escapeHtml(`${accessLabel} · ${model.priceSummaryZh} · ${model.taglineZh}`)}</p>`,
        `      <p>${escapeHtml(model.whatItDoesZh)}</p>`,
        `      <p>怎么用：${escapeHtml(model.howToUseZh)}${officialLink}</p>`,
        `    </li>`,
      ].join('\n');
    })
    .join('\n');

  const blocks = [
    `<main style="max-width:760px;margin:40px auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.6">`,
    `  <p>${headerParts.join(' · ')}</p>`,
    `  <h1>新模型速览 — 主流 AI 模型大白话指南</h1>`,
    `  <p>${escapeHtml(description)}</p>`,
    listItems ? `  <ol>\n${listItems}\n  </ol>` : '',
    `  <p><a href="/">返回实时信号雷达</a> · <a href="/weekly">本周必读 Top 10</a> · <a href="/digest">每日简报</a></p>`,
    `</main>`,
  ].filter(Boolean);

  return blocks.join('\n');
}

export function injectModelsSeoHtml(
  html: string,
  catalog: ModelCatalogResponse | null,
  baseUrl: string = DEFAULT_PUBLIC_BASE_URL
): string {
  if (!catalog) {
    return html;
  }

  const cleanBase = stripTrailingSlashes(baseUrl || DEFAULT_PUBLIC_BASE_URL);
  const canonicalUrl = `${cleanBase}/models`;
  const title = '新模型速览（2026）— 主流 AI 模型能做什么、怎么用、什么价格 · Fathom';
  const description = truncateDescription(
    `一页看懂最新和最常用的 ${catalog.models.length} 款 AI 模型：能做什么、国内能不能直接用、怎么上手、免费还是付费，零术语大白话速查指南。`,
    150
  );

  let result = replaceHeadMetaTags(html, {
    title,
    description,
    canonicalUrl,
    ogType: 'website',
  });

  const jsonLd = buildModelsJsonLd(catalog, cleanBase, description);
  result = injectJsonLdIntoHead(result, jsonLd);

  const semanticHtml = buildModelsSemanticHtml(catalog, description);
  result = injectSemanticRootHtml(result, semanticHtml);

  return result;
}

// --- /digest SEO Injection (Meta + CollectionPage/ItemList JSON-LD + Semantic Pre-Render) ---

function parseDigestTopItem(raw: unknown): DigestSeoTopItem | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const rawId = obj.itemId ?? obj.item_id;
  const itemId = Number(rawId);
  if (!Number.isSafeInteger(itemId) || itemId <= 0) {
    return null;
  }
  const verdict = normalizeHomeText(obj.verdict);
  if (verdict?.toLowerCase() === 'skip') {
    return null;
  }
  const rawScore = obj.score;
  const score =
    rawScore !== null && rawScore !== undefined && rawScore !== '' && Number.isFinite(Number(rawScore))
      ? Math.round(Number(rawScore))
      : null;

  return {
    itemId,
    title: String(obj.title ?? '').trim(),
    titleZh: normalizeHomeText(obj.titleZh ?? obj.title_zh),
    titleEn: normalizeHomeText(obj.titleEn ?? obj.title_en),
    sourceName: normalizeHomeText(obj.sourceName ?? obj.source_name),
    packCode: normalizeHomeText(obj.packCode ?? obj.pack_code),
    verdict,
    score,
    oneLiner: normalizeHomeText(obj.oneLiner ?? obj.one_liner),
  };
}

function formatDigestSeoDate(raw: unknown): string {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      return trimmed.slice(0, 10);
    }
    const ms = Date.parse(trimmed);
    if (!Number.isNaN(ms)) {
      return new Date(ms).toISOString().slice(0, 10);
    }
  }
  return '';
}

export async function queryDigestSeoData(
  sql: SqlClient,
  limit = DIGEST_SSR_LIMIT
): Promise<DigestSeoEntry[]> {
  const safeLimit = Math.max(1, Math.min(Math.trunc(limit), 20));
  const queryText = `
    SELECT
      id,
      digest_date,
      title,
      item_count,
      must_read_count,
      top_items_json,
      created_at
    FROM daily_digests
    ORDER BY digest_date DESC, created_at DESC
    LIMIT $1
  `;
  const rows = (await sql.query(queryText, [safeLimit])) as Record<string, unknown>[];
  return (rows ?? [])
    .map((row) => {
      const rawTop = asJson<unknown[]>(row.top_items_json, []);
      const topItems = Array.isArray(rawTop)
        ? rawTop.map(parseDigestTopItem).filter((entry): entry is DigestSeoTopItem => entry !== null)
        : [];
      return {
        id: Number(row.id),
        digestDate: formatDigestSeoDate(row.digest_date),
        title: String(row.title ?? '').trim(),
        itemCount: Number.isFinite(Number(row.item_count)) ? Math.max(0, Math.trunc(Number(row.item_count))) : 0,
        mustReadCount: Number.isFinite(Number(row.must_read_count))
          ? Math.max(0, Math.trunc(Number(row.must_read_count)))
          : 0,
        topItems,
      };
    })
    .filter((entry) => Number.isSafeInteger(entry.id) && entry.id > 0);
}

function resolveDigestTopTitle(item: DigestSeoTopItem): string {
  return item.titleZh?.trim() || item.title.trim() || item.titleEn?.trim() || `Signal #${item.itemId}`;
}

export function buildDigestJsonLd(
  digests: DigestSeoEntry[],
  baseUrl: string = DEFAULT_PUBLIC_BASE_URL,
  description?: string
): Record<string, unknown> {
  const cleanBase = stripTrailingSlashes(baseUrl || DEFAULT_PUBLIC_BASE_URL);
  const digestUrl = `${cleanBase}/digest`;
  const seenIds = new Set<number>();
  const listElements: Array<Record<string, unknown>> = [];

  for (const digest of digests) {
    for (const top of digest.topItems) {
      if (seenIds.has(top.itemId)) continue;
      seenIds.add(top.itemId);
      listElements.push({
        '@type': 'ListItem',
        position: listElements.length + 1,
        name: resolveDigestTopTitle(top),
        url: `${cleanBase}/items/${top.itemId}`,
      });
      if (listElements.length >= 15) {
        break;
      }
    }
    if (listElements.length >= 15) {
      break;
    }
  }

  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: '每日 AI 信号简报 — Fathom',
    ...(description ? { description } : {}),
    url: digestUrl,
    isPartOf: {
      '@type': 'WebSite',
      name: 'Fathom',
      url: `${cleanBase}/`,
    },
    mainEntity: {
      '@type': 'ItemList',
      name: '近期每日简报精选信号',
      numberOfItems: listElements.length,
      itemListElement: listElements,
    },
  };
}

export function buildDigestSemanticHtml(
  digests: DigestSeoEntry[],
  description: string
): string {
  const navLinks =
    '<a href="/">实时信号雷达</a> · ' +
    '<a href="/weekly">本周必读 Top 10</a> · ' +
    '<a href="/models">新模型速览</a> · ' +
    '<a href="/sources">信源目录</a> · ' +
    '<a href="/api/feed.xml">RSS 订阅</a>';

  const latest = digests[0];
  const headerParts = ['<a href="/">Fathom AI 工程与开发者信号雷达</a>'];
  if (latest?.digestDate) {
    headerParts.push(`最新期次 ${escapeHtml(latest.digestDate)}`);
  }

  const sections = digests.slice(0, 5).map((digest, digestIdx) => {
    const itemCap = digestIdx === 0 ? 8 : 4;
    const headingDate = digest.digestDate || digest.title || `简报 #${digest.id}`;
    const listItems = digest.topItems
      .slice(0, itemCap)
      .map((top) => {
        const title = resolveDigestTopTitle(top);
        const metaParts: string[] = [];
        if (typeof top.score === 'number' && Number.isFinite(top.score)) {
          metaParts.push(`AI 评分 ${Math.round(top.score)}/100`);
        }
        if (top.sourceName?.trim()) {
          metaParts.push(`来源：${top.sourceName.trim()}`);
        }
        const metaSuffix = metaParts.length > 0 ? `（${metaParts.join(' · ')}）` : '';
        const summary = top.oneLiner ? truncateDescription(top.oneLiner, 160) : '';
        const summaryHtml = summary ? `<p>${escapeHtml(summary)}</p>` : '';
        return `      <li><a href="/items/${top.itemId}">${escapeHtml(title)}</a>${escapeHtml(metaSuffix)}${summaryHtml}</li>`;
      })
      .join('\n');

    return [
      `  <section>`,
      `    <h2>${escapeHtml(`${headingDate} 每日简报（收录 ${digest.itemCount} 条 · 必读 ${digest.mustReadCount} 条）`)}</h2>`,
      listItems
        ? `    <ol>\n${listItems}\n    </ol>`
        : `    <p>本期简报暂无精选条目。</p>`,
      `  </section>`,
    ].join('\n');
  });

  const footerLinks =
    '<a href="/">实时信号雷达</a> · ' +
    '<a href="/weekly">本周必读 Top 10</a> · ' +
    '<a href="/models">新模型速览</a> · ' +
    '<a href="/digest">每日简报</a> · ' +
    '<a href="/sources">信源目录</a> · ' +
    '<a href="/api/feed.xml">RSS 订阅</a>';

  const blocks = [
    `<main style="max-width:760px;margin:40px auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.6">`,
    `  <header>`,
    `    <p>${headerParts.join(' · ')}</p>`,
    `    <h1>每日 AI 信号简报</h1>`,
    `    <p>${escapeHtml(description)}</p>`,
    `    <nav aria-label="Primary">${navLinks}</nav>`,
    `  </header>`,
    ...(sections.length > 0
      ? sections
      : [`  <p>每日简报正在生成，欢迎先浏览实时信号雷达、本周必读或信源目录。</p>`]),
    `  <footer>`,
    `    <p>${footerLinks}</p>`,
    `  </footer>`,
    `</main>`,
  ];

  return blocks.join('\n');
}

export function injectDigestSeoHtml(
  html: string,
  digests: DigestSeoEntry[] | null,
  baseUrl: string = DEFAULT_PUBLIC_BASE_URL
): string {
  if (!digests) {
    return html;
  }

  const cleanBase = stripTrailingSlashes(baseUrl || DEFAULT_PUBLIC_BASE_URL);
  const canonicalUrl = `${cleanBase}/digest`;
  const latest = digests[0];
  const title = latest?.digestDate
    ? `每日 AI 信号简报（${latest.digestDate}）— Fathom AI 工程与开发者信号雷达`
    : '每日 AI 信号简报 — Fathom AI 工程与开发者信号雷达';

  const previewTitles = (latest?.topItems ?? [])
    .slice(0, 3)
    .map(resolveDigestTopTitle)
    .filter(Boolean)
    .join('、');

  const rawDescription = previewTitles
    ? `${latest?.digestDate ? `${latest.digestDate} ` : ''}每日精选 ${latest?.itemCount ?? 0} 条 AI 工程与开发者信号（必读 ${latest?.mustReadCount ?? 0} 条）：${previewTitles}。`
    : '每日汇总高分 AI 工程、智能体与开发者技术动态简报，提供中英双语要点与精选 RSS 订阅。';
  const description = truncateDescription(rawDescription, 150);

  let result = replaceHeadMetaTags(html, {
    title,
    description,
    canonicalUrl,
    ogType: 'website',
  });
  result = injectJsonLdIntoHead(result, buildDigestJsonLd(digests, cleanBase, description));
  result = injectSemanticRootHtml(result, buildDigestSemanticHtml(digests, description));
  return result;
}

// --- /sources SEO Injection (Meta + CollectionPage/ItemList JSON-LD + Semantic Pre-Render) ---

export async function querySourcesSeoData(
  sql: SqlClient,
  limit = SOURCES_SSR_LIMIT
): Promise<SourceSeoEntry[]> {
  const safeLimit = Math.max(1, Math.min(Math.trunc(limit), 200));
  const queryText = `
    SELECT
      id,
      name,
      pack_code,
      source_type,
      endpoint
    FROM sources
    WHERE enabled = TRUE
    ORDER BY pack_code ASC, name ASC, id ASC
    LIMIT $1
  `;
  const rows = (await sql.query(queryText, [safeLimit])) as Record<string, unknown>[];
  return (rows ?? [])
    .map((row) => ({
      id: Number(row.id),
      name: String(row.name ?? '').trim(),
      packCode: normalizeHomeText(row.pack_code) ?? 'ai_agent',
      sourceType: normalizeHomeText(row.source_type) ?? 'rss',
      endpoint: normalizeHomeText(row.endpoint),
    }))
    .filter((entry) => Number.isSafeInteger(entry.id) && entry.id > 0 && entry.name.length > 0);
}

export function buildSourcesJsonLd(
  sources: SourceSeoEntry[],
  baseUrl: string = DEFAULT_PUBLIC_BASE_URL,
  description?: string
): Record<string, unknown> {
  const cleanBase = stripTrailingSlashes(baseUrl || DEFAULT_PUBLIC_BASE_URL);
  const sourcesUrl = `${cleanBase}/sources`;
  const listElements = sources.slice(0, 50).map((source, idx) => ({
    '@type': 'ListItem',
    position: idx + 1,
    name: source.name,
    url: isSafeHttpUrl(source.endpoint) ? source.endpoint.trim() : sourcesUrl,
  }));

  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: '信源目录与精选 RSS — Fathom',
    ...(description ? { description } : {}),
    url: sourcesUrl,
    isPartOf: {
      '@type': 'WebSite',
      name: 'Fathom',
      url: `${cleanBase}/`,
    },
    mainEntity: {
      '@type': 'ItemList',
      name: 'Fathom 活跃精选信源目录',
      numberOfItems: listElements.length,
      itemListElement: listElements,
    },
  };
}

export function buildSourcesSemanticHtml(
  sources: SourceSeoEntry[],
  description: string
): string {
  const navLinks =
    '<a href="/">实时信号雷达</a> · ' +
    '<a href="/weekly">本周必读 Top 10</a> · ' +
    '<a href="/models">新模型速览</a> · ' +
    '<a href="/digest">每日简报</a> · ' +
    '<a href="/api/feed.xml">RSS 订阅</a> · ' +
    '<a href="/api/sources/opml/export">OPML 导出</a>';

  const headerParts = ['<a href="/">Fathom AI 工程与开发者信号雷达</a>'];
  if (sources.length > 0) {
    headerParts.push(`共追踪 ${sources.length} 个活跃信源`);
  }

  const grouped = new Map<string, SourceSeoEntry[]>();
  for (const src of sources) {
    const key = src.packCode.trim() || 'ai_agent';
    const bucket = grouped.get(key) ?? [];
    bucket.push(src);
    grouped.set(key, bucket);
  }

  const orderedPackCodes = Array.from(grouped.keys()).sort((a, b) => {
    const idxA = SEO_PACK_ORDER.indexOf(a.toLowerCase());
    const idxB = SEO_PACK_ORDER.indexOf(b.toLowerCase());
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.localeCompare(b);
  });

  const sections = orderedPackCodes.map((packCode) => {
    const group = grouped.get(packCode) ?? [];
    const packLabel = resolveSeoPackLabel(packCode) || packCode;
    const listItems = group
      .map((src) => {
        const typeLabel = resolveSeoSourceTypeLabel(src.sourceType);
        return `      <li>${escapeHtml(src.name)}（${escapeHtml(typeLabel)}）</li>`;
      })
      .join('\n');

    return [
      `  <section>`,
      `    <h2>${escapeHtml(`${packLabel}（${group.length}）`)}</h2>`,
      `    <ul>\n${listItems}\n    </ul>`,
      `  </section>`,
    ].join('\n');
  });

  const footerLinks =
    '<a href="/">实时信号雷达</a> · ' +
    '<a href="/weekly">本周必读 Top 10</a> · ' +
    '<a href="/models">新模型速览</a> · ' +
    '<a href="/digest">每日简报</a> · ' +
    '<a href="/sources">信源目录</a> · ' +
    '<a href="/api/feed.xml">RSS 订阅</a>';

  const blocks = [
    `<main style="max-width:760px;margin:40px auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.6">`,
    `  <header>`,
    `    <p>${headerParts.join(' · ')}</p>`,
    `    <h1>信源目录与精选 RSS</h1>`,
    `    <p>${escapeHtml(description)}</p>`,
    `    <nav aria-label="Primary">${navLinks}</nav>`,
    `  </header>`,
    ...(sections.length > 0
      ? sections
      : [`  <p>信源目录正在加载中，欢迎先浏览实时信号雷达或订阅精选 RSS。</p>`]),
    `  <footer>`,
    `    <p>${footerLinks}</p>`,
    `  </footer>`,
    `</main>`,
  ];

  return blocks.join('\n');
}

export function injectSourcesSeoHtml(
  html: string,
  sources: SourceSeoEntry[] | null,
  baseUrl: string = DEFAULT_PUBLIC_BASE_URL
): string {
  if (!sources) {
    return html;
  }

  const cleanBase = stripTrailingSlashes(baseUrl || DEFAULT_PUBLIC_BASE_URL);
  const canonicalUrl = `${cleanBase}/sources`;
  const title = '信源目录与精选 RSS — Fathom AI 工程与开发者信号雷达';
  const countText = sources.length > 0 ? `${sources.length} 个` : '50+ ';
  const description = truncateDescription(
    `浏览 Fathom 追踪的 ${countText}AI 实验室、GitHub 雷达、Hacker News 与工程博客活跃信源，一键订阅去水精选 RSS 或导出 OPML。`,
    150
  );

  let result = replaceHeadMetaTags(html, {
    title,
    description,
    canonicalUrl,
    ogType: 'website',
  });
  result = injectJsonLdIntoHead(result, buildSourcesJsonLd(sources, cleanBase, description));
  result = injectSemanticRootHtml(result, buildSourcesSemanticHtml(sources, description));
  return result;
}

// --- Home `/` SEO Pre-Render (Lean DB Query + ItemList JSON-LD + Semantic Pre-Render) ---

function normalizeHomeText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function mapHomeSeoRow(row: Record<string, unknown>): HomeSeoItem {
  const rawScore = row.score;
  const score =
    rawScore !== null && rawScore !== undefined && rawScore !== '' && Number.isFinite(Number(rawScore))
      ? Math.round(Number(rawScore))
      : null;

  return {
    id: Number(row.id),
    title: String(row.title ?? ''),
    titleZh: normalizeHomeText(row.title_zh),
    titleEn: normalizeHomeText(row.title_en),
    summaryZh: normalizeHomeText(row.summary_zh),
    summaryEn: normalizeHomeText(row.summary_en),
    oneLiner: normalizeHomeText(row.one_liner),
    rawSummary: normalizeHomeText(row.raw_summary),
    sourceName: normalizeHomeText(row.source_name),
    score,
    publishedAt: toIsoOrNull(row.published_at),
  };
}

function resolveHomeHeadline(item: HomeSeoItem): string {
  return item.titleZh?.trim() || item.title.trim() || item.titleEn?.trim() || `Signal #${item.id}`;
}

function resolveHomeSummary(item: HomeSeoItem): string {
  return (
    item.summaryZh?.trim() ||
    item.oneLiner?.trim() ||
    item.summaryEn?.trim() ||
    item.rawSummary?.trim() ||
    ''
  );
}

function mergeUniqueHomeItems(
  primary: HomeSeoItem[],
  supplement: HomeSeoItem[],
  limit: number
): HomeSeoItem[] {
  const seen = new Set<number>();
  const merged: HomeSeoItem[] = [];
  for (const item of [...primary, ...supplement]) {
    if (!Number.isSafeInteger(item.id) || item.id <= 0 || seen.has(item.id)) {
      continue;
    }
    seen.add(item.id);
    merged.push(item);
    if (merged.length >= limit) {
      break;
    }
  }
  return merged;
}

/**
 * Fetches top homepage signals matching the default Radar Feed view:
 * last 24h prioritized, excluding `skip` noise, ordered by score DESC + traction tie-breaker.
 * Falls back to 7d (and all-time if 7d is still sparse) only when 24h yields fewer than HOME_SSR_MIN_24H_ITEMS.
 * Selects only lightweight columns (never raw_content or skill_md_content) with 0 LLM calls.
 */
export async function queryHomeSeoItems(
  sql: SqlClient,
  limit = HOME_SSR_LIMIT
): Promise<HomeSeoData> {
  const safeLimit = Math.max(1, Math.min(Math.trunc(limit), 50));
  const minThreshold = Math.min(safeLimit, HOME_SSR_MIN_24H_ITEMS);

  const runWindowQuery = async (days: number | null): Promise<HomeSeoItem[]> => {
    const params: unknown[] = [];
    const conditions: string[] = [
      `(a.id IS NULL OR a.verdict IS NULL OR LOWER(a.verdict) <> 'skip')`,
    ];
    if (days !== null) {
      params.push(days);
      conditions.push(
        `COALESCE(i.published_at, i.fetched_at) >= NOW() - ($${params.length}::int * INTERVAL '1 day')`
      );
    }
    params.push(safeLimit);
    const limitParam = `$${params.length}`;

    const queryText = `
      SELECT
        i.id,
        i.title,
        i.raw_summary,
        COALESCE(i.published_at, i.fetched_at) AS published_at,
        s.name AS source_name,
        a.title_zh,
        a.title_en,
        a.summary_zh,
        a.summary_en,
        a.one_liner,
        a.score
      FROM items i
      LEFT JOIN sources s ON s.id = i.source_id
      LEFT JOIN item_analyses a ON a.item_id = i.id
      WHERE ${conditions.join(' AND ')}
      ORDER BY COALESCE(a.score, 0) DESC, ${TRACTION_RANK_SQL} DESC, COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, i.id DESC
      LIMIT ${limitParam}
    `;

    const rows = (await sql.query(queryText, params)) as Record<string, unknown>[];
    return (rows ?? [])
      .map(mapHomeSeoRow)
      .filter((entry) => Number.isSafeInteger(entry.id) && entry.id > 0);
  };

  const dayItems = mergeUniqueHomeItems(await runWindowQuery(1), [], safeLimit);
  if (dayItems.length >= minThreshold) {
    return { items: dayItems, windowDays: 1 };
  }

  const weekItems = await runWindowQuery(7);
  const mergedWeek = mergeUniqueHomeItems(dayItems, weekItems, safeLimit);
  if (mergedWeek.length >= minThreshold) {
    return {
      items: mergedWeek,
      windowDays: mergedWeek.length > dayItems.length ? 7 : 1,
    };
  }

  const allItems = await runWindowQuery(null);
  const mergedAll = mergeUniqueHomeItems(mergedWeek, allItems, safeLimit);
  if (mergedAll.length > mergedWeek.length) {
    return { items: mergedAll, windowDays: null };
  }
  if (mergedWeek.length > dayItems.length) {
    return { items: mergedWeek, windowDays: 7 };
  }
  return {
    items: dayItems,
    windowDays: dayItems.length > 0 ? 1 : null,
  };
}

export function buildHomeJsonLd(
  data: HomeSeoData,
  baseUrl: string = DEFAULT_PUBLIC_BASE_URL
): Record<string, unknown> {
  const cleanBase = stripTrailingSlashes(baseUrl || DEFAULT_PUBLIC_BASE_URL);
  const uniqueItems = mergeUniqueHomeItems(data.items, [], HOME_SSR_LIMIT);
  const listName =
    data.windowDays === 1
      ? 'Fathom 近 24 小时 AI 工程高分信号'
      : data.windowDays === 7
        ? 'Fathom 近 7 天 AI 工程高分信号'
        : 'Fathom 近期 AI 工程高分信号';

  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: listName,
    url: `${cleanBase}/`,
    numberOfItems: uniqueItems.length,
    itemListElement: uniqueItems.map((item, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: resolveHomeHeadline(item),
      url: `${cleanBase}/items/${item.id}`,
    })),
  };
}

export function buildHomeSemanticHtml(data: HomeSeoData): string {
  const uniqueItems = mergeUniqueHomeItems(data.items, [], HOME_SSR_LIMIT);
  const sectionHeading =
    data.windowDays === 1
      ? '近 24 小时高分信号'
      : data.windowDays === 7
        ? '近 7 天高分信号'
        : '近期高分信号';

  const navLinks =
    '<a href="/weekly">本周必读 Top 10</a> · ' +
    '<a href="/models">新模型速览</a> · ' +
    '<a href="/digest">每日简报</a> · ' +
    '<a href="/sources">信源目录</a> · ' +
    '<a href="/api/feed.xml">RSS 订阅</a>';

  const listItems = uniqueItems
    .map((item) => {
      const headline = resolveHomeHeadline(item);
      const summary = truncateDescription(resolveHomeSummary(item), 180);
      const metaParts: string[] = [];
      if (typeof item.score === 'number' && Number.isFinite(item.score)) {
        metaParts.push(`AI 评分 ${Math.round(item.score)}/100`);
      }
      if (item.sourceName?.trim()) {
        metaParts.push(`来源：${item.sourceName.trim()}`);
      }
      const metaSuffix = metaParts.length > 0 ? `（${metaParts.join(' · ')}）` : '';
      const summaryHtml = summary ? `<p>${escapeHtml(summary)}</p>` : '';
      return `      <li><a href="/items/${item.id}">${escapeHtml(headline)}</a>${escapeHtml(metaSuffix)}${summaryHtml}</li>`;
    })
    .join('\n');

  const blocks = [
    `<main style="max-width:760px;margin:40px auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.6">`,
    `  <header>`,
    `    <h1>Fathom — AI 工程与开发者信号雷达</h1>`,
    `    <p>免费、无广告的 AI 工程与开发者信号雷达：AI 验货打分、大白话中英双语摘要与精选 RSS 订阅。</p>`,
    `    <nav aria-label="Primary">${navLinks}</nav>`,
    `  </header>`,
    `  <section>`,
    `    <h2>${sectionHeading}</h2>`,
    listItems
      ? `    <ol>\n${listItems}\n    </ol>`
      : `    <p>实时信号正在刷新，欢迎浏览本周必读与新模型速览。</p>`,
    `  </section>`,
    `  <footer>`,
    `    <p>${navLinks}</p>`,
    `  </footer>`,
    `</main>`,
  ];

  return blocks.join('\n');
}

export function injectHomeSeoHtml(
  html: string,
  data: HomeSeoData | null,
  baseUrl: string = DEFAULT_PUBLIC_BASE_URL
): string {
  if (!data) {
    return html;
  }

  const cleanBase = stripTrailingSlashes(baseUrl || DEFAULT_PUBLIC_BASE_URL);
  let result = html;

  const uniqueItems = mergeUniqueHomeItems(data.items, [], HOME_SSR_LIMIT);
  if (uniqueItems.length > 0) {
    const jsonLd = buildHomeJsonLd({ items: uniqueItems, windowDays: data.windowDays }, cleanBase);
    result = injectJsonLdIntoHead(result, jsonLd);
  }

  const semanticHtml = buildHomeSemanticHtml({ items: uniqueItems, windowDays: data.windowDays });
  result = injectSemanticRootHtml(result, semanticHtml);

  return result;
}

// --- Dynamic /llms.txt (llmstxt.org) ---

const LLMS_CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function sanitizeLlmsText(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(LLMS_CONTROL_CHARS, '')
    .replace(/[\r\n\t\u2028\u2029]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeLlmsLinkLabel(raw: string): string {
  return sanitizeLlmsText(raw).replace(/\[/g, '(').replace(/\]/g, ')');
}

export function mapCardToLlmsTxtItem(card: ItemCard): LlmsTxtItem {
  return {
    id: card.id,
    title: card.title,
    titleZh: card.titleZh ?? card.analysis?.titleZh ?? null,
    summaryZh: card.summaryZh ?? card.analysis?.summaryZh ?? null,
    summaryEn: card.summaryEn ?? card.analysis?.summaryEn ?? null,
    oneLiner: card.analysis?.oneLiner ?? card.rawSummary ?? null,
    score: card.analysis?.score ?? null,
    sourceName: card.sourceName ?? null,
    canonicalUrl: card.canonicalUrl ?? null,
  };
}

export async function queryEnabledSourceCount(sql: SqlClient): Promise<number> {
  const rows = (await sql.query(
    'SELECT COUNT(*)::int AS total_sources FROM sources WHERE enabled = TRUE',
    []
  )) as Record<string, unknown>[];
  const count = Number(rows?.[0]?.total_sources ?? 0);
  return Number.isFinite(count) && count > 0 ? Math.trunc(count) : 0;
}

export function buildLlmsTxt(
  baseUrl: string,
  items: LlmsTxtItem[],
  stats: LlmsTxtStats
): string {
  const cleanBase = stripTrailingSlashes(sanitizeLlmsText(baseUrl) || DEFAULT_PUBLIC_BASE_URL);
  const totalSources =
    Number.isFinite(stats.totalSources) && stats.totalSources > 0
      ? Math.trunc(stats.totalSources)
      : 0;
  const totalWeeklySignals =
    Number.isFinite(stats.totalWeeklySignals) && stats.totalWeeklySignals > 0
      ? Math.trunc(stats.totalWeeklySignals)
      : 0;
  const mustReadWeekly =
    Number.isFinite(stats.mustReadWeekly) && stats.mustReadWeekly > 0
      ? Math.trunc(stats.mustReadWeekly)
      : 0;

  const sourceCountLabel = totalSources > 0 ? `${totalSources}` : '50+';

  const lines: string[] = [
    '# Fathom — AI 工程与开发者信号雷达 (AI Engineering & Developer Signal Radar)',
    '',
    `> Free bilingual (zh-CN / EN) curated AI engineering & developer signal radar tracking ${sourceCountLabel} first-party AI labs, GitHub radars/releases, Show HN, Lobsters, and Hugging Face Daily Papers with 0–100 AI scoring, SKILL.md security checks, and multi-source resonance.`,
  ];

  const snapshotParts: string[] = [];
  if (totalSources > 0) {
    snapshotParts.push(`${totalSources} active sources`);
  }
  if (totalWeeklySignals > 0) {
    snapshotParts.push(`${totalWeeklySignals} signals tracked in the past 7 days`);
  }
  if (mustReadWeekly > 0) {
    snapshotParts.push(`${mustReadWeekly} must-read signals`);
  }
  if (snapshotParts.length > 0) {
    lines.push('', `Live Radar Snapshot: ${snapshotParts.join(' · ')}.`);
  }

  lines.push(
    '',
    '## Core Pages',
    `- [Home Radar Feed (24h Top Signals)](${cleanBase}/): Highest-scored AI engineering, coding agent, MCP, and open-source signals from the last 24 hours.`,
    `- [Weekly Top 10 Must-Read](${cleanBase}/weekly): Deduplicated top 10 highest-impact signals of the past 7 days with one-click Markdown & poster sharing.`,
    `- [新模型速览 / New Models Quick Guide](${cleanBase}/models): Plain-language consumer guide to new and mainstream AI models — what each model does, how to access it, and pricing.`,
    `- [Daily Digest](${cleanBase}/digest): Automated daily bilingual synthesis of top verified signals.`,
    `- [Sources & OPML](${cleanBase}/sources): Directory of tracked sources (with OPML export).`,
    '',
    '## Machine-Readable Feeds & Discovery',
    `- [Curated RSS 2.0 Feed](${cleanBase}/api/feed.xml): High-signal curated RSS feed for Folo, Reeder, and RSS readers.`,
    `- [Dynamic XML Sitemap](${cleanBase}/sitemap.xml): Search-engine sitemap covering core pages and up to ${SITEMAP_MAX_ITEMS} high-score item analyses.`,
    `- [Curated AI Models JSON API](${cleanBase}/api/models): Public JSON catalog of new and mainstream AI models with plain-language descriptions, access type, and pricing.`,
    `- [Weekly Top 10 JSON API](${cleanBase}/api/digests/weekly): Public JSON endpoint for this week's deduplicated Top 10 signals.`,
    `- [Public Signal Stream JSON API](${cleanBase}/api/items?days=1&excludeSkip=true&limit=20): Public JSON endpoint for top recent signals.`,
    '',
    "## This Week's Top 10 Must-Read Signals (Live)"
  );

  const seenIds = new Set<number>();
  const uniqueItems: LlmsTxtItem[] = [];
  for (const item of items) {
    if (!Number.isSafeInteger(item.id) || item.id <= 0 || seenIds.has(item.id)) {
      continue;
    }
    seenIds.add(item.id);
    uniqueItems.push(item);
    if (uniqueItems.length >= 10) {
      break;
    }
  }

  if (uniqueItems.length === 0) {
    lines.push(
      `- [Browse Weekly Top 10](${cleanBase}/weekly): Live weekly signals are temporarily refreshing; see the Weekly Top 10 page or JSON API for the latest ranked items.`
    );
  } else {
    uniqueItems.forEach((item, idx) => {
      const rank = String(idx + 1).padStart(2, '0');
      const rawTitle = sanitizeLlmsText(item.titleZh) || sanitizeLlmsText(item.title) || `Signal #${item.id}`;
      const labelTitle = sanitizeLlmsLinkLabel(truncateDescription(rawTitle, 120));
      const scoreSuffix =
        typeof item.score === 'number' && Number.isFinite(item.score)
          ? ` (${Math.round(item.score)}/100)`
          : '';

      const zhSummary = truncateDescription(
        sanitizeLlmsText(item.summaryZh) || sanitizeLlmsText(item.oneLiner),
        160
      );
      const enSummary = truncateDescription(sanitizeLlmsText(item.summaryEn), 160);
      let summary = '';
      if (zhSummary && enSummary && zhSummary !== enSummary) {
        summary = `${zhSummary} / ${enSummary}`;
      } else {
        summary = zhSummary || enSummary || truncateDescription(sanitizeLlmsText(item.title), 160);
      }

      const metaParts: string[] = [];
      const cleanSource = sanitizeLlmsText(item.sourceName);
      if (cleanSource) {
        metaParts.push(`Source: ${cleanSource}`);
      }
      const cleanCanonical = item.canonicalUrl
        ? item.canonicalUrl.replace(/[\u0000-\u001F\u007F\u2028\u2029]/g, '').trim()
        : '';
      if (isSafeHttpUrl(cleanCanonical)) {
        metaParts.push(`Original: ${cleanCanonical}`);
      }
      const metaSuffix = metaParts.length > 0 ? ` (${metaParts.join(' | ')})` : '';

      const detail = summary ? `${summary}${metaSuffix}` : metaSuffix.trim();
      const bullet = detail
        ? `- [${rank}. ${labelTitle}${scoreSuffix}](${cleanBase}/items/${item.id}): ${detail}`
        : `- [${rank}. ${labelTitle}${scoreSuffix}](${cleanBase}/items/${item.id})`;
      lines.push(bullet);
    });
  }

  lines.push('');
  return lines.join('\n');
}
