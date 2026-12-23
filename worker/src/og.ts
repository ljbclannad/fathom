import { asJson, toIsoOrNull, type SqlClient } from './db';
import {
  DEFAULT_PROXIMITY_DAYS,
  extractEventKey,
  extractSearchToken,
  toSqlLikePattern,
} from './lib/clustering';
import {
  buildItemJsonLd,
  buildItemSemanticHtml,
  DEFAULT_PUBLIC_BASE_URL,
  escapeHtml,
  injectJsonLdIntoHead,
  injectSemanticRootHtml,
  ITEM_RELATED_MIN_SCORE,
  ITEM_RELATED_SSR_LIMIT,
  replaceHeadMetaTags,
  stripTrailingSlashes,
  truncateDescription,
  type ItemResonanceSeoInfo,
  type RelatedItemSeoLink,
} from './seo';
import type { WorkerEnv } from './types';

export { escapeHtml, truncateDescription };
export type { ItemResonanceSeoInfo, RelatedItemSeoLink };

export interface ItemOgRecord {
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
  eventKey?: string | null;
  resonance?: ItemResonanceSeoInfo | null;
  relatedItems?: RelatedItemSeoLink[];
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
      i.content_type,
      i.provenance,
      i.raw_summary,
      (COALESCE(i.metadata_json, '{}'::jsonb) - 'skill_md_content') AS metadata_json,
      COALESCE(i.published_at, i.fetched_at) AS published_at,
      s.name AS source_name,
      COALESCE(NULLIF(s.pack_code, ''), NULLIF(i.metadata_json->>'pack_code', ''), 'ai_agent') AS pack_code,
      a.title_zh,
      a.title_en,
      a.summary_zh,
      a.summary_en,
      a.one_liner,
      a.fit_scenarios,
      a.highlights_json,
      a.highlights_zh_json,
      a.highlights_en_json,
      a.tags_json,
      a.verdict,
      a.score
    FROM items i
    LEFT JOIN sources s ON s.id = i.source_id
    LEFT JOIN item_analyses a ON a.item_id = i.id
    WHERE i.id = $1
      AND LOWER(COALESCE(a.verdict, '')) <> 'skip'
    LIMIT 1
  `;

  const rows = (await sql.query(queryText, [itemId])) as Record<string, unknown>[];
  if (!rows || rows.length === 0) {
    return null;
  }

  const row = rows[0];
  const verdict = normalizeNullableText(row.verdict);
  if (verdict?.toLowerCase() === 'skip') {
    return null;
  }

  const rawScore = row.score;
  const parsedScore =
    rawScore !== null && rawScore !== undefined && rawScore !== '' && Number.isFinite(Number(rawScore))
      ? Math.round(Number(rawScore))
      : null;

  const rawMetadata = asJson<Record<string, unknown>>(row.metadata_json, {});
  const canonicalUrl = normalizeNullableText(row.canonical_url);
  const title = String(row.title ?? '');
  const rawSummary = normalizeNullableText(row.raw_summary);
  const topics = parseStringArray(rawMetadata.topics);
  const eventKey = extractEventKey(canonicalUrl ?? '', rawMetadata, title, rawSummary ?? '');

  return {
    id: Number(row.id),
    title,
    author: normalizeNullableText(row.author),
    canonicalUrl,
    contentType: normalizeNullableText(row.content_type),
    provenance: normalizeNullableText(row.provenance),
    packCode: normalizeNullableText(row.pack_code),
    rawSummary,
    publishedAt: toIsoOrNull(row.published_at),
    sourceName: normalizeNullableText(row.source_name),
    titleZh: normalizeNullableText(row.title_zh),
    titleEn: normalizeNullableText(row.title_en),
    summaryZh: normalizeNullableText(row.summary_zh),
    summaryEn: normalizeNullableText(row.summary_en),
    oneLiner: normalizeNullableText(row.one_liner),
    fitScenarios: normalizeNullableText(row.fit_scenarios),
    highlights: parseStringArray(row.highlights_json),
    highlightsZh: parseStringArray(row.highlights_zh_json),
    highlightsEn: parseStringArray(row.highlights_en_json),
    tags: parseStringArray(row.tags_json),
    topics,
    verdict,
    score: parsedScore,
    eventKey,
  };
}

export async function queryRelatedItemsForSeo(
  sql: SqlClient,
  itemId: number,
  packCode?: string | null,
  limit = ITEM_RELATED_SSR_LIMIT
): Promise<RelatedItemSeoLink[]> {
  const safeLimit = Math.max(1, Math.min(Math.trunc(limit), 10));
  const targetPack = packCode?.trim() || 'ai_agent';
  const queryText = `
    SELECT
      i.id,
      i.title,
      a.title_zh,
      s.name AS source_name,
      a.score
    FROM items i
    LEFT JOIN sources s ON s.id = i.source_id
    LEFT JOIN item_analyses a ON a.item_id = i.id
    WHERE i.id <> $1
      AND LOWER(COALESCE(a.verdict, '')) <> 'skip'
      AND COALESCE(a.score, 0) >= ${ITEM_RELATED_MIN_SCORE}
    ORDER BY
      CASE WHEN LOWER(COALESCE(NULLIF(s.pack_code, ''), NULLIF(i.metadata_json->>'pack_code', ''), 'ai_agent')) = LOWER($2) THEN 0 ELSE 1 END ASC,
      COALESCE(a.score, 0) DESC,
      COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST,
      i.id DESC
    LIMIT $3
  `;

  const rows = (await sql.query(queryText, [itemId, targetPack, safeLimit])) as Record<string, unknown>[];
  const seen = new Set<number>();
  const related: RelatedItemSeoLink[] = [];
  for (const row of rows ?? []) {
    const id = Number(row.id);
    if (!Number.isSafeInteger(id) || id <= 0 || id === itemId || seen.has(id)) {
      continue;
    }
    seen.add(id);
    const rawScore = row.score;
    const score =
      rawScore !== null && rawScore !== undefined && rawScore !== '' && Number.isFinite(Number(rawScore))
        ? Math.round(Number(rawScore))
        : null;
    related.push({
      id,
      title: String(row.title ?? '').trim(),
      titleZh: normalizeNullableText(row.title_zh),
      sourceName: normalizeNullableText(row.source_name),
      score,
    });
    if (related.length >= safeLimit) {
      break;
    }
  }
  return related;
}

export async function queryItemResonanceForSeo(
  sql: SqlClient,
  item: ItemOgRecord
): Promise<ItemResonanceSeoInfo | null> {
  if (!item.eventKey) {
    return null;
  }
  const searchToken = extractSearchToken(item.eventKey);
  const likePattern = toSqlLikePattern(searchToken);
  if (!likePattern) {
    return null;
  }

  const params: unknown[] = [item.id, likePattern];
  let timeClause = '';
  if (item.publishedAt) {
    const anchorMs = Date.parse(item.publishedAt);
    if (!Number.isNaN(anchorMs)) {
      const proximityMs = DEFAULT_PROXIMITY_DAYS * 24 * 60 * 60 * 1000;
      params.push(
        new Date(anchorMs - proximityMs).toISOString(),
        new Date(anchorMs + proximityMs).toISOString()
      );
      timeClause = `AND COALESCE(i.published_at, i.fetched_at) BETWEEN $3::timestamptz AND $4::timestamptz`;
    }
  }

  const queryText = `
    SELECT
      i.id,
      i.title,
      i.canonical_url,
      (COALESCE(i.metadata_json, '{}'::jsonb) - 'skill_md_content') AS metadata_json,
      s.name AS source_name,
      a.verdict
    FROM items i
    LEFT JOIN sources s ON s.id = i.source_id
    LEFT JOIN item_analyses a ON a.item_id = i.id
    WHERE i.id <> $1
      AND LOWER(COALESCE(a.verdict, '')) <> 'skip'
      AND (
        i.canonical_url ILIKE $2 ESCAPE '\\'
        OR COALESCE(i.metadata_json::text, '') ILIKE $2 ESCAPE '\\'
      )
      ${timeClause}
    ORDER BY COALESCE(a.score, 0) DESC, COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, i.id DESC
    LIMIT 20
  `;

  const rows = (await sql.query(queryText, params)) as Record<string, unknown>[];
  const matchedSiblings: Array<{ id: number; sourceName: string | null }> = [];
  const seenIds = new Set<number>();

  for (const row of rows ?? []) {
    const sibId = Number(row.id);
    if (!Number.isSafeInteger(sibId) || sibId <= 0 || sibId === item.id || seenIds.has(sibId)) {
      continue;
    }
    const verdict = normalizeNullableText(row.verdict);
    if (verdict?.toLowerCase() === 'skip') {
      continue;
    }
    const sibMetadata = asJson<Record<string, unknown>>(row.metadata_json, {});
    const sibCanonical = normalizeNullableText(row.canonical_url) ?? '';
    const sibTitle = String(row.title ?? '');
    const sibEventKey = extractEventKey(sibCanonical, sibMetadata, sibTitle, '');
    if (sibEventKey !== item.eventKey) {
      continue;
    }
    seenIds.add(sibId);
    matchedSiblings.push({
      id: sibId,
      sourceName: normalizeNullableText(row.source_name),
    });
  }

  if (matchedSiblings.length === 0) {
    return null;
  }

  const seenSources = new Set<string>();
  const sources: string[] = [];
  for (const candidate of [item.sourceName, ...matchedSiblings.map((s) => s.sourceName)]) {
    const trimmed = candidate?.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seenSources.has(key)) continue;
    seenSources.add(key);
    sources.push(trimmed);
  }

  return {
    count: matchedSiblings.length + 1,
    sources,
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
    item.rawSummary?.trim() ||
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
