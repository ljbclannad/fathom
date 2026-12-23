import { Hono, type Context } from 'hono';
import { requireAdmin } from '../auth';
import { asJson, getSql } from '../db';
import {
  INDEXNOW_MAX_URLS_PER_BATCH,
  submitIndexNowForItems,
} from '../lib/indexnow';
import { resolvePublicBaseUrl } from '../og';
import { SITEMAP_MIN_SCORE } from '../seo';
import type {
  AppEnv,
  OpmlImportResponse,
  PackSummary,
  SourceItem,
  WorkerEnv,
} from '../types';
import { askAboutItem } from '../analyzer/qaAndDigest';
import {
  cleanupOldSkipNoise,
  ingestManualUrl,
  mapSourceRow,
  reanalyzeBatch,
  reanalyzeItemById,
  runFetchCycle,
} from '../collectors/pipeline';
import {
  exportOpml,
  PACK_CATALOG,
  parseOpml,
  probeRssFeed,
} from '../collectors/rss';

type DbRow = Record<string, unknown>;

function parseNumericId(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function isValidHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function truncateText(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

async function listPackSummaries(env: WorkerEnv): Promise<PackSummary[]> {
  const sql = getSql(env);
  const sourceRows = (await sql`
    SELECT id, pack_code, enabled FROM sources
  `) as DbRow[];
  const itemCountRows = (await sql`
    SELECT
      COALESCE(NULLIF(s.pack_code, ''), NULLIF(i.metadata_json->>'pack_code', ''), 'ai_agent') AS pack_code,
      COUNT(*)::int AS item_count
    FROM items i
    LEFT JOIN sources s ON s.id = i.source_id
    GROUP BY 1
  `) as DbRow[];

  const itemCounts = new Map<string, number>();
  for (const row of itemCountRows) {
    const pack =
      typeof row.pack_code === 'string' && row.pack_code.trim()
        ? row.pack_code.trim()
        : 'ai_agent';
    itemCounts.set(pack, (itemCounts.get(pack) ?? 0) + Number(row.item_count ?? 0));
  }

  return PACK_CATALOG.map((pack) => {
    const matching = sourceRows.filter(
      (s) => String(s.pack_code ?? '').toLowerCase() === pack.code.toLowerCase()
    );
    const enabledCount = matching.filter((s) => Boolean(s.enabled)).length;
    return {
      code: pack.code,
      name: pack.name,
      subtitle: pack.subtitle,
      totalSources: matching.length,
      enabledSources: enabledCount,
      itemCount: itemCounts.get(pack.code) ?? 0,
      enabled: enabledCount > 0,
    };
  });
}

// =============================================================================
// /api/packs
// =============================================================================

export const packsRoutes = new Hono<AppEnv>();

packsRoutes.get('/', async (c) => {
  const packs = await listPackSummaries(c.env);
  return c.json(packs);
});

packsRoutes.patch('/:packCode', requireAdmin, async (c) => {
  const packCode = c.req.param('packCode').trim();
  const body = (await c.req.json().catch(() => null)) as { enabled?: boolean } | null;
  if (!body || typeof body.enabled !== 'boolean') {
    return c.json({ error: 'BAD_REQUEST', message: 'enabled (boolean) is required' }, 400);
  }
  const sql = getSql(c.env);
  await sql`
    UPDATE sources
    SET enabled = ${body.enabled}, updated_at = NOW()
    WHERE pack_code = ${packCode}
  `;
  const packs = await listPackSummaries(c.env);
  return c.json(packs);
});

// =============================================================================
// /api/sources
// =============================================================================

export const sourcesRoutes = new Hono<AppEnv>();

sourcesRoutes.get('/', async (c) => {
  const pack = c.req.query('pack')?.trim();
  const sql = getSql(c.env);
  let rows: DbRow[];
  if (pack && pack.toLowerCase() !== 'all') {
    rows = (await sql`
      SELECT * FROM sources
      WHERE pack_code = ${pack}
      ORDER BY pack_code ASC, id ASC
    `) as DbRow[];
  } else {
    rows = (await sql`
      SELECT * FROM sources
      ORDER BY pack_code ASC, id ASC
    `) as DbRow[];
  }
  return c.json(rows.map(mapSourceRow));
});

sourcesRoutes.post('/', requireAdmin, async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    packCode?: string;
    sourceType?: string;
    name?: string;
    endpoint?: string;
    configJson?: Record<string, unknown>;
    fetchIntervalMin?: number;
    enabled?: boolean;
  } | null;

  if (
    !body ||
    !body.packCode?.trim() ||
    !body.sourceType?.trim() ||
    !body.name?.trim() ||
    !body.endpoint?.trim()
  ) {
    return c.json(
      {
        error: 'VALIDATION_ERROR',
        message: 'packCode, sourceType, name, and endpoint are required',
      },
      400
    );
  }

  const packCode = body.packCode.trim();
  const sourceType = body.sourceType.trim();
  const name = truncateText(body.name.trim(), 200);
  const endpoint = body.endpoint.trim();
  const configJson =
    body.configJson && typeof body.configJson === 'object' && !Array.isArray(body.configJson)
      ? body.configJson
      : {};
  const fetchIntervalMin =
    typeof body.fetchIntervalMin === 'number' && body.fetchIntervalMin > 0
      ? Math.trunc(body.fetchIntervalMin)
      : 60;
  const enabled = body.enabled !== false;

  const sql = getSql(c.env);
  try {
    const inserted = (await sql`
      INSERT INTO sources (
        pack_code,
        source_type,
        name,
        endpoint,
        config_json,
        fetch_interval_min,
        enabled,
        created_at,
        updated_at
      )
      VALUES (
        ${packCode},
        ${sourceType},
        ${name},
        ${endpoint},
        ${JSON.stringify(configJson)}::jsonb,
        ${fetchIntervalMin},
        ${enabled},
        NOW(),
        NOW()
      )
      RETURNING *
    `) as DbRow[];
    return c.json(mapSourceRow(inserted[0]), 201);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.toLowerCase().includes('unique') || message.includes('uq_sources')) {
      return c.json(
        { error: 'BAD_REQUEST', message: 'A source with the same pack, type, and endpoint already exists' },
        400
      );
    }
    throw err;
  }
});

// Static sub-routes registered before /:id
sourcesRoutes.post('/fetch-now', requireAdmin, async (c) => {
  const summary = await runFetchCycle(c.env);
  return c.json(summary);
});

sourcesRoutes.post('/cleanup', requireAdmin, async (c) => {
  let body: { olderThanDays?: number | string } = {};
  try {
    const text = await c.req.text();
    if (text.trim()) {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        body = parsed as { olderThanDays?: number | string };
      } else {
        return c.json({ error: 'BAD_REQUEST', message: 'Request body must be a JSON object.' }, 400);
      }
    }
  } catch {
    return c.json({ error: 'BAD_REQUEST', message: 'Invalid JSON request body.' }, 400);
  }

  const olderThanDays =
    typeof body.olderThanDays === 'number' || typeof body.olderThanDays === 'string'
      ? body.olderThanDays
      : undefined;
  const result = await cleanupOldSkipNoise(c.env, olderThanDays);
  return c.json(result);
});

sourcesRoutes.post('/probe', requireAdmin, async (c) => {
  const body = (await c.req.json().catch(() => null)) as { url?: string } | null;
  if (!body?.url?.trim()) {
    return c.json({ error: 'VALIDATION_ERROR', message: 'url must not be blank' }, 400);
  }
  try {
    const result = await probeRssFeed(body.url.trim());
    return c.json(result);
  } catch (err) {
    return c.json(
      {
        error: 'BAD_REQUEST',
        message: err instanceof Error ? err.message : 'Failed to probe RSS feed',
      },
      400
    );
  }
});

sourcesRoutes.get('/opml/export', async (c) => {
  const enabledOnly = c.req.query('enabledOnly') === 'true';
  const sql = getSql(c.env);
  const rows = (enabledOnly
    ? await sql`
        SELECT * FROM sources
        WHERE source_type = 'rss' AND enabled = TRUE
        ORDER BY pack_code ASC, name ASC, id ASC
      `
    : await sql`
        SELECT * FROM sources
        WHERE source_type = 'rss'
        ORDER BY pack_code ASC, name ASC, id ASC
      `) as DbRow[];

  const xml = exportOpml(rows.map(mapSourceRow));
  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Content-Disposition': 'attachment; filename="fathom-feeds.opml"',
    },
  });
});

sourcesRoutes.post('/opml/import', requireAdmin, async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    opmlXml?: string;
    defaultPackCode?: string;
  } | null;
  if (!body?.opmlXml?.trim()) {
    return c.json({ error: 'VALIDATION_ERROR', message: 'opmlXml must not be blank' }, 400);
  }

  let parsedFeeds;
  try {
    parsedFeeds = parseOpml(body.opmlXml, body.defaultPackCode?.trim() || 'ai_engineering');
  } catch (err) {
    return c.json(
      {
        error: 'BAD_REQUEST',
        message: err instanceof Error ? err.message : 'Invalid OPML XML',
      },
      400
    );
  }

  const sql = getSql(c.env);
  const existingRows = (await sql`SELECT endpoint FROM sources`) as DbRow[];
  const existingEndpoints = new Set<string>();
  for (const row of existingRows) {
    const ep = typeof row.endpoint === 'string' ? row.endpoint.trim() : '';
    if (ep) existingEndpoints.add(ep);
  }

  let importedCount = 0;
  let skippedCount = 0;
  const importedSources: SourceItem[] = [];
  const defaultConfig = JSON.stringify({
    defaultContentType: 'article',
    provenance: 'engineering_blog',
    maxItems: 8,
  });

  for (const feed of parsedFeeds) {
    const endpoint = feed.xmlUrl.trim();
    if (!isValidHttpUrl(endpoint) || existingEndpoints.has(endpoint)) {
      skippedCount++;
      continue;
    }
    existingEndpoints.add(endpoint);

    const inserted = (await sql`
      INSERT INTO sources (
        pack_code,
        source_type,
        name,
        endpoint,
        config_json,
        fetch_interval_min,
        enabled,
        created_at,
        updated_at
      )
      VALUES (
        ${feed.packCode},
        'rss',
        ${truncateText(feed.name, 200)},
        ${endpoint},
        ${defaultConfig}::jsonb,
        120,
        TRUE,
        NOW(),
        NOW()
      )
      ON CONFLICT (pack_code, source_type, endpoint) DO NOTHING
      RETURNING *
    `) as DbRow[];

    if (inserted[0]) {
      importedSources.push(mapSourceRow(inserted[0]));
      importedCount++;
    } else {
      skippedCount++;
    }
  }

  const response: OpmlImportResponse = {
    importedCount,
    skippedCount,
    sources: importedSources,
  };
  return c.json(response);
});

const handleUpdateSource = async (c: Context<AppEnv>) => {
  const id = parseNumericId(c.req.param('id'));
  if (!id) {
    return c.json({ error: 'BAD_REQUEST', message: 'Invalid source id' }, 400);
  }
  const body = (await c.req.json().catch(() => null)) as {
    name?: string;
    endpoint?: string;
    configJson?: Record<string, unknown>;
    fetchIntervalMin?: number;
    enabled?: boolean;
  } | null;
  if (!body) {
    return c.json({ error: 'BAD_REQUEST', message: 'Invalid JSON body' }, 400);
  }

  const sql = getSql(c.env);
  const existingRows = (await sql`SELECT * FROM sources WHERE id = ${id} LIMIT 1`) as DbRow[];
  const existing = existingRows[0];
  if (!existing) {
    return c.json({ error: 'NOT_FOUND', message: `Source not found: ${id}` }, 404);
  }

  const nextName =
    body.name && body.name.trim() ? truncateText(body.name.trim(), 200) : String(existing.name);
  const nextEndpoint =
    body.endpoint && body.endpoint.trim() ? body.endpoint.trim() : String(existing.endpoint);
  const nextConfig =
    body.configJson && typeof body.configJson === 'object' && !Array.isArray(body.configJson)
      ? body.configJson
      : asJson<Record<string, unknown>>(existing.config_json, {});
  const nextInterval =
    typeof body.fetchIntervalMin === 'number' && body.fetchIntervalMin > 0
      ? Math.trunc(body.fetchIntervalMin)
      : Number(existing.fetch_interval_min ?? 60);
  const nextEnabled =
    typeof body.enabled === 'boolean' ? body.enabled : Boolean(existing.enabled);

  const updated = (await sql`
    UPDATE sources
    SET
      name = ${nextName},
      endpoint = ${nextEndpoint},
      config_json = ${JSON.stringify(nextConfig)}::jsonb,
      fetch_interval_min = ${nextInterval},
      enabled = ${nextEnabled},
      updated_at = NOW()
    WHERE id = ${id}
    RETURNING *
  `) as DbRow[];

  return c.json(mapSourceRow(updated[0]));
};

sourcesRoutes.patch('/:id', requireAdmin, handleUpdateSource);
sourcesRoutes.put('/:id', requireAdmin, handleUpdateSource);

sourcesRoutes.delete('/:id', requireAdmin, async (c) => {
  const id = parseNumericId(c.req.param('id'));
  if (!id) {
    return c.json({ error: 'BAD_REQUEST', message: 'Invalid source id' }, 400);
  }
  const sql = getSql(c.env);
  const deleted = (await sql`
    DELETE FROM sources WHERE id = ${id} RETURNING id
  `) as DbRow[];
  if (deleted.length === 0) {
    return c.json({ error: 'NOT_FOUND', message: `Source not found: ${id}` }, 404);
  }
  return c.body(null, 204);
});

sourcesRoutes.post('/:id/fetch', requireAdmin, async (c) => {
  const id = parseNumericId(c.req.param('id'));
  if (!id) {
    return c.json({ error: 'BAD_REQUEST', message: 'Invalid source id' }, 400);
  }
  try {
    const summary = await runFetchCycle(c.env, { sourceId: id });
    return c.json(summary);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.startsWith('Source not found:')) {
      return c.json({ error: 'NOT_FOUND', message: msg }, 404);
    }
    return c.json({ error: 'BAD_REQUEST', message: msg }, 400);
  }
});

// =============================================================================
// /api/items (action routes merged with core read routes in index.ts)
// =============================================================================

export const itemActionRoutes = new Hono<AppEnv>();

itemActionRoutes.post('/ingest', requireAdmin, async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    url?: string;
    packCode?: string;
    contentType?: string;
  } | null;
  if (!body?.url?.trim()) {
    return c.json({ error: 'VALIDATION_ERROR', message: 'url must not be blank' }, 400);
  }
  try {
    const userId = c.get('user')?.id ?? null;
    const detail = await ingestManualUrl(
      c.env,
      {
        url: body.url.trim(),
        packCode: body.packCode,
        contentType: body.contentType,
      },
      userId
    );
    return c.json(detail, 201);
  } catch (err) {
    return c.json(
      {
        error: 'BAD_REQUEST',
        message: err instanceof Error ? err.message : 'Failed to ingest URL',
      },
      400
    );
  }
});

itemActionRoutes.post('/reanalyze-batch', requireAdmin, async (c) => {
  let body: {
    limit?: number;
    minScore?: number;
    onlyNonChinese?: boolean;
    onlyMissingBilingual?: boolean;
  } = {};
  try {
    const text = await c.req.text();
    if (text.trim()) {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        body = parsed as {
          limit?: number;
          minScore?: number;
          onlyNonChinese?: boolean;
          onlyMissingBilingual?: boolean;
        };
      } else {
        return c.json({ error: 'BAD_REQUEST', message: 'Request body must be a JSON object.' }, 400);
      }
    }
  } catch {
    return c.json({ error: 'BAD_REQUEST', message: 'Invalid JSON request body.' }, 400);
  }

  const result = await reanalyzeBatch(c.env, {
    limit: typeof body.limit === 'number' ? body.limit : undefined,
    minScore: typeof body.minScore === 'number' ? body.minScore : undefined,
    onlyNonChinese: typeof body.onlyNonChinese === 'boolean' ? body.onlyNonChinese : undefined,
    onlyMissingBilingual:
      typeof body.onlyMissingBilingual === 'boolean' ? body.onlyMissingBilingual : undefined,
  });
  return c.json(result);
});

itemActionRoutes.post('/indexnow-push', requireAdmin, async (c) => {
  let body: {
    limit?: number;
    minScore?: number;
    itemIds?: number[];
    includeHubs?: boolean;
  } = {};
  try {
    const text = await c.req.text();
    if (text.trim()) {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        body = parsed as {
          limit?: number;
          minScore?: number;
          itemIds?: number[];
          includeHubs?: boolean;
        };
      } else {
        return c.json({ error: 'BAD_REQUEST', message: 'Request body must be a JSON object.' }, 400);
      }
    }
  } catch {
    return c.json({ error: 'BAD_REQUEST', message: 'Invalid JSON request body.' }, 400);
  }

  const limit =
    typeof body.limit === 'number' && Number.isFinite(body.limit)
      ? Math.max(1, Math.min(Math.trunc(body.limit), INDEXNOW_MAX_URLS_PER_BATCH))
      : 50;
  const minScore =
    typeof body.minScore === 'number' && Number.isFinite(body.minScore)
      ? Math.max(0, Math.min(Math.trunc(body.minScore), 100))
      : SITEMAP_MIN_SCORE;
  const includeHubs = typeof body.includeHubs === 'boolean' ? body.includeHubs : true;

  let itemIds: number[];
  if (Array.isArray(body.itemIds)) {
    itemIds = body.itemIds
      .map((entry) => Number(entry))
      .filter((id) => Number.isSafeInteger(id) && id > 0)
      .slice(0, INDEXNOW_MAX_URLS_PER_BATCH);
  } else {
    const sql = getSql(c.env);
    const rows = (await sql.query(
      `
        SELECT i.id
        FROM items i
        INNER JOIN item_analyses a ON a.item_id = i.id
        WHERE LOWER(COALESCE(a.verdict, '')) <> 'skip'
          AND COALESCE(a.score, 0) >= $1
          AND COALESCE(
            NULLIF(BTRIM(COALESCE(a.summary_zh, '')), ''),
            NULLIF(BTRIM(COALESCE(a.summary_en, '')), ''),
            NULLIF(BTRIM(COALESCE(a.one_liner, '')), '')
          ) IS NOT NULL
        ORDER BY COALESCE(i.published_at, i.fetched_at) DESC, i.id DESC
        LIMIT $2
      `,
      [minScore, limit]
    )) as DbRow[];
    itemIds = (rows ?? [])
      .map((row) => Number(row.id))
      .filter((id) => Number.isSafeInteger(id) && id > 0);
  }

  const result = await submitIndexNowForItems(c.env, itemIds, {
    baseUrl: resolvePublicBaseUrl(c.env, c.req.url),
    includeHubs,
    maxUrls: INDEXNOW_MAX_URLS_PER_BATCH,
  });

  return c.json(result);
});

itemActionRoutes.post('/:id/reanalyze', requireAdmin, async (c) => {
  const id = parseNumericId(c.req.param('id'));
  if (!id) {
    return c.json({ error: 'BAD_REQUEST', message: 'Invalid item id' }, 400);
  }
  const userId = c.get('user')?.id ?? null;
  const detail = await reanalyzeItemById(c.env, id, userId);
  if (!detail) {
    return c.json({ error: 'NOT_FOUND', message: `Item not found: ${id}` }, 404);
  }
  return c.json(detail);
});

itemActionRoutes.post('/:id/ask', requireAdmin, async (c) => {
  const id = parseNumericId(c.req.param('id'));
  if (!id) {
    return c.json({ error: 'BAD_REQUEST', message: 'Invalid item id' }, 400);
  }
  const body = (await c.req.json().catch(() => null)) as { question?: string } | null;
  if (!body?.question?.trim()) {
    return c.json({ error: 'VALIDATION_ERROR', message: 'question must not be blank' }, 400);
  }
  const result = await askAboutItem(c.env, id, body.question.trim());
  if (!result) {
    return c.json({ error: 'NOT_FOUND', message: `Item not found: ${id}` }, 404);
  }
  return c.json(result);
});

// =============================================================================
// /api/digests (re-exported from ./digests)
// =============================================================================

export { digestsRoutes } from './digests';
