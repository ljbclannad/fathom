import { Hono } from 'hono';
import { requireAuth } from '../auth';
import { asJson, getSql, toIso, toIsoOrNull, type SqlClient } from '../db';
import {
  clusterItemsWithSiblings,
  collectSiblingLikePatterns,
  DEFAULT_PROXIMITY_DAYS,
  enrichItemDetail,
  extractEventKey,
  extractSearchToken,
  sortItemCards,
  toSqlLikePattern,
} from '../lib/clustering';
import type {
  Analysis,
  AppEnv,
  ItemCard,
  ItemDetail,
  MarkReadRequest,
  MarkReadResponse,
  Note,
  SecurityFinding,
  SecurityReport,
  UpdateNoteRequest,
} from '../types';

export type ItemSortMode = 'score' | 'latest';

export const DEFAULT_FEED_LIMIT = 40;
export const MAX_FEED_LIMIT = 100;
export const MAX_EXTENDED_LIMIT = 300;
export const MAX_SIBLING_LOOKBACK_LIMIT = 600;
export const MAX_DETAIL_RAW_CONTENT_CHARS = 24_000;
export const MAX_DETAIL_SKILL_MD_CHARS = 16_000;
export const DETAIL_TRUNCATION_SUFFIX =
  '\n\n… (content truncated for performance; open original link for full text)';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const ITEM_CARD_METADATA_KEYS = [
  'stars',
  'stargazers_count',
  'forks',
  'repo_full_name',
  'language',
  'topics',
  'points',
  'hn_points',
  'upvotes',
  'external_url',
  'story_url',
  'detected_files',
  'pack_code',
  'pushed_at',
  'open_issues',
  'arxivId',
  'arxivUrl',
  'arxiv_id',
  'arxiv_url',
  'source_type',
  'tag_name',
  'release_tag',
  'license',
  'organization',
  'skill_md_path',
] as const;

export function pickCardMetadata(
  rawMetadata: Record<string, unknown>
): Record<string, unknown> {
  const slim: Record<string, unknown> = {};
  for (const key of ITEM_CARD_METADATA_KEYS) {
    if (key in rawMetadata && rawMetadata[key] !== undefined) {
      slim[key] = rawMetadata[key];
    }
  }
  return slim;
}

export function boundDetailText(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, maxChars)}${DETAIL_TRUNCATION_SUFFIX}`;
}

export interface ItemListFilter {
  pack?: string | null;
  sourceId?: number | null;
  contentType?: string | null;
  verdict?: string | null;
  riskLevel?: string | null;
  tag?: string | null;
  q?: string | null;
  bookmarkedOnly?: boolean;
  unreadOnly?: boolean;
  days?: number | null;
  excludeSkip?: boolean;
  sort?: string | null;
  limit?: number;
  offset?: number;
  cluster?: boolean;
  allowExtendedLimit?: boolean;
}

export function normalizeFeedLimit(
  raw: string | number | null | undefined,
  maxLimit = MAX_FEED_LIMIT
): number {
  if (raw === undefined || raw === null) {
    return DEFAULT_FEED_LIMIT;
  }
  if (typeof raw === 'string' && !raw.trim()) {
    return DEFAULT_FEED_LIMIT;
  }
  const parsed = typeof raw === 'number' ? raw : Number(raw.trim());
  if (!Number.isFinite(parsed)) {
    return DEFAULT_FEED_LIMIT;
  }
  return Math.max(1, Math.min(Math.trunc(parsed), maxLimit));
}

export function normalizeFeedOffset(raw: string | number | null | undefined): number {
  if (raw === undefined || raw === null) {
    return 0;
  }
  if (typeof raw === 'string' && !raw.trim()) {
    return 0;
  }
  const parsed = typeof raw === 'number' ? raw : Number(raw.trim());
  if (!Number.isFinite(parsed)) {
    return 0;
  }
  return Math.max(0, Math.trunc(parsed));
}

export function normalizeItemSort(raw: string | null | undefined): ItemSortMode {
  return raw?.trim().toLowerCase() === 'latest' ? 'latest' : 'score';
}

export const TRACTION_RANK_SQL =
  "GREATEST(" +
  "CASE WHEN COALESCE(i.metadata_json->>'stars', '') ~ '^[0-9]+$' THEN (i.metadata_json->>'stars')::bigint ELSE 0 END, " +
  "CASE WHEN COALESCE(i.metadata_json->>'stargazers_count', '') ~ '^[0-9]+$' THEN (i.metadata_json->>'stargazers_count')::bigint ELSE 0 END, " +
  "CASE WHEN COALESCE(i.metadata_json->>'points', '') ~ '^[0-9]+$' THEN (i.metadata_json->>'points')::bigint * 20 ELSE 0 END, " +
  "CASE WHEN COALESCE(i.metadata_json->>'hn_points', '') ~ '^[0-9]+$' THEN (i.metadata_json->>'hn_points')::bigint * 20 ELSE 0 END, " +
  "CASE WHEN COALESCE(i.metadata_json->>'upvotes', '') ~ '^[0-9]+$' THEN (i.metadata_json->>'upvotes')::bigint * 20 ELSE 0 END" +
  ")";

export function buildItemOrderByClause(sort?: string | null): string {
  const mode = normalizeItemSort(sort);
  if (mode === 'latest') {
    return 'ORDER BY COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, COALESCE(a.score, 0) DESC, i.id DESC';
  }
  return `ORDER BY COALESCE(a.score, 0) DESC, ${TRACTION_RANK_SQL} DESC, COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, i.id DESC`;
}

function normalizeSecurityReport(raw: unknown): SecurityReport {
  const obj = asJson<Record<string, unknown>>(raw, {});
  const riskLevel =
    typeof obj.risk_level === 'string'
      ? obj.risk_level
      : typeof obj.riskLevel === 'string'
        ? obj.riskLevel
        : 'low';
  const hasSkillMd = Boolean(obj.has_skill_md ?? obj.hasSkillMd ?? false);
  const findings = Array.isArray(obj.findings) ? (obj.findings as SecurityFinding[]) : [];
  return {
    risk_level: riskLevel,
    has_skill_md: hasSkillMd,
    findings,
  };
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
    .map((entry) => (typeof entry === 'string' ? entry.trim() : String(entry ?? '').trim()))
    .filter((entry) => entry.length > 0);
}

function mapAnalysis(row: Record<string, unknown>): Analysis | null {
  if (row.analysis_id === null || row.analysis_id === undefined) {
    return null;
  }
  return {
    oneLiner: String(row.one_liner ?? ''),
    titleZh: normalizeNullableText(row.title_zh),
    titleEn: normalizeNullableText(row.title_en),
    summaryZh: normalizeNullableText(row.summary_zh),
    summaryEn: normalizeNullableText(row.summary_en),
    highlightsZh: asStringList(row.highlights_zh_json),
    highlightsEn: asStringList(row.highlights_en_json),
    verdict: String(row.verdict ?? 'skim'),
    score: Number(row.score ?? 50),
    highlights: asStringList(row.highlights_json),
    fitScenarios: String(row.fit_scenarios ?? ''),
    tags: asStringList(row.tags_json),
    securityReport: normalizeSecurityReport(row.security_report_json),
    modelName: String(row.model_name ?? ''),
    analyzedAt: toIso(row.analyzed_at),
  };
}

function mapNote(row: Record<string, unknown>, authenticated: boolean): Note {
  if (!authenticated || row.note_id === null || row.note_id === undefined) {
    return {
      isBookmarked: false,
      isRead: false,
      noteMarkdown: null,
      updatedAt: null,
    };
  }
  return {
    isBookmarked: Boolean(row.note_is_bookmarked),
    isRead: Boolean(row.note_is_read),
    noteMarkdown:
      row.note_markdown !== null && row.note_markdown !== undefined
        ? String(row.note_markdown)
        : '',
    updatedAt: toIsoOrNull(row.note_updated_at),
  };
}

export function mapItemCard(row: Record<string, unknown>, authenticated: boolean): ItemCard {
  const rawMetadata = asJson<Record<string, unknown>>(row.metadata_json, {});
  const metadata = pickCardMetadata(rawMetadata);
  const metaPack =
    typeof metadata.pack_code === 'string' && metadata.pack_code.trim()
      ? metadata.pack_code.trim()
      : 'ai_agent';
  const sourcePack =
    typeof row.source_pack_code === 'string' && row.source_pack_code.trim()
      ? row.source_pack_code.trim()
      : null;

  const analysis = mapAnalysis(row);
  const canonicalUrl = String(row.canonical_url);
  const title = String(row.title);
  const rawSummary =
    row.raw_summary !== null && row.raw_summary !== undefined ? String(row.raw_summary) : '';
  const eventKey = extractEventKey(canonicalUrl, rawMetadata, title, rawSummary);

  return {
    id: Number(row.id),
    sourceId:
      row.source_id !== null && row.source_id !== undefined ? Number(row.source_id) : null,
    sourceName:
      row.source_name !== null && row.source_name !== undefined
        ? String(row.source_name)
        : 'Manual Ingest',
    packCode: sourcePack ?? metaPack,
    canonicalUrl,
    contentType: String(row.content_type ?? 'article'),
    provenance: String(row.provenance ?? 'community'),
    title,
    titleZh: analysis?.titleZh ?? null,
    titleEn: analysis?.titleEn ?? null,
    summaryZh: analysis?.summaryZh ?? null,
    summaryEn: analysis?.summaryEn ?? null,
    highlightsZh: analysis?.highlightsZh ?? [],
    highlightsEn: analysis?.highlightsEn ?? [],
    author: row.author !== null && row.author !== undefined ? String(row.author) : '',
    rawSummary,
    metadata,
    status: String(row.status ?? 'pending'),
    publishedAt: toIso(row.published_at ?? row.fetched_at),
    fetchedAt: toIso(row.fetched_at),
    analysis,
    note: mapNote(row, authenticated),
    eventKey,
    resonanceCount: 1,
    resonanceBoost: 0,
    relatedSignals: [],
  };
}

export interface ResonanceSiblingLookupOptions {
  lookbackDays?: number;
  maxKeys?: number;
  nowMs?: number;
}

function mapSiblingCard(row: Record<string, unknown>): ItemCard {
  const normalizedRow =
    row.analysis_id === undefined && row.score !== undefined && row.score !== null
      ? { ...row, analysis_id: Number(row.id) }
      : row;
  return mapItemCard(normalizedRow, false);
}

/**
 * Executes at most ONE lean batch SQL query over the past 14 days (bounded to 600 rows)
 * selecting only lightweight columns needed to compute eventKey and RelatedSignal metadata
 * (never raw_content or skill_md_content).
 */
export async function queryRecentResonanceSiblings(
  sql: SqlClient,
  candidateCards: ItemCard[],
  options: ResonanceSiblingLookupOptions = {}
): Promise<ItemCard[]> {
  if (!candidateCards || candidateCards.length === 0) {
    return [];
  }
  const maxKeys = options.maxKeys ?? 60;
  const likePatterns = collectSiblingLikePatterns(candidateCards, maxKeys);
  if (likePatterns.length === 0) {
    return [];
  }

  const lookbackDays = Math.max(
    DEFAULT_PROXIMITY_DAYS,
    Math.min(Math.trunc(options.lookbackDays ?? DEFAULT_PROXIMITY_DAYS), 30)
  );
  const nowMs =
    typeof options.nowMs === 'number' && Number.isFinite(options.nowMs)
      ? options.nowMs
      : Date.now();
  const lookbackStart = new Date(nowMs - lookbackDays * MS_PER_DAY).toISOString();

  const siblingSql = `
    SELECT
      i.id,
      i.source_id,
      s.name AS source_name,
      i.provenance,
      i.title,
      i.canonical_url,
      i.published_at,
      i.fetched_at,
      (COALESCE(i.metadata_json, '{}'::jsonb) - 'skill_md_content') AS metadata_json,
      a.id AS analysis_id,
      a.title_zh,
      a.title_en,
      a.score,
      a.verdict
    FROM items i
    LEFT JOIN sources s ON s.id = i.source_id
    LEFT JOIN item_analyses a ON a.item_id = i.id
    WHERE COALESCE(i.published_at, i.fetched_at) >= $1::timestamptz
      AND (
        i.canonical_url ILIKE ANY($2::text[])
        OR COALESCE(i.metadata_json->>'repo_full_name', '') ILIKE ANY($2::text[])
        OR COALESCE(i.metadata_json->>'external_url', '') ILIKE ANY($2::text[])
        OR COALESCE(i.metadata_json->>'story_url', '') ILIKE ANY($2::text[])
        OR COALESCE(i.metadata_json->>'arxiv_url', '') ILIKE ANY($2::text[])
        OR COALESCE(i.metadata_json->>'arxivUrl', '') ILIKE ANY($2::text[])
        OR COALESCE(i.metadata_json->>'arxiv_id', '') ILIKE ANY($2::text[])
        OR COALESCE(i.metadata_json->>'arxivId', '') ILIKE ANY($2::text[])
      )
    ORDER BY COALESCE(a.score, 0) DESC, COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, i.id DESC
    LIMIT ${MAX_SIBLING_LOOKBACK_LIMIT}
  `;

  try {
    const rawRows = await sql.query(siblingSql, [lookbackStart, likePatterns]);
    const rows = Array.isArray(rawRows) ? (rawRows as Record<string, unknown>[]) : [];
    return rows.map((row) => mapSiblingCard(row));
  } catch (err) {
    console.warn('[fathom-worker] 14-day resonance sibling lookback failed (best-effort):', err);
    return [];
  }
}

export async function queryItemCards(
  sql: SqlClient,
  filter: ItemListFilter,
  userId: number | null
): Promise<ItemCard[]> {
  if (userId === null && filter.bookmarkedOnly) {
    return [];
  }

  const params: unknown[] = [];
  const nextParam = (val: unknown): string => {
    params.push(val);
    return `$${params.length}`;
  };

  let noteJoin = '';
  let noteSelect = `
    NULL::bigint AS note_id,
    FALSE AS note_is_bookmarked,
    FALSE AS note_is_read,
    NULL::text AS note_markdown,
    NULL::timestamptz AS note_updated_at
  `;

  if (userId !== null) {
    const userParam = nextParam(userId);
    noteJoin = `LEFT JOIN user_notes n ON n.item_id = i.id AND n.user_id = ${userParam}`;
    noteSelect = `
      n.id AS note_id,
      COALESCE(n.is_bookmarked, FALSE) AS note_is_bookmarked,
      COALESCE(n.is_read, FALSE) AS note_is_read,
      n.note_markdown AS note_markdown,
      n.updated_at AS note_updated_at
    `;
  }

  const conditions: string[] = [];

  const pack = filter.pack?.trim();
  if (pack && pack.toLowerCase() !== 'all') {
    const p = nextParam(pack.toLowerCase());
    conditions.push(
      `LOWER(COALESCE(NULLIF(s.pack_code, ''), NULLIF(i.metadata_json->>'pack_code', ''), 'ai_agent')) = ${p}`
    );
  }

  if (typeof filter.sourceId === 'number' && Number.isFinite(filter.sourceId)) {
    const p = nextParam(filter.sourceId);
    conditions.push(`i.source_id = ${p}`);
  }

  const contentType = filter.contentType?.trim();
  if (contentType && contentType.toLowerCase() !== 'all') {
    const p = nextParam(contentType.toLowerCase());
    conditions.push(`LOWER(i.content_type) = ${p}`);
  }

  const verdict = filter.verdict?.trim();
  if (verdict && verdict.toLowerCase() !== 'all') {
    const p = nextParam(verdict.toLowerCase());
    conditions.push(`a.id IS NOT NULL AND LOWER(a.verdict) = ${p}`);
  }

  if (filter.excludeSkip) {
    conditions.push(`(a.id IS NULL OR a.verdict IS NULL OR LOWER(a.verdict) <> 'skip')`);
  }

  if (typeof filter.days === 'number' && Number.isSafeInteger(filter.days) && filter.days > 0) {
    const safeDays = Math.min(filter.days, 36500);
    const p = nextParam(safeDays);
    conditions.push(
      `COALESCE(i.published_at, i.fetched_at) >= NOW() - (${p}::int * INTERVAL '1 day')`
    );
  }

  const riskLevel = filter.riskLevel?.trim();
  if (riskLevel && riskLevel.toLowerCase() !== 'all') {
    const p = nextParam(riskLevel.toLowerCase());
    conditions.push(
      `LOWER(COALESCE(a.security_report_json->>'risk_level', a.security_report_json->>'riskLevel', 'low')) = ${p}`
    );
  }

  const tag = filter.tag?.trim();
  if (tag && tag.toLowerCase() !== 'all') {
    const p = nextParam(tag);
    conditions.push(
      `EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(a.tags_json, '[]'::jsonb)) AS t WHERE LOWER(t) = LOWER(${p}))`
    );
  }

  if (filter.bookmarkedOnly && userId !== null) {
    conditions.push(`n.is_bookmarked = TRUE`);
  }

  if (filter.unreadOnly && userId !== null) {
    conditions.push(`(n.id IS NULL OR n.is_read = FALSE)`);
  }

  const q = filter.q?.trim().toLowerCase();
  const isSearchQuery = Boolean(q);
  if (q) {
    const p = nextParam(q);
    // Intentionally excludes huge TOASTed i.raw_content and skill_md_content blobs
    // to keep search sub-second and high-precision across metadata & bilingual analyses.
    const searchClauses = [
      `POSITION(${p} IN LOWER(COALESCE(i.title, ''))) > 0`,
      `POSITION(${p} IN LOWER(COALESCE(i.raw_summary, ''))) > 0`,
      `POSITION(${p} IN LOWER(COALESCE(i.author, ''))) > 0`,
      `POSITION(${p} IN LOWER(COALESCE(i.canonical_url, ''))) > 0`,
      `POSITION(${p} IN LOWER(COALESCE(a.one_liner, ''))) > 0`,
      `POSITION(${p} IN LOWER(COALESCE(a.title_zh, ''))) > 0`,
      `POSITION(${p} IN LOWER(COALESCE(a.title_en, ''))) > 0`,
      `POSITION(${p} IN LOWER(COALESCE(a.summary_zh, ''))) > 0`,
      `POSITION(${p} IN LOWER(COALESCE(a.summary_en, ''))) > 0`,
      `POSITION(${p} IN LOWER(COALESCE(a.fit_scenarios, ''))) > 0`,
      `POSITION(${p} IN LOWER(COALESCE(a.tags_json::text, ''))) > 0`,
    ];
    if (userId !== null) {
      searchClauses.push(`POSITION(${p} IN LOWER(COALESCE(n.note_markdown, ''))) > 0`);
    }
    conditions.push(`(${searchClauses.join(' OR ')})`);
  }

  const maxCap = filter.allowExtendedLimit ? MAX_EXTENDED_LIMIT : MAX_FEED_LIMIT;
  const max = normalizeFeedLimit(filter.limit, maxCap);
  const safeOffset = normalizeFeedOffset(filter.offset);
  const hasSourceFilter = typeof filter.sourceId === 'number' && Number.isFinite(filter.sourceId);
  const shouldCluster = filter.cluster !== false && !hasSourceFilter;

  const queryLimit = shouldCluster
    ? isSearchQuery
      ? Math.min(180, Math.max(30, (safeOffset + max) * 3))
      : Math.min(300, Math.max(120, (safeOffset + max) * 3))
    : max;
  const queryOffset = shouldCluster ? 0 : safeOffset;

  const limitParam = nextParam(queryLimit);
  const offsetParam = nextParam(queryOffset);

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const orderBySql = buildItemOrderByClause(filter.sort);
  const queryText = `
    SELECT
      i.id,
      i.source_id,
      i.canonical_url,
      i.content_type,
      i.provenance,
      i.title,
      i.author,
      i.raw_summary,
      (COALESCE(i.metadata_json, '{}'::jsonb) - 'skill_md_content') AS metadata_json,
      i.status,
      i.published_at,
      i.fetched_at,
      s.name AS source_name,
      s.pack_code AS source_pack_code,
      a.id AS analysis_id,
      a.one_liner,
      a.title_zh,
      a.title_en,
      a.summary_zh,
      a.summary_en,
      a.highlights_zh_json,
      a.highlights_en_json,
      a.verdict,
      a.score,
      a.highlights_json,
      a.fit_scenarios,
      a.tags_json,
      a.security_report_json,
      a.model_name,
      a.analyzed_at,
      ${noteSelect}
    FROM items i
    LEFT JOIN sources s ON s.id = i.source_id
    LEFT JOIN item_analyses a ON a.item_id = i.id
    ${noteJoin}
    ${whereSql}
    ${orderBySql}
    LIMIT ${limitParam}
    OFFSET ${offsetParam}
  `;

  const rows = (await sql.query(queryText, params)) as Record<string, unknown>[];
  const authenticated = userId !== null;
  const cards = rows.map((row) => mapItemCard(row, authenticated));

  if (!shouldCluster) {
    return cards;
  }

  const lookbackDays =
    typeof filter.days === 'number' && Number.isSafeInteger(filter.days) && filter.days > DEFAULT_PROXIMITY_DAYS
      ? Math.min(filter.days, 30)
      : DEFAULT_PROXIMITY_DAYS;
  const maxKeys = isSearchQuery
    ? Math.min(30, Math.max(12, safeOffset + max + 8))
    : Math.min(80, Math.max(60, safeOffset + max + 20));
  const siblingSeedCards = isSearchQuery
    ? cards.slice(0, Math.min(cards.length, Math.max(safeOffset + max + 12, 20)))
    : cards;
  const siblingCards =
    siblingSeedCards.length > 0
      ? await queryRecentResonanceSiblings(sql, siblingSeedCards, { lookbackDays, maxKeys })
      : [];

  const clustered = clusterItemsWithSiblings(cards, siblingCards, DEFAULT_PROXIMITY_DAYS);
  const sorted = sortItemCards(clustered, normalizeItemSort(filter.sort));
  return sorted.slice(safeOffset, safeOffset + max);
}

export async function getItemDetailById(
  sql: SqlClient,
  itemId: number,
  userId: number | null
): Promise<ItemDetail | null> {
  const rows = userId !== null
    ? await sql`
        SELECT
          i.id,
          i.source_id,
          i.canonical_url,
          i.content_type,
          i.provenance,
          i.title,
          i.author,
          i.raw_summary,
          LEFT(COALESCE(i.raw_content, ''), 24001) AS raw_content,
          CASE
            WHEN jsonb_typeof(i.metadata_json->'skill_md_content') = 'string'
              AND length(i.metadata_json->>'skill_md_content') > 16000
            THEN jsonb_set(
              i.metadata_json,
              '{skill_md_content}',
              to_jsonb(LEFT(i.metadata_json->>'skill_md_content', 16001))
            )
            ELSE i.metadata_json
          END AS metadata_json,
          i.status,
          i.published_at,
          i.fetched_at,
          s.name AS source_name,
          s.pack_code AS source_pack_code,
          a.id AS analysis_id,
          a.one_liner,
          a.title_zh,
          a.title_en,
          a.summary_zh,
          a.summary_en,
          a.highlights_zh_json,
          a.highlights_en_json,
          a.verdict,
          a.score,
          a.highlights_json,
          a.fit_scenarios,
          a.tags_json,
          a.security_report_json,
          a.model_name,
          a.analyzed_at,
          n.id AS note_id,
          COALESCE(n.is_bookmarked, FALSE) AS note_is_bookmarked,
          COALESCE(n.is_read, FALSE) AS note_is_read,
          n.note_markdown AS note_markdown,
          n.updated_at AS note_updated_at
        FROM items i
        LEFT JOIN sources s ON s.id = i.source_id
        LEFT JOIN item_analyses a ON a.item_id = i.id
        LEFT JOIN user_notes n ON n.item_id = i.id AND n.user_id = ${userId}
        WHERE i.id = ${itemId}
        LIMIT 1
      `
    : await sql`
        SELECT
          i.id,
          i.source_id,
          i.canonical_url,
          i.content_type,
          i.provenance,
          i.title,
          i.author,
          i.raw_summary,
          LEFT(COALESCE(i.raw_content, ''), 24001) AS raw_content,
          CASE
            WHEN jsonb_typeof(i.metadata_json->'skill_md_content') = 'string'
              AND length(i.metadata_json->>'skill_md_content') > 16000
            THEN jsonb_set(
              i.metadata_json,
              '{skill_md_content}',
              to_jsonb(LEFT(i.metadata_json->>'skill_md_content', 16001))
            )
            ELSE i.metadata_json
          END AS metadata_json,
          i.status,
          i.published_at,
          i.fetched_at,
          s.name AS source_name,
          s.pack_code AS source_pack_code,
          a.id AS analysis_id,
          a.one_liner,
          a.title_zh,
          a.title_en,
          a.summary_zh,
          a.summary_en,
          a.highlights_zh_json,
          a.highlights_en_json,
          a.verdict,
          a.score,
          a.highlights_json,
          a.fit_scenarios,
          a.tags_json,
          a.security_report_json,
          a.model_name,
          a.analyzed_at,
          NULL::bigint AS note_id,
          FALSE AS note_is_bookmarked,
          FALSE AS note_is_read,
          NULL::text AS note_markdown,
          NULL::timestamptz AS note_updated_at
        FROM items i
        LEFT JOIN sources s ON s.id = i.source_id
        LEFT JOIN item_analyses a ON a.item_id = i.id
        WHERE i.id = ${itemId}
        LIMIT 1
      `;

  if (rows.length === 0) {
    return null;
  }

  const row = rows[0] as Record<string, unknown>;
  const rawMetadata = asJson<Record<string, unknown>>(row.metadata_json, {});
  const card = mapItemCard(row, userId !== null);
  const detailMetadata = { ...card.metadata };
  if (typeof rawMetadata.skill_md_content === 'string' && rawMetadata.skill_md_content.length > 0) {
    detailMetadata.skill_md_content = boundDetailText(
      rawMetadata.skill_md_content,
      MAX_DETAIL_SKILL_MD_CHARS
    );
  }
  const rawContentFull =
    row.raw_content !== null && row.raw_content !== undefined ? String(row.raw_content) : '';
  const baseDetail: ItemDetail = {
    ...card,
    metadata: detailMetadata,
    rawContent: boundDetailText(rawContentFull, MAX_DETAIL_RAW_CONTENT_CHARS),
  };

  if (!baseDetail.eventKey) {
    return baseDetail;
  }

  const searchToken = extractSearchToken(baseDetail.eventKey);
  const likePattern = toSqlLikePattern(searchToken);
  if (!likePattern) {
    return baseDetail;
  }

  const anchorMs = Date.parse(baseDetail.publishedAt || baseDetail.fetchedAt);
  const siblingParams: unknown[] = [itemId, likePattern];
  let timeClause = '';
  if (!Number.isNaN(anchorMs)) {
    const proximityMs = DEFAULT_PROXIMITY_DAYS * 24 * 60 * 60 * 1000;
    const windowStart = new Date(anchorMs - proximityMs).toISOString();
    const windowEnd = new Date(anchorMs + proximityMs).toISOString();
    siblingParams.push(windowStart, windowEnd);
    timeClause = `AND COALESCE(i.published_at, i.fetched_at) BETWEEN $3::timestamptz AND $4::timestamptz`;
  }

  const siblingQuery = `
    SELECT
      i.id,
      i.source_id,
      i.canonical_url,
      i.content_type,
      i.provenance,
      i.title,
      i.author,
      i.raw_summary,
      (COALESCE(i.metadata_json, '{}'::jsonb) - 'skill_md_content') AS metadata_json,
      i.status,
      i.published_at,
      i.fetched_at,
      s.name AS source_name,
      s.pack_code AS source_pack_code,
      a.id AS analysis_id,
      a.one_liner,
      a.title_zh,
      a.title_en,
      a.summary_zh,
      a.summary_en,
      a.highlights_zh_json,
      a.highlights_en_json,
      a.verdict,
      a.score,
      a.highlights_json,
      a.fit_scenarios,
      a.tags_json,
      a.security_report_json,
      a.model_name,
      a.analyzed_at,
      NULL::bigint AS note_id,
      FALSE AS note_is_bookmarked,
      FALSE AS note_is_read,
      NULL::text AS note_markdown,
      NULL::timestamptz AS note_updated_at
    FROM items i
    LEFT JOIN sources s ON s.id = i.source_id
    LEFT JOIN item_analyses a ON a.item_id = i.id
    WHERE i.id <> $1
      AND (i.canonical_url ILIKE $2 ESCAPE '\\' OR COALESCE(i.metadata_json::text, '') ILIKE $2 ESCAPE '\\')
      ${timeClause}
    ORDER BY COALESCE(a.score, 0) DESC, COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, i.id DESC
    LIMIT 50
  `;

  const rawSiblings = await sql.query(siblingQuery, siblingParams);
  const siblingRows = Array.isArray(rawSiblings) ? (rawSiblings as Record<string, unknown>[]) : [];
  if (siblingRows.length === 0) {
    return baseDetail;
  }

  const siblingCards = siblingRows.map((sibRow) => mapItemCard(sibRow, false));
  return enrichItemDetail(baseDetail, siblingCards, DEFAULT_PROXIMITY_DAYS);
}

function parseBoolParam(val: string | undefined): boolean {
  return val?.trim().toLowerCase() === 'true';
}

export function parsePositiveInt(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw.trim())) {
    return null;
  }
  const parsed = Number(raw.trim());
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export const itemRoutes = new Hono<AppEnv>();

itemRoutes.get('/', async (c) => {
  const user = c.get('user') ?? null;
  const sql = getSql(c.env);

  const sourceIdRaw = c.req.query('sourceId');
  const sourceId = sourceIdRaw ? parsePositiveInt(sourceIdRaw) : null;
  const daysRaw = c.req.query('days');
  const days = daysRaw ? parsePositiveInt(daysRaw) : null;
  const limit = normalizeFeedLimit(c.req.query('limit'));
  const offset = normalizeFeedOffset(c.req.query('offset'));

  const bookmarkedOnly =
    parseBoolParam(c.req.query('bookmarked')) || parseBoolParam(c.req.query('bookmarkedOnly'));
  const unreadOnly =
    parseBoolParam(c.req.query('unread')) || parseBoolParam(c.req.query('unreadOnly'));
  const excludeSkip = parseBoolParam(c.req.query('excludeSkip'));
  const clusterRaw = c.req.query('cluster');
  const cluster = clusterRaw === undefined ? true : clusterRaw.trim().toLowerCase() !== 'false';

  const cards = await queryItemCards(
    sql,
    {
      pack: c.req.query('pack'),
      sourceId,
      contentType: c.req.query('contentType'),
      verdict: c.req.query('verdict'),
      riskLevel: c.req.query('riskLevel'),
      tag: c.req.query('tag'),
      q: c.req.query('q'),
      bookmarkedOnly,
      unreadOnly,
      days,
      excludeSkip,
      sort: c.req.query('sort'),
      limit,
      offset,
      cluster,
    },
    user?.id ?? null
  );

  return c.json(cards);
});

itemRoutes.post('/mark-read', requireAuth, async (c) => {
  const user = c.get('user')!;
  let body: MarkReadRequest = {};
  try {
    const text = await c.req.text();
    if (text.trim()) {
      body = JSON.parse(text) as MarkReadRequest;
    }
  } catch {
    return c.json({ error: 'BAD_REQUEST', message: 'Invalid JSON request body.' }, 400);
  }

  const targetRead = body.read === undefined || body.read === null ? true : Boolean(body.read);
  const packFilter =
    typeof body.packCode === 'string' &&
    body.packCode.trim() &&
    body.packCode.trim().toLowerCase() !== 'all'
      ? body.packCode.trim().toLowerCase()
      : null;
  const sourceFilter =
    typeof body.sourceId === 'number' && Number.isFinite(body.sourceId) ? body.sourceId : null;
  const itemIdsFilter =
    Array.isArray(body.itemIds) && body.itemIds.length > 0
      ? body.itemIds.map((id) => Number(id)).filter((id) => Number.isSafeInteger(id) && id > 0)
      : null;

  if (Array.isArray(body.itemIds) && body.itemIds.length > 0 && (!itemIdsFilter || itemIdsFilter.length === 0)) {
    const emptyRes: MarkReadResponse = { updatedCount: 0 };
    return c.json(emptyRes);
  }

  const sql = getSql(c.env);
  const params: unknown[] = [user.id];
  const nextParam = (val: unknown): string => {
    params.push(val);
    return `$${params.length}`;
  };

  const conditions: string[] = [];
  if (itemIdsFilter && itemIdsFilter.length > 0) {
    const p = nextParam(itemIdsFilter);
    conditions.push(`i.id = ANY(${p}::bigint[])`);
  }
  if (sourceFilter !== null) {
    const p = nextParam(sourceFilter);
    conditions.push(`i.source_id = ${p}`);
  }
  if (packFilter !== null) {
    const p = nextParam(packFilter);
    conditions.push(
      `LOWER(COALESCE(NULLIF(s.pack_code, ''), NULLIF(i.metadata_json->>'pack_code', ''), 'ai_agent')) = ${p}`
    );
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const queryText = targetRead
    ? `
      WITH target_items AS (
        SELECT i.id
        FROM items i
        LEFT JOIN sources s ON s.id = i.source_id
        ${whereSql}
      ),
      upserted AS (
        INSERT INTO user_notes (user_id, item_id, is_bookmarked, is_read, note_markdown, updated_at)
        SELECT $1, ti.id, FALSE, TRUE, '', NOW()
        FROM target_items ti
        LEFT JOIN user_notes existing ON existing.user_id = $1 AND existing.item_id = ti.id
        WHERE existing.id IS NULL OR existing.is_read IS DISTINCT FROM TRUE
        ON CONFLICT (user_id, item_id) DO UPDATE SET
          is_read = TRUE,
          updated_at = NOW()
        WHERE user_notes.is_read IS DISTINCT FROM TRUE
        RETURNING id
      )
      SELECT COUNT(*)::int AS updated_count FROM upserted
    `
    : `
      WITH target_items AS (
        SELECT i.id
        FROM items i
        LEFT JOIN sources s ON s.id = i.source_id
        ${whereSql}
      ),
      updated AS (
        UPDATE user_notes un
        SET is_read = FALSE, updated_at = NOW()
        FROM target_items ti
        WHERE un.user_id = $1
          AND un.item_id = ti.id
          AND un.is_read IS DISTINCT FROM FALSE
        RETURNING un.id
      )
      SELECT COUNT(*)::int AS updated_count FROM updated
    `;

  const rows = (await sql.query(queryText, params)) as Record<string, unknown>[];
  const updatedCount = rows.length > 0 ? Number(rows[0].updated_count ?? 0) : 0;
  const response: MarkReadResponse = { updatedCount };
  return c.json(response);
});

itemRoutes.get('/:id', async (c) => {
  const itemId = parsePositiveInt(c.req.param('id'));
  if (!itemId) {
    return c.json({ error: 'BAD_REQUEST', message: 'Invalid item id.' }, 400);
  }

  const user = c.get('user') ?? null;
  const sql = getSql(c.env);
  const detail = await getItemDetailById(sql, itemId, user?.id ?? null);
  if (!detail) {
    return c.json({ error: 'NOT_FOUND', message: `Item not found: ${itemId}` }, 404);
  }
  return c.json(detail);
});

const handleUpsertNote = async (c: Parameters<typeof requireAuth>[0]) => {
  const itemId = parsePositiveInt(c.req.param('id'));
  if (!itemId) {
    return c.json({ error: 'BAD_REQUEST', message: 'Invalid item id.' }, 400);
  }

  let body: UpdateNoteRequest = {};
  try {
    body = (await c.req.json()) as UpdateNoteRequest;
  } catch {
    return c.json({ error: 'BAD_REQUEST', message: 'Invalid JSON request body.' }, 400);
  }

  const user = c.get('user')!;
  const sql = getSql(c.env);

  const exists = await sql`SELECT id FROM items WHERE id = ${itemId} LIMIT 1`;
  if (exists.length === 0) {
    return c.json({ error: 'NOT_FOUND', message: `Item not found: ${itemId}` }, 404);
  }

  const isBookmarked =
    typeof body.isBookmarked === 'boolean' ? body.isBookmarked : null;
  const isRead = typeof body.isRead === 'boolean' ? body.isRead : null;
  const noteMarkdown = typeof body.noteMarkdown === 'string' ? body.noteMarkdown : null;

  const rows = await sql`
    INSERT INTO user_notes (user_id, item_id, is_bookmarked, is_read, note_markdown, updated_at)
    VALUES (
      ${user.id},
      ${itemId},
      COALESCE(${isBookmarked}, FALSE),
      COALESCE(${isRead}, FALSE),
      COALESCE(${noteMarkdown}, ''),
      NOW()
    )
    ON CONFLICT (user_id, item_id) DO UPDATE SET
      is_bookmarked = COALESCE(${isBookmarked}, user_notes.is_bookmarked),
      is_read = COALESCE(${isRead}, user_notes.is_read),
      note_markdown = COALESCE(${noteMarkdown}, user_notes.note_markdown),
      updated_at = NOW()
    RETURNING is_bookmarked, is_read, note_markdown, updated_at
  `;

  const saved = rows[0] as Record<string, unknown>;
  const note: Note = {
    isBookmarked: Boolean(saved.is_bookmarked),
    isRead: Boolean(saved.is_read),
    noteMarkdown: saved.note_markdown !== null && saved.note_markdown !== undefined ? String(saved.note_markdown) : '',
    updatedAt: toIsoOrNull(saved.updated_at),
  };

  return c.json(note);
};

itemRoutes.put('/:id/note', requireAuth, handleUpsertNote);
itemRoutes.post('/:id/note', requireAuth, handleUpsertNote);
