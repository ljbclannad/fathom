import { Hono } from 'hono';
import { getSql, toIsoOrNull } from '../db';
import { PACK_CATALOG, type AppEnv, type PackStat, type SourceStat, type StatsSummary } from '../types';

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
