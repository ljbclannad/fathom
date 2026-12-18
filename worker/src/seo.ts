import { MODEL_CATALOG_UPDATED_AT } from './lib/modelsCatalog';
import { toIsoOrNull, type SqlClient } from './db';
import type { ItemCard, ModelCatalogResponse, WeeklyTopResponse } from './types';

export const DEFAULT_PUBLIC_BASE_URL = 'https://radar.manbangbang.com';
export const SITEMAP_MAX_ITEMS = 500;
export const SITEMAP_MIN_SCORE = 60;

const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export interface SitemapItemRecord {
  id: number;
  updatedAt: string | null;
  score: number;
}

export interface ItemSeoInput {
  id: number;
  title: string;
  author?: string | null;
  canonicalUrl?: string | null;
  publishedAt?: string | null;
  sourceName: string | null;
  titleZh: string | null;
  titleEn?: string | null;
  summaryZh: string | null;
  summaryEn: string | null;
  oneLiner: string | null;
  highlightsZh?: string[];
  highlightsEn?: string[];
  tags?: string[];
  score: number | null;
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

// --- Dynamic Sitemap ---

export async function querySitemapItems(
  sql: SqlClient,
  limit = SITEMAP_MAX_ITEMS
): Promise<SitemapItemRecord[]> {
  const safeLimit = Math.max(1, Math.min(Math.trunc(limit), SITEMAP_MAX_ITEMS));
  const queryText = `
    SELECT i.id, COALESCE(i.published_at, i.fetched_at) AS updated_at, COALESCE(a.score, 0) AS score
    FROM items i
    LEFT JOIN item_analyses a ON a.item_id = i.id
    WHERE LOWER(COALESCE(a.verdict, '')) <> 'skip'
      AND COALESCE(a.score, 0) >= ${SITEMAP_MIN_SCORE}
    ORDER BY COALESCE(i.published_at, i.fetched_at) DESC, i.id DESC
    LIMIT $1
  `;

  const rows = (await sql.query(queryText, [safeLimit])) as Record<string, unknown>[];
  return (rows ?? [])
    .map((row) => ({
      id: Number(row.id),
      updatedAt: toIsoOrNull(row.updated_at),
      score: row.score !== null && row.score !== undefined ? Number(row.score) : 0,
    }))
    .filter((entry) => Number.isSafeInteger(entry.id) && entry.id > 0);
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
  baseUrl: string = DEFAULT_PUBLIC_BASE_URL
): string {
  const cleanBase = stripTrailingSlashes(baseUrl || DEFAULT_PUBLIC_BASE_URL);
  const newestIso = findNewestIsoDate(items);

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
      lastmod: `${MODEL_CATALOG_UPDATED_AT}T00:00:00.000Z`,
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
    item.title.trim() ||
    'Fathom — AI 工程与开发者信号雷达';
  const description = truncateDescription(rawDescription, 150);

  const authorName = item.author?.trim() || item.sourceName?.trim() || 'Fathom';
  const cleanTags = (item.tags ?? []).map((t) => t.trim()).filter(Boolean);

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
    ...(cleanTags.length > 0 ? { keywords: cleanTags } : {}),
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

  const metaParts: string[] = ['<a href="/">Fathom AI 工程与开发者信号雷达</a>'];
  if (item.sourceName?.trim()) {
    metaParts.push(escapeHtml(item.sourceName.trim()));
  }
  if (item.score !== null && Number.isFinite(item.score)) {
    metaParts.push(`AI 评分 ${Math.round(item.score)}/100`);
  }

  const primarySummary = item.summaryZh?.trim() || item.oneLiner?.trim() || '';
  const secondarySummary =
    item.summaryEn?.trim() && item.summaryEn.trim() !== primarySummary
      ? item.summaryEn.trim()
      : '';

  const highlightsSource =
    item.highlightsZh && item.highlightsZh.length > 0
      ? item.highlightsZh
      : item.highlightsEn ?? [];
  const highlights = highlightsSource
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
  if (highlights.length > 0) {
    const listItems = highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('');
    blocks.push(`  <ul>${listItems}</ul>`);
  }

  const footerLinks: string[] = [];
  if (isSafeHttpUrl(item.canonicalUrl)) {
    footerLinks.push(
      `<a href="${escapeHtml(item.canonicalUrl.trim())}" rel="noopener noreferrer">查看原文</a>`
    );
  }
  footerLinks.push(`<a href="/weekly">本周必读 Top 10</a>`);
  blocks.push(`  <p>${footerLinks.join(' · ')}</p>`);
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
    `- [Dynamic XML Sitemap](${cleanBase}/sitemap.xml): Search-engine sitemap covering core pages and up to 500 high-score item analyses.`,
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
