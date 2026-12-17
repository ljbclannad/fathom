import { asJson, toIsoOrNull, type SqlClient } from './db';
import {
  buildItemJsonLd,
  buildItemSemanticHtml,
  DEFAULT_PUBLIC_BASE_URL,
  escapeHtml,
  injectJsonLdIntoHead,
  injectSemanticRootHtml,
  replaceHeadMetaTags,
  stripTrailingSlashes,
  truncateDescription,
} from './seo';
import type { WorkerEnv } from './types';

export { escapeHtml, truncateDescription };

export interface ItemOgRecord {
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

export function parsePositiveItemId(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^[1-9]\d*$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export function resolvePublicBaseUrl(env: WorkerEnv, reqUrl: string): string {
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

function normalizeNullableText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseStringArray(raw: unknown): string[] {
  return asJson<unknown[]>(raw, [])
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export async function queryItemForOg(
  sql: SqlClient,
  itemId: number
): Promise<ItemOgRecord | null> {
  const queryText = `
    SELECT
      i.id,
      i.title,
      i.author,
      i.canonical_url,
      COALESCE(i.published_at, i.fetched_at) AS published_at,
      s.name AS source_name,
      a.title_zh,
      a.title_en,
      a.summary_zh,
      a.summary_en,
      a.one_liner,
      a.highlights_zh_json,
      a.highlights_en_json,
      a.tags_json,
      a.score
    FROM items i
    LEFT JOIN sources s ON s.id = i.source_id
    LEFT JOIN item_analyses a ON a.item_id = i.id
    WHERE i.id = $1
    LIMIT 1
  `;

  const rows = (await sql.query(queryText, [itemId])) as Record<string, unknown>[];
  if (!rows || rows.length === 0) {
    return null;
  }

  const row = rows[0];
  const rawScore = row.score;
  const parsedScore =
    rawScore !== null && rawScore !== undefined && rawScore !== '' && Number.isFinite(Number(rawScore))
      ? Math.round(Number(rawScore))
      : null;

  return {
    id: Number(row.id),
    title: String(row.title ?? ''),
    author: normalizeNullableText(row.author),
    canonicalUrl: normalizeNullableText(row.canonical_url),
    publishedAt: toIsoOrNull(row.published_at),
    sourceName: normalizeNullableText(row.source_name),
    titleZh: normalizeNullableText(row.title_zh),
    titleEn: normalizeNullableText(row.title_en),
    summaryZh: normalizeNullableText(row.summary_zh),
    summaryEn: normalizeNullableText(row.summary_en),
    oneLiner: normalizeNullableText(row.one_liner),
    highlightsZh: parseStringArray(row.highlights_zh_json),
    highlightsEn: parseStringArray(row.highlights_en_json),
    tags: parseStringArray(row.tags_json),
    score: parsedScore,
  };
}

export function injectItemOgTags(
  html: string,
  item: ItemOgRecord | null,
  baseUrl: string = DEFAULT_PUBLIC_BASE_URL
): string {
  if (!item) {
    return html;
  }

  const displayTitle = item.titleZh?.trim() || item.title.trim() || 'AI 工程与开发者信号';
  const scorePrefix =
    item.score !== null && Number.isFinite(item.score) ? `[${Math.round(item.score)}分] ` : '';
  const ogTitle = `${scorePrefix}${displayTitle} — Fathom`;

  const rawDescription =
    item.summaryZh?.trim() ||
    item.oneLiner?.trim() ||
    item.summaryEn?.trim() ||
    item.title.trim() ||
    'Fathom — AI 工程与开发者信号雷达';
  const ogDescription = truncateDescription(rawDescription, 150);

  const cleanBase = stripTrailingSlashes(baseUrl || DEFAULT_PUBLIC_BASE_URL);
  const ogUrl = `${cleanBase}/items/${item.id}`;

  let result = replaceHeadMetaTags(html, {
    title: ogTitle,
    description: ogDescription,
    canonicalUrl: ogUrl,
    ogType: 'article',
  });

  const jsonLd = buildItemJsonLd(item, cleanBase);
  result = injectJsonLdIntoHead(result, jsonLd);

  const semanticHtml = buildItemSemanticHtml(item);
  result = injectSemanticRootHtml(result, semanticHtml);

  return result;
}
