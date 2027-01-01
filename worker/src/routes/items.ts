import { Hono, type Context } from 'hono';
import { requireAuth } from '../auth';
import {
  chunkArray,
  d1All,
  d1First,
  escapeLikePattern,
  fromBoolInt,
  fromJsonText,
  getD1,
  isD1DailyLimitError,
  nowIso,
  reduceDetailReads,
  sqlPlaceholders,
  toBoolInt,
  toIso,
  toIsoOrNull,
} from '../dbD1';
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

export const ITEM_PACK_CODE_SQL = `COALESCE(NULLIF(s.pack_code, ''), NULLIF(json_extract(i.metadata_json, '$.pack_code'), ''), 'ai_agent')`;

export const EXCLUDE_SKIP_SQL = `(a.id IS NULL OR a.verdict IS NULL OR LOWER(a.verdict) <> 'skip')`;

function jsonTractionExpr(key: string, multiplier = 1): string {
  const raw = `json_extract(i.metadata_json, '$.${key}')`;
  const asText = `CAST(${raw} AS TEXT)`;
  const scaled = multiplier === 1 ? `CAST(${raw} AS INTEGER)` : `CAST(${raw} AS INTEGER) * ${multiplier}`;
  return `CASE WHEN json_valid(i.metadata_json) THEN CASE WHEN ${asText} <> '' AND ${asText} NOT GLOB '*[^0-9]*' THEN ${scaled} ELSE 0 END ELSE 0 END`;
}

export const TRACTION_RANK_SQL = `MAX(${[
  jsonTractionExpr('stars'),
  jsonTractionExpr('stargazers_count'),
  jsonTractionExpr('points', 20),
  jsonTractionExpr('hn_points', 20),
  jsonTractionExpr('upvotes', 20),
].join(', ')})`;

export function buildItemOrderByClause(sort?: string | null): string {
  const mode = normalizeItemSort(sort);
  if (mode === 'latest') {
    return 'ORDER BY COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, COALESCE(a.score, 0) DESC, i.id DESC';
  }
  return `ORDER BY COALESCE(a.score, 0) DESC, ${TRACTION_RANK_SQL} DESC, COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, i.id DESC`;
}

function normalizeSecurityReport(raw: unknown): SecurityReport {
  const obj = fromJsonText<Record<string, unknown>>(raw, {});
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
  const parsed = fromJsonText<unknown>(raw, []);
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
    isBookmarked: fromBoolInt(row.note_is_bookmarked),
    isRead: fromBoolInt(row.note_is_read),
    noteMarkdown:
      row.note_markdown !== null && row.note_markdown !== undefined
        ? String(row.note_markdown)
        : '',
    updatedAt: toIsoOrNull(row.note_updated_at),
  };
}

export function mapItemCard(row: Record<string, unknown>, authenticated: boolean): ItemCard {
  const rawMetadata = fromJsonText<Record<string, unknown>>(row.metadata_json, {});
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
  db: D1Database,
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

  const metadataFields = [
    'repo_full_name',
    'external_url',
    'story_url',
    'arxiv_url',
    'arxivUrl',
    'arxiv_id',
    'arxivId',
  ];
  const siblingFields = [
    'i.canonical_url',
    ...metadataFields.map(
      (key) => `CAST(json_extract(i.metadata_json, '$.${key}') AS TEXT)`
    ),
  ];
  // 每个 pattern 会为 8 个检索字段各占 1 个绑定参数，按 80 参数上限分成 10 组。
  const patternsPerChunk = Math.max(1, Math.floor(80 / siblingFields.length));
  const mergedById = new Map<number, Record<string, unknown>>();

  try {
    for (const patternChunk of chunkArray(likePatterns, patternsPerChunk)) {
      const params: unknown[] = [lookbackStart];
      const clauses: string[] = [];
      for (const pattern of patternChunk) {
        const fieldClauses = siblingFields.map((field) => {
          params.push(pattern);
          return `LOWER(COALESCE(${field}, '')) LIKE LOWER(?) ESCAPE '\\'`;
        });
        clauses.push(`(${fieldClauses.join(' OR ')})`);
      }
      params.push(MAX_SIBLING_LOOKBACK_LIMIT);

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
          i.metadata_json,
          a.id AS analysis_id,
          a.title_zh,
          a.title_en,
          a.score,
          a.verdict
        FROM items i
        LEFT JOIN sources s ON s.id = i.source_id
        LEFT JOIN item_analyses a ON a.item_id = i.id
        WHERE COALESCE(i.published_at, i.fetched_at) >= ?
          AND (${clauses.join(' OR ')})
        ORDER BY COALESCE(a.score, 0) DESC, COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, i.id DESC
        LIMIT ?
      `;
      const rows = await d1All<Record<string, unknown>>(db, siblingSql, params);
      for (const row of rows) {
        const id = Number(row.id);
        if (!Number.isSafeInteger(id) || id <= 0 || mergedById.has(id)) continue;
        mergedById.set(id, row);
      }
    }

    const effectiveMs = (row: Record<string, unknown>): number => {
      const iso = toIsoOrNull(row.published_at ?? row.fetched_at);
      const ms = iso ? Date.parse(iso) : Number.NaN;
      return Number.isNaN(ms) ? 0 : ms;
    };
    return Array.from(mergedById.values())
      .sort(
        (a, b) =>
          Number(b.score ?? 0) - Number(a.score ?? 0) ||
          effectiveMs(b) - effectiveMs(a) ||
          Number(b.id) - Number(a.id)
      )
      .slice(0, MAX_SIBLING_LOOKBACK_LIMIT)
      .map((row) => mapSiblingCard(row));
  } catch (err) {
    console.warn('[fathom-worker] 14-day resonance sibling lookback failed (best-effort):', err);
    return [];
  }
}

export async function queryItemCards(
  db: D1Database,
  filter: ItemListFilter,
  userId: number | null
): Promise<ItemCard[]> {
  if (userId === null && filter.bookmarkedOnly) {
    return [];
  }

  const params: unknown[] = [];
  const nextParam = (val: unknown): string => {
    params.push(val);
    return '?';
  };

  let noteJoin = '';
  let noteSelect = `
    NULL AS note_id,
    0 AS note_is_bookmarked,
    0 AS note_is_read,
    NULL AS note_markdown,
    NULL AS note_updated_at
  `;

  if (userId !== null) {
    const userParam = nextParam(userId);
    noteJoin = `LEFT JOIN user_notes n ON n.item_id = i.id AND n.user_id = ${userParam}`;
    noteSelect = `
      n.id AS note_id,
      COALESCE(n.is_bookmarked, 0) AS note_is_bookmarked,
      COALESCE(n.is_read, 0) AS note_is_read,
      n.note_markdown AS note_markdown,
      n.updated_at AS note_updated_at
    `;
  }

  const conditions: string[] = [];

  const pack = filter.pack?.trim();
  if (pack && pack.toLowerCase() !== 'all') {
    const p = nextParam(pack.toLowerCase());
    conditions.push(`LOWER(${ITEM_PACK_CODE_SQL}) = ${p}`);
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
    conditions.push(EXCLUDE_SKIP_SQL);
  }

  if (typeof filter.days === 'number' && Number.isSafeInteger(filter.days) && filter.days > 0) {
    const safeDays = Math.min(filter.days, 36500);
    const cutoffIso = new Date(Date.now() - safeDays * MS_PER_DAY).toISOString();
    const p = nextParam(cutoffIso);
    conditions.push(`COALESCE(i.published_at, i.fetched_at) >= ${p}`);
  }

  const riskLevel = filter.riskLevel?.trim();
  if (riskLevel && riskLevel.toLowerCase() !== 'all') {
    const p = nextParam(riskLevel.toLowerCase());
    conditions.push(
      `LOWER(COALESCE(json_extract(a.security_report_json, '$.risk_level'), json_extract(a.security_report_json, '$.riskLevel'), 'low')) = ${p}`
    );
  }

  const tag = filter.tag?.trim();
  if (tag && tag.toLowerCase() !== 'all') {
    const p = nextParam(tag.toLowerCase());
    conditions.push(
      `EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(a.tags_json) THEN a.tags_json ELSE '[]' END) AS t WHERE LOWER(CAST(t.value AS TEXT)) = ${p})`
    );
  }

  if (filter.bookmarkedOnly && userId !== null) {
    conditions.push(`n.is_bookmarked = 1`);
  }

  if (filter.unreadOnly && userId !== null) {
    conditions.push(`(n.id IS NULL OR n.is_read = 0)`);
  }

  const q = filter.q?.trim().toLowerCase();
  const isSearchQuery = Boolean(q);
  if (q) {
    const likePattern = `%${escapeLikePattern(q)}%`;
    // Intentionally excludes huge i.raw_content and skill_md_content blobs
    // to keep search fast and high-precision across metadata & bilingual analyses.
    const searchColumns = [
      "COALESCE(i.title, '')",
      "COALESCE(i.raw_summary, '')",
      "COALESCE(i.author, '')",
      "COALESCE(i.canonical_url, '')",
      "COALESCE(a.one_liner, '')",
      "COALESCE(a.title_zh, '')",
      "COALESCE(a.title_en, '')",
      "COALESCE(a.summary_zh, '')",
      "COALESCE(a.summary_en, '')",
      "COALESCE(a.fit_scenarios, '')",
      "COALESCE(a.tags_json, '')",
    ];
    if (userId !== null) {
      searchColumns.push("COALESCE(n.note_markdown, '')");
    }
    const searchClauses = searchColumns.map((column) => {
      const p = nextParam(likePattern);
      return `LOWER(${column}) LIKE LOWER(${p}) ESCAPE '\\'`;
    });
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
      i.metadata_json,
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

  const rows = await d1All<Record<string, unknown>>(db, queryText, params);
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
      ? await queryRecentResonanceSiblings(db, siblingSeedCards, { lookbackDays, maxKeys })
      : [];

  const clustered = clusterItemsWithSiblings(cards, siblingCards, DEFAULT_PROXIMITY_DAYS);
  const sorted = sortItemCards(clustered, normalizeItemSort(filter.sort));
  return sorted.slice(safeOffset, safeOffset + max);
}

const DETAIL_WINDOW_MS = 6 * 60_000;
const DETAIL_MISS_LIMIT = 60;
const MAX_DETAIL_CLIENTS = 1024;
const clients = new Map<string, { until: number; misses: number }>();

// 仅在正文命中、整页缓存未命中后计数。只信任边缘提供的地址，不按爬虫标识拦截。
export function allowDetailExtras(request: Request): boolean {
  if (reduceDetailReads()) return false;
  const ip = request.headers.get('CF-Connecting-IP');
  if (!ip) return true;
  const now = Date.now();
  const client = clients.get(ip);
  if (client && now < client.until) {
    client.misses++;
    return client.misses <= DETAIL_MISS_LIMIT;
  }
  clients.delete(ip);
  for (const [key, value] of clients) {
    if (value.until > now && clients.size < MAX_DETAIL_CLIENTS) break;
    clients.delete(key);
  }
  clients.set(ip, { until: now + DETAIL_WINDOW_MS, misses: 1 });
  return true;
}

export async function queryDetailSiblings(
  db: D1Database,
  item: { id: number; eventKey?: string | null; publishedAt?: string | null },
  limit: number
): Promise<Record<string, unknown>[]> {
  const pattern = toSqlLikePattern(extractSearchToken(item.eventKey));
  const anchor = Date.parse(item.publishedAt ?? '');
  if (!pattern || !Number.isFinite(anchor)) return [];
  const range = DEFAULT_PROXIMITY_DAYS * MS_PER_DAY;
  // 先由有效时间索引限定 ±14 天。LIKE 只筛候选，调用方仍核对完整事件标识。
  return d1All(db, `
    SELECT i.id, i.source_id, i.canonical_url, i.provenance, i.title, i.metadata_json,
           i.published_at, i.fetched_at, s.name AS source_name,
           a.id AS analysis_id, a.title_zh, a.verdict, a.score
    FROM items i
    LEFT JOIN sources s ON s.id = i.source_id
    LEFT JOIN item_analyses a ON a.item_id = i.id
    WHERE COALESCE(i.published_at, i.fetched_at) BETWEEN ? AND ?
      AND i.id <> ?
      AND (LOWER(i.canonical_url) LIKE LOWER(?) ESCAPE '\\'
           OR LOWER(i.metadata_json) LIKE LOWER(?) ESCAPE '\\')
      AND LOWER(TRIM(COALESCE(a.verdict, ''))) <> 'skip'
    ORDER BY COALESCE(a.score, 0) DESC, COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, i.id DESC
    LIMIT ?
  `, [
    new Date(anchor - range).toISOString(), new Date(anchor + range).toISOString(),
    item.id, pattern, pattern, limit,
  ]);
}

export async function getItemDetailById(
  db: D1Database,
  itemId: number,
  userId: number | null,
  context?: Context<AppEnv>
): Promise<ItemDetail | null> {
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
      SUBSTR(COALESCE(i.raw_content, ''), 1, 24001) AS raw_content,
      i.metadata_json,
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
      COALESCE(n.is_bookmarked, 0) AS note_is_bookmarked,
      COALESCE(n.is_read, 0) AS note_is_read,
      n.note_markdown AS note_markdown,
      n.updated_at AS note_updated_at
    FROM items i
    LEFT JOIN sources s ON s.id = i.source_id
    LEFT JOIN item_analyses a ON a.item_id = i.id
    LEFT JOIN user_notes n ON n.item_id = i.id AND n.user_id = ?
    WHERE i.id = ?
    LIMIT 1
  `;
  const rows = await d1All<Record<string, unknown>>(db, queryText, [userId ?? -1, itemId]);
  if (rows.length === 0) {
    return null;
  }

  const row = rows[0];
  const rawMetadata = fromJsonText<Record<string, unknown>>(row.metadata_json, {});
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

  if (!context || allowDetailExtras(context.req.raw)) {
    try {
      const rows = await queryDetailSiblings(db, baseDetail, 50);
      if (!rows.length) return baseDetail;
      return enrichItemDetail(baseDetail, rows.map(mapSiblingCard), DEFAULT_PROXIMITY_DAYS);
    } catch (error) {
      if (!isD1DailyLimitError(error)) {
        console.warn('[fathom-worker] 详情关联查询失败，保留正文', error);
      }
    }
  }
  context?.header('Cache-Control', 'no-store');
  context?.header('X-Fathom-Skip-Cache', '1');
  return baseDetail;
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
  const db = getD1(c.env);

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
    db,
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

  const db = getD1(c.env);
  const updatedAt = nowIso();

  const runForItemChunk = async (chunkIds: number[] | null): Promise<number> => {
    const whereParams: unknown[] = [];
    const conditions: string[] = [];
    if (chunkIds && chunkIds.length > 0) {
      conditions.push(`i.id IN (${sqlPlaceholders(chunkIds.length)})`);
      whereParams.push(...chunkIds);
    }
    if (sourceFilter !== null) {
      conditions.push('i.source_id = ?');
      whereParams.push(sourceFilter);
    }
    if (packFilter !== null) {
      conditions.push(`LOWER(${ITEM_PACK_CODE_SQL}) = ?`);
      whereParams.push(packFilter);
    }
    const whereSql = `WHERE 1 = 1${conditions.length > 0 ? ` AND ${conditions.join(' AND ')}` : ''}`;

    if (targetRead) {
      const rows = await d1All<{ id: number }>(
        db,
        `INSERT INTO user_notes (user_id, item_id, is_bookmarked, is_read, note_markdown, updated_at)
         SELECT ?, i.id, 0, 1, '', ?
         FROM items i
         LEFT JOIN sources s ON s.id = i.source_id
         ${whereSql}
         ON CONFLICT (user_id, item_id) DO UPDATE SET
           is_read = 1,
           updated_at = excluded.updated_at
         WHERE user_notes.is_read <> 1
         RETURNING id`,
        [user.id, updatedAt, ...whereParams]
      );
      return rows.length;
    }

    const rows = await d1All<{ id: number }>(
      db,
      `UPDATE user_notes
       SET is_read = 0, updated_at = ?
       WHERE user_id = ?
         AND item_id IN (
           SELECT i.id
           FROM items i
           LEFT JOIN sources s ON s.id = i.source_id
           ${whereSql}
         )
         AND is_read <> 0
       RETURNING id`,
      [updatedAt, user.id, ...whereParams]
    );
    return rows.length;
  };

  let updatedCount = 0;
  if (itemIdsFilter && itemIdsFilter.length > 0) {
    for (const chunk of chunkArray(itemIdsFilter, 80)) {
      updatedCount += await runForItemChunk(chunk);
    }
  } else {
    updatedCount = await runForItemChunk(null);
  }

  const response: MarkReadResponse = { updatedCount };
  return c.json(response);
});

itemRoutes.get('/:id', async (c) => {
  const itemId = parsePositiveInt(c.req.param('id'));
  if (!itemId) {
    return c.json({ error: 'BAD_REQUEST', message: 'Invalid item id.' }, 400);
  }

  const user = c.get('user') ?? null;
  const db = getD1(c.env);
  const detail = await getItemDetailById(db, itemId, user?.id ?? null, c);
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
  const db = getD1(c.env);

  const exists = await d1First<{ id: number }>(db, 'SELECT id FROM items WHERE id = ? LIMIT 1', [itemId]);
  if (!exists) {
    return c.json({ error: 'NOT_FOUND', message: `Item not found: ${itemId}` }, 404);
  }

  const isBookmarked =
    typeof body.isBookmarked === 'boolean' ? body.isBookmarked : null;
  const isRead = typeof body.isRead === 'boolean' ? body.isRead : null;
  const noteMarkdown = typeof body.noteMarkdown === 'string' ? body.noteMarkdown : null;
  const updatedAt = nowIso();

  const saved = await d1First<Record<string, unknown>>(
    db,
    `INSERT INTO user_notes (user_id, item_id, is_bookmarked, is_read, note_markdown, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id, item_id) DO UPDATE SET
       is_bookmarked = COALESCE(?, user_notes.is_bookmarked),
       is_read = COALESCE(?, user_notes.is_read),
       note_markdown = COALESCE(?, user_notes.note_markdown),
       updated_at = excluded.updated_at
     RETURNING is_bookmarked, is_read, note_markdown, updated_at`,
    [
      user.id,
      itemId,
      toBoolInt(isBookmarked ?? false),
      toBoolInt(isRead ?? false),
      noteMarkdown ?? '',
      updatedAt,
      isBookmarked === null ? null : toBoolInt(isBookmarked),
      isRead === null ? null : toBoolInt(isRead),
      noteMarkdown,
    ]
  );
  if (!saved) {
    return c.json({ error: 'INTERNAL_SERVER_ERROR', message: 'Failed to save note.' }, 500);
  }
  const note: Note = {
    isBookmarked: fromBoolInt(saved.is_bookmarked),
    isRead: fromBoolInt(saved.is_read),
    noteMarkdown: saved.note_markdown !== null && saved.note_markdown !== undefined ? String(saved.note_markdown) : '',
    updatedAt: toIsoOrNull(saved.updated_at),
  };

  return c.json(note);
};

itemRoutes.put('/:id/note', requireAuth, handleUpsertNote);
itemRoutes.post('/:id/note', requireAuth, handleUpsertNote);
