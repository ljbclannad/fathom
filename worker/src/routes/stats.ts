import { Hono } from 'hono';
import { getSql, toIsoOrNull, type SqlClient } from '../db';
import {
  PACK_CATALOG,
  type AppEnv,
  type PackStat,
  type SourceStat,
  type StatsSummary,
  type TagStat,
} from '../types';

export const DEFAULT_TAG_STATS_DAYS = 7;
export const DEFAULT_TAG_STATS_LIMIT = 10;
export const MAX_TAG_STATS_LIMIT = 30;
export const MIN_WINDOW_TAG_COUNT = 3;
export const GENERIC_FILLER_TAGS = new Set(['article', 'repo', 'release', 'github', 'news']);

export function normalizeTagStatsDays(raw: string | number | null | undefined): number {
  if (raw === undefined || raw === null) {
    return DEFAULT_TAG_STATS_DAYS;
  }
  if (typeof raw === 'string' && !raw.trim()) {
    return DEFAULT_TAG_STATS_DAYS;
  }
  const parsed = typeof raw === 'number' ? raw : Number(raw.trim());
  if (!Number.isFinite(parsed) || Math.trunc(parsed) <= 0) {
    return DEFAULT_TAG_STATS_DAYS;
  }
  return Math.min(Math.trunc(parsed), 36500);
}

export function normalizeTagStatsLimit(raw: string | number | null | undefined): number {
  if (raw === undefined || raw === null) {
    return DEFAULT_TAG_STATS_LIMIT;
  }
  if (typeof raw === 'string' && !raw.trim()) {
    return DEFAULT_TAG_STATS_LIMIT;
  }
  const parsed = typeof raw === 'number' ? raw : Number(raw.trim());
  if (!Number.isFinite(parsed)) {
    return DEFAULT_TAG_STATS_LIMIT;
  }
  return Math.max(1, Math.min(Math.trunc(parsed), MAX_TAG_STATS_LIMIT));
}

export function selectTopTags(
  rows: Array<{ tag?: unknown; count?: unknown }>,
  limit: number
): TagStat[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const rawTag = typeof row.tag === 'string' ? row.tag.trim().toLowerCase() : '';
    const count = Number(row.count ?? 0);
    if (!rawTag || !Number.isFinite(count) || count <= 0) {
      continue;
    }
    counts.set(rawTag, (counts.get(rawTag) ?? 0) + Math.trunc(count));
  }

  let hasTechnical = false;
  for (const tag of counts.keys()) {
    if (!GENERIC_FILLER_TAGS.has(tag)) {
      hasTechnical = true;
      break;
    }
  }

  return Array.from(counts.entries())
    .filter(([tag]) => !hasTechnical || !GENERIC_FILLER_TAGS.has(tag))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, Math.max(1, limit))
    .map(([tag, count]) => ({ tag, count }));
}

function countTechnicalTags(rows: Array<{ tag?: unknown; count?: unknown }>): number {
  const seen = new Set<string>();
  for (const row of rows) {
    const rawTag = typeof row.tag === 'string' ? row.tag.trim().toLowerCase() : '';
    const count = Number(row.count ?? 0);
    if (rawTag && Number.isFinite(count) && count > 0 && !GENERIC_FILLER_TAGS.has(rawTag)) {
      seen.add(rawTag);
    }
  }
  return seen.size;
}

export async function queryTagStats(
  sql: SqlClient,
  options?: { days?: string | number | null; limit?: string | number | null }
): Promise<TagStat[]> {
  const days = normalizeTagStatsDays(options?.days);
  const limit = normalizeTagStatsLimit(options?.limit);

  const windowRows = (await sql.query(
    `
      SELECT
        LOWER(TRIM(t.tag)) AS tag,
        COUNT(DISTINCT i.id)::int AS count
      FROM items i
      INNER JOIN item_analyses a ON a.item_id = i.id
      CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(a.tags_json, '[]'::jsonb)) AS t(tag)
      WHERE (a.verdict IS NULL OR LOWER(a.verdict) <> 'skip')
        AND TRIM(t.tag) <> ''
        AND COALESCE(i.published_at, i.fetched_at) >= NOW() - ($1::int * INTERVAL '1 day')
      GROUP BY LOWER(TRIM(t.tag))
      ORDER BY count DESC, tag ASC
    `,
    [days]
  )) as Array<{ tag?: unknown; count?: unknown }>;

  if (countTechnicalTags(windowRows) >= MIN_WINDOW_TAG_COUNT) {
    return selectTopTags(windowRows, limit);
  }

  const allTimeRows = (await sql.query(
    `
      SELECT
        LOWER(TRIM(t.tag)) AS tag,
        COUNT(DISTINCT i.id)::int AS count
      FROM items i
      INNER JOIN item_analyses a ON a.item_id = i.id
      CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(a.tags_json, '[]'::jsonb)) AS t(tag)
      WHERE (a.verdict IS NULL OR LOWER(a.verdict) <> 'skip')
        AND TRIM(t.tag) <> ''
      GROUP BY LOWER(TRIM(t.tag))
      ORDER BY count DESC, tag ASC
    `,
    []
  )) as Array<{ tag?: unknown; count?: unknown }>;

  return selectTopTags(allTimeRows, limit);
}

export const statsRoutes = new Hono<AppEnv>();

statsRoutes.get('/summary', async (c) => {
  const user = c.get('user') ?? null;
  const sql = getSql(c.env);

  const [sourceRows, itemRows] = await Promise.all([
    sql`
      SELECT id, name, pack_code
      FROM sources
      ORDER BY pack_code ASC, id ASC
    `,
    user
      ? sql`
          SELECT
            i.id,
            i.source_id,
            i.published_at,
            i.fetched_at,
            COALESCE(NULLIF(s.pack_code, ''), NULLIF(i.metadata_json->>'pack_code', ''), 'ai_agent') AS pack_code,
            a.verdict,
            COALESCE(n.is_read, FALSE) AS is_read,
            COALESCE(n.is_bookmarked, FALSE) AS is_bookmarked
          FROM items i
          LEFT JOIN sources s ON s.id = i.source_id
          LEFT JOIN item_analyses a ON a.item_id = i.id
          LEFT JOIN user_notes n ON n.item_id = i.id AND n.user_id = ${user.id}
        `
      : sql`
          SELECT
            i.id,
            i.source_id,
            i.published_at,
            i.fetched_at,
            COALESCE(NULLIF(s.pack_code, ''), NULLIF(i.metadata_json->>'pack_code', ''), 'ai_agent') AS pack_code,
            a.verdict,
            FALSE AS is_read,
            FALSE AS is_bookmarked
          FROM items i
          LEFT JOIN sources s ON s.id = i.source_id
          LEFT JOIN item_analyses a ON a.item_id = i.id
        `,
  ]);

  const todayCutoffMs = Date.now() - 24 * 60 * 60 * 1000;

  const packCounters = new Map<string, { total: number; unread: number }>();
  for (const code of Object.keys(PACK_CATALOG)) {
    packCounters.set(code, { total: 0, unread: 0 });
  }
  for (const s of sourceRows) {
    const code = typeof s.pack_code === 'string' ? s.pack_code.trim() : '';
    if (code && !packCounters.has(code)) {
      packCounters.set(code, { total: 0, unread: 0 });
    }
  }

  const sourceCounters = new Map<number, { total: number; unread: number }>();
  for (const s of sourceRows) {
    sourceCounters.set(Number(s.id), { total: 0, unread: 0 });
  }

  let totalItems = 0;
  let unreadItems = 0;
  let bookmarkedItems = 0;
  let todayItems = 0;
  let mustReadUnread = 0;

  for (const row of itemRows) {
    totalItems++;
    const isRead = user !== null && Boolean(row.is_read);
    const isUnread = !isRead;
    const isBookmarked = user !== null && Boolean(row.is_bookmarked);

    if (isUnread) {
      unreadItems++;
      if (typeof row.verdict === 'string' && row.verdict.toLowerCase() === 'must_read') {
        mustReadUnread++;
      }
    }
    if (isBookmarked) {
      bookmarkedItems++;
    }

    const effectiveIso = toIsoOrNull(row.published_at) ?? toIsoOrNull(row.fetched_at);
    if (effectiveIso) {
      const ts = Date.parse(effectiveIso);
      if (!Number.isNaN(ts) && ts >= todayCutoffMs) {
        todayItems++;
      }
    }

    const itemPack =
      typeof row.pack_code === 'string' && row.pack_code.trim() ? row.pack_code.trim() : 'ai_agent';
    let pCounts = packCounters.get(itemPack);
    if (!pCounts) {
      pCounts = { total: 0, unread: 0 };
      packCounters.set(itemPack, pCounts);
    }
    pCounts.total++;
    if (isUnread) {
      pCounts.unread++;
    }

    if (row.source_id !== null && row.source_id !== undefined) {
      const sid = Number(row.source_id);
      let sCounts = sourceCounters.get(sid);
      if (!sCounts) {
        sCounts = { total: 0, unread: 0 };
        sourceCounters.set(sid, sCounts);
      }
      sCounts.total++;
      if (isUnread) {
        sCounts.unread++;
      }
    }
  }

  const byPack: PackStat[] = Array.from(packCounters.entries()).map(([packCode, counts]) => ({
    packCode,
    total: counts.total,
    unread: counts.unread,
  }));

  const bySource: SourceStat[] = sourceRows.map((s) => {
    const sid = Number(s.id);
    const counts = sourceCounters.get(sid) ?? { total: 0, unread: 0 };
    return {
      sourceId: sid,
      sourceName: String(s.name),
      packCode: String(s.pack_code),
      total: counts.total,
      unread: counts.unread,
    };
  });

  const summary: StatsSummary = {
    totalItems,
    unreadItems,
    bookmarkedItems,
    todayItems,
    mustReadUnread,
    byPack,
    bySource,
  };

  return c.json(summary);
});

statsRoutes.get('/tags', async (c) => {
  const sql = getSql(c.env);
  const tags = await queryTagStats(sql, {
    days: c.req.query('days'),
    limit: c.req.query('limit'),
  });
  return c.json(tags);
});
