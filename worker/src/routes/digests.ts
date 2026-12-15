import { Hono } from 'hono';
import { generateDigest, listDigests } from '../analyzer/qaAndDigest';
import { requireAdmin } from '../auth';
import { canonicalizeUrl, extractRepoRef } from '../collectors/github';
import { getSql, type SqlClient } from '../db';
import type {
  AppEnv,
  ItemCard,
  WeeklyPackCount,
  WeeklyTopResponse,
} from '../types';
import { mapItemCard } from './items';

export const DEFAULT_WEEKLY_DAYS = 7;
export const MIN_WEEKLY_DAYS = 1;
export const MAX_WEEKLY_DAYS = 30;
export const DEFAULT_WEEKLY_LIMIT = 10;
export const MIN_WEEKLY_LIMIT = 1;
export const MAX_WEEKLY_LIMIT = 20;
export const MAX_WEEKLY_CANDIDATE_WINDOW = 80;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface WeeklyTopQueryOptions {
  days?: string | number | null;
  limit?: string | number | null;
  pack?: string | null;
  nowMs?: number;
}

export function normalizeWeeklyDays(raw: string | number | null | undefined): number {
  if (raw === undefined || raw === null) {
    return DEFAULT_WEEKLY_DAYS;
  }
  if (typeof raw === 'string' && !raw.trim()) {
    return DEFAULT_WEEKLY_DAYS;
  }
  const parsed = typeof raw === 'number' ? raw : Number(raw.trim());
  if (!Number.isFinite(parsed)) {
    return DEFAULT_WEEKLY_DAYS;
  }
  return Math.max(MIN_WEEKLY_DAYS, Math.min(Math.trunc(parsed), MAX_WEEKLY_DAYS));
}

export function normalizeWeeklyLimit(raw: string | number | null | undefined): number {
  if (raw === undefined || raw === null) {
    return DEFAULT_WEEKLY_LIMIT;
  }
  if (typeof raw === 'string' && !raw.trim()) {
    return DEFAULT_WEEKLY_LIMIT;
  }
  const parsed = typeof raw === 'number' ? raw : Number(raw.trim());
  if (!Number.isFinite(parsed)) {
    return DEFAULT_WEEKLY_LIMIT;
  }
  return Math.max(MIN_WEEKLY_LIMIT, Math.min(Math.trunc(parsed), MAX_WEEKLY_LIMIT));
}

export function normalizeWeeklyPack(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'all') {
    return null;
  }
  return trimmed;
}

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === '/') {
    end--;
  }
  return value.slice(0, end);
}

export function resolveWeeklyDedupKey(card: ItemCard): string {
  const rawRepo = card.metadata?.repo_full_name;
  if (typeof rawRepo === 'string' && rawRepo.trim()) {
    const cleanedRepo = stripTrailingSlashes(rawRepo.trim());
    const fromMeta = extractRepoRef(cleanedRepo);
    if (fromMeta) {
      return `repo:${fromMeta.fullName.toLowerCase()}`;
    }
  }

  const canonicalUrl = card.canonicalUrl?.trim() ?? '';
  if (canonicalUrl) {
    const fromUrl = extractRepoRef(canonicalUrl);
    if (fromUrl) {
      return `repo:${fromUrl.fullName.toLowerCase()}`;
    }
    const normalizedUrl = stripTrailingSlashes(canonicalizeUrl(canonicalUrl)).toLowerCase();
    return `url:${normalizedUrl}`;
  }

  return `id:${card.id}`;
}

export function deduplicateWeeklyItems(orderedCandidates: ItemCard[], limit: number): ItemCard[] {
  if (!orderedCandidates.length || limit <= 0) {
    return [];
  }
  const seenKeys = new Set<string>();
  const selected: ItemCard[] = [];
  for (const card of orderedCandidates) {
    const key = resolveWeeklyDedupKey(card);
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      selected.push(card);
      if (selected.length >= limit) {
        break;
      }
    }
  }
  return selected;
}

export async function queryWeeklyTop(
  sql: SqlClient,
  options: WeeklyTopQueryOptions = {},
  userId: number | null = null
): Promise<WeeklyTopResponse> {
  const days = normalizeWeeklyDays(options.days);
  const limit = normalizeWeeklyLimit(options.limit);
  const pack = normalizeWeeklyPack(options.pack);

  const nowMs = typeof options.nowMs === 'number' && Number.isFinite(options.nowMs)
    ? options.nowMs
    : Date.now();
  const weekEnd = new Date(nowMs).toISOString();
  const weekStart = new Date(nowMs - days * MS_PER_DAY).toISOString();

  const statsParams: unknown[] = [weekStart];
  const packExpr = `COALESCE(NULLIF(s.pack_code, ''), NULLIF(i.metadata_json->>'pack_code', ''), 'ai_agent')`;
  let statsPackClause = '';
  if (pack) {
    statsParams.push(pack.toLowerCase());
    statsPackClause = `AND LOWER(${packExpr}) = $${statsParams.length}`;
  }

  const summarySql = `
    SELECT
      COUNT(*)::int AS total_signals,
      COUNT(*) FILTER (WHERE a.id IS NOT NULL)::int AS analyzed_count,
      COUNT(*) FILTER (
        WHERE a.id IS NOT NULL
          AND (
            LOWER(COALESCE(a.verdict, '')) = 'must_read'
            OR (LOWER(COALESCE(a.verdict, '')) <> 'skip' AND COALESCE(a.score, 0) >= 80)
          )
      )::int AS must_read_count
    FROM items i
    LEFT JOIN sources s ON s.id = i.source_id
    LEFT JOIN item_analyses a ON a.item_id = i.id
    WHERE COALESCE(i.published_at, i.fetched_at) >= $1::timestamptz
      ${statsPackClause}
  `;

  const breakdownSql = `
    SELECT
      ${packExpr} AS pack_code,
      COUNT(*)::int AS count
    FROM items i
    LEFT JOIN sources s ON s.id = i.source_id
    LEFT JOIN item_analyses a ON a.item_id = i.id
    WHERE COALESCE(i.published_at, i.fetched_at) >= $1::timestamptz
      AND (a.id IS NULL OR a.verdict IS NULL OR LOWER(a.verdict) <> 'skip')
      ${statsPackClause}
    GROUP BY ${packExpr}
    ORDER BY count DESC, pack_code ASC
  `;

  const candidateParams: unknown[] = [weekStart];
  const nextCandidateParam = (val: unknown): string => {
    candidateParams.push(val);
    return `$${candidateParams.length}`;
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
    const userParam = nextCandidateParam(userId);
    noteJoin = `LEFT JOIN user_notes n ON n.item_id = i.id AND n.user_id = ${userParam}`;
    noteSelect = `
      n.id AS note_id,
      COALESCE(n.is_bookmarked, FALSE) AS note_is_bookmarked,
      COALESCE(n.is_read, FALSE) AS note_is_read,
      n.note_markdown AS note_markdown,
      n.updated_at AS note_updated_at
    `;
  }

  let candidatePackClause = '';
  if (pack) {
    const packParam = nextCandidateParam(pack.toLowerCase());
    candidatePackClause = `AND LOWER(${packExpr}) = ${packParam}`;
  }

  const candidateWindow = Math.min(Math.max(limit * 4, 20), MAX_WEEKLY_CANDIDATE_WINDOW);
  const candidateLimitParam = nextCandidateParam(candidateWindow);

  const candidatesSql = `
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
    WHERE COALESCE(i.published_at, i.fetched_at) >= $1::timestamptz
      AND (a.id IS NULL OR a.verdict IS NULL OR LOWER(a.verdict) <> 'skip')
      ${candidatePackClause}
    ORDER BY COALESCE(a.score, 0) DESC, COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, i.id DESC
    LIMIT ${candidateLimitParam}
  `;

  const [summaryRows, breakdownRows, candidateRows] = await Promise.all([
    sql.query(summarySql, statsParams) as Promise<Record<string, unknown>[]>,
    sql.query(breakdownSql, statsParams) as Promise<Record<string, unknown>[]>,
    sql.query(candidatesSql, candidateParams) as Promise<Record<string, unknown>[]>,
  ]);

  const summary = summaryRows[0] ?? {};
  const totalSignals = Number(summary.total_signals ?? 0);
  const analyzedCount = Number(summary.analyzed_count ?? 0);
  const mustReadCount = Number(summary.must_read_count ?? 0);

  const packBreakdown: WeeklyPackCount[] = breakdownRows
    .map((row) => ({
      packCode: String(row.pack_code ?? 'ai_agent'),
      count: Number(row.count ?? 0),
    }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count || a.packCode.localeCompare(b.packCode));

  const authenticated = userId !== null;
  const candidateCards = candidateRows.map((row) => mapItemCard(row, authenticated));
  const items = deduplicateWeeklyItems(candidateCards, limit);

  return {
    days,
    limit,
    pack,
    weekStart,
    weekEnd,
    generatedAt: weekEnd,
    totalSignals,
    mustReadCount,
    analyzedCount,
    packBreakdown,
    items,
  };
}

export const digestsRoutes = new Hono<AppEnv>();

// Static GET /weekly MUST be registered before any /:id route so it is never shadowed
digestsRoutes.get('/weekly', async (c) => {
  const user = c.get('user') ?? null;
  const sql = getSql(c.env);
  const weekly = await queryWeeklyTop(
    sql,
    {
      days: c.req.query('days'),
      limit: c.req.query('limit'),
      pack: c.req.query('pack'),
    },
    user?.id ?? null
  );

  c.header('Cache-Control', user ? 'private, no-store' : 'public, max-age=300');
  return c.json(weekly);
});

digestsRoutes.get('/', async (c) => {
  const rawLimit = c.req.query('limit');
  const limit = rawLimit ? Number.parseInt(rawLimit, 10) : 30;
  const digests = await listDigests(c.env, Number.isFinite(limit) ? limit : 30);
  return c.json(digests);
});

digestsRoutes.post('/generate', requireAdmin, async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    hours?: number;
    push?: boolean;
  } | null;
  const created = await generateDigest(c.env, {
    hours: body?.hours,
    push: body?.push,
  });
  return c.json(created, 201);
});
