import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { ensureDailyDigest } from './analyzer/qaAndDigest';
import { attachUser, authRoutes } from './auth';
import {
  cleanupOldSkipNoise,
  DEFAULT_CRON_SUBREQUEST_LIMIT,
  DEFAULT_SELF_HEAL_MAX_ITEMS,
  healTopRecentBilingualGaps,
  resolveCronBatchSize,
  resolveCronMaxNewItems,
  runFetchCycle,
  SubrequestBudget,
} from './collectors/pipeline';
import { MODEL_CATALOG_UPDATED_AT } from './lib/modelsCatalog';
import { CRON_LLM_TIMEOUT_MS, runDailyModelsRefresh } from './lib/modelsRefresh';
import {
  loadModelCatalog,
  queryModelsCatalogUpdatedAt,
} from './lib/modelsStore';
import {
  D1_QUOTA_RETRY_SECONDS,
  d1Batch,
  d1First,
  getD1,
  isD1DailyLimitError,
  nowIso,
  type D1Statement,
} from './dbD1';
import {
  buildAssetVersionedCacheKey,
  edgeCacheMiddleware,
  formatCacheControl,
  getDefaultEdgeCache,
  hasAuthCredentials,
  HTML_LONG_CACHE_POLICY,
  HTML_SHORT_CACHE_POLICY,
  purgeModelsEdgeCache,
  resolveContentCache,
} from './lib/edgeCache';
import { resolveIndexNowTarget, resolveIndexNowKey, submitQueuedIndexNow } from './lib/indexnow';
import {
  injectItemOgTags,
  parsePositiveItemId,
  queryItemForOg,
  queryItemResonanceForSeo,
  queryRelatedItemsForSeo,
  resolvePublicBaseUrl,
  type ItemOgRecord,
} from './og';
import { digestsRoutes, queryWeeklyTop } from './routes/digests';
import {
  buildLlmsTxt,
  buildSitemapXml,
  DEFAULT_PUBLIC_BASE_URL,
  DIGEST_SSR_LIMIT,
  HOME_SSR_LIMIT,
  injectDigestSeoHtml,
  injectHomeSeoHtml,
  injectModelsSeoHtml,
  injectNotFoundSeoHtml,
  injectSourcesSeoHtml,
  injectWeeklySeoHtml,
  isDefaultHomeSeoRequest,
  ITEM_RELATED_SSR_LIMIT,
  mapCardToLlmsTxtItem,
  queryDigestSeoData,
  queryEnabledSourceCount,
  queryHomeSeoItems,
  querySitemapItems,
  querySourcesSeoData,
  SOURCES_SSR_LIMIT,
  type LlmsTxtItem,
  type LlmsTxtStats,
} from './seo';
import { feedRoutes } from './routes/feed';
import { healthRoutes } from './routes/health';
import { allowDetailExtras, itemRoutes } from './routes/items';
import { libraryRoutes } from './routes/library';
import { modelsRoutes } from './routes/models';
import {
  itemActionRoutes,
  packsRoutes,
  sourcesRoutes,
} from './routes/pipelineRoutes';
import { statsRoutes } from './routes/stats';
import { webhookRoutes } from './routes/webhooks';
import type { AppEnv, TaskStatus, WorkerEnv } from './types';

function statusCodeToError(status: number): string {
  switch (status) {
    case 400:
      return 'BAD_REQUEST';
    case 401:
      return 'UNAUTHORIZED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 405:
      return 'METHOD_NOT_ALLOWED';
    case 409:
      return 'CONFLICT';
    case 429:
      return 'TOO_MANY_REQUESTS';
    case 503:
      return 'SERVICE_UNAVAILABLE';
    default:
      return status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'REQUEST_ERROR';
  }
}

export const HTML_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

export const TEXT_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

export const HTML_EDGE_CACHE_CONTROL = formatCacheControl(HTML_SHORT_CACHE_POLICY);
export const HTML_LONG_EDGE_CACHE_CONTROL = formatCacheControl(HTML_LONG_CACHE_POLICY);

function applyHtmlSecurityHeaders(headers: Headers): Headers {
  for (const [key, value] of Object.entries(HTML_SECURITY_HEADERS)) {
    if (!headers.has(key)) {
      headers.set(key, value);
    }
  }
  return headers;
}

async function resolveHtmlCache(
  c: Context<AppEnv>,
  authenticated: boolean,
  url: string,
  baseHtmlRes: Response,
  baseHtml: string
) {
  return resolveContentCache(
    authenticated ? null : getDefaultEdgeCache(),
    c.env.DB,
    buildAssetVersionedCacheKey(url, baseHtmlRes, baseHtml)
  );
}

async function matchHtmlEdgeCache(
  edgeCache: Cache | null,
  cacheKey: Request
): Promise<Response | null> {
  if (!edgeCache) {
    return null;
  }
  try {
    const cached = await edgeCache.match(cacheKey);
    if (!cached) {
      return null;
    }
    const headers = applyHtmlSecurityHeaders(new Headers(cached.headers));
    headers.set('X-Fathom-Cache', 'HIT');
    headers.set('Cache-Control', 'no-store');
    if (!headers.get('Vary')) {
      headers.set('Vary', 'Authorization, Cookie');
    }
    return new Response(cached.body, {
      status: cached.status,
      statusText: cached.statusText,
      headers,
    });
  } catch {
    // Fall through to origin on transient Cache API error
    return null;
  }
}

async function storeHtmlEdgeCache(
  c: Context<AppEnv>,
  edgeCache: Cache | null,
  cacheKey: Request,
  response: Response,
  edgeCacheControl: string
): Promise<void> {
  if (!edgeCache) {
    return;
  }
  const toStore = response.clone();
  toStore.headers.set('Cache-Control', edgeCacheControl);
  const putPromise = Promise.resolve(edgeCache.put(cacheKey, toStore)).catch(() => {
    // Best-effort cache write
  });
  let scheduled = false;
  try {
    const ctx = c.executionCtx;
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(putPromise);
      scheduled = true;
    }
  } catch {
    // executionCtx unavailable in unit tests
  }
  if (!scheduled) {
    await putPromise;
  }
}

export const app = new Hono<AppEnv>();

// CORS for /api/* supporting same-origin and comma-separated FATHOM_CORS_ALLOWED_ORIGINS
app.use(
  '/api/*',
  cors({
    origin: (origin, c) => {
      if (!origin) return undefined;
      try {
        if (origin === new URL(c.req.url).origin) {
          return origin;
        }
      } catch {
        // ignore malformed request URL
      }
      const allowedRaw = String(
        (c.env as WorkerEnv | undefined)?.FATHOM_CORS_ALLOWED_ORIGINS ?? ''
      );
      const allowedList = allowedRaw
        .split(',')
        .map((s: string) => s.trim())
        .filter(Boolean);
      if (allowedList.includes('*') || allowedList.includes(origin)) {
        return origin;
      }
      return undefined;
    },
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Authorization', 'Content-Type'],
    exposeHeaders: ['Content-Disposition', 'X-Session-Invalid'],
    credentials: true,
    maxAge: 86400,
  })
);

// Edge cache for anonymous public GET /api/*, /sitemap.xml, and /llms.txt routes (strict auth bypass before attachUser)
app.use('/api/*', edgeCacheMiddleware);
app.use('/sitemap.xml', edgeCacheMiddleware);
app.use('/llms.txt', edgeCacheMiddleware);

// Attach authenticated user context (JWT Bearer) for all /api/* routes
app.use('/api/*', attachUser);

// Global error handler returning structured JSON
app.onError((err, c) => {
  if (isD1DailyLimitError(err) && /^\/api\/items\/\d+$/.test(c.req.path)) {
    c.header('Cache-Control', hasAuthCredentials(c.req.raw) ? 'private, no-store' : 'no-store');
    c.header('X-Fathom-Cache', 'BYPASS');
    c.header('Retry-After', String(D1_QUOTA_RETRY_SECONDS));
    return c.json({ error: 'SERVICE_UNAVAILABLE', message: '文章暂时无法读取，请稍后重试。' }, 503);
  }
  if (err instanceof HTTPException) {
    return c.json(
      {
        error: statusCodeToError(err.status),
        message: err.message || 'Request failed.',
      },
      err.status
    );
  }

  console.error('[fathom-worker] Unhandled error:', err);
  const message = err instanceof Error ? err.message : 'Internal server error.';
  return c.json(
    {
      error: 'INTERNAL_SERVER_ERROR',
      message,
    },
    500
  );
});

// Mount API routes
app.route('/api/health', healthRoutes);
app.route('/api/auth', authRoutes);
app.route('/api/feed.xml', feedRoutes);
app.route('/api/stats', statsRoutes);
app.route('/api/packs', packsRoutes);
app.route('/api/sources', sourcesRoutes);

// Mount /api/items static + action routes alongside core item routes:
// - itemActionRoutes: POST /ingest, POST /:id/reanalyze, POST /:id/ask
// - itemRoutes: GET /, POST /mark-read, GET /:id, PUT /:id/note, POST /:id/note
app.route('/api/items', itemActionRoutes);
app.route('/api/items', itemRoutes);

app.route('/api/library', libraryRoutes);
app.route('/api/digests', digestsRoutes);
app.route('/api/models', modelsRoutes);
app.route('/api/webhooks', webhookRoutes);

// Return JSON 404 for unknown /api/* paths rather than falling through to SPA HTML
app.all('/api/*', (c) =>
  c.json(
    {
      error: 'NOT_FOUND',
      message: `API endpoint not found: ${c.req.method} ${c.req.path}`,
    },
    404
  )
);

// Dynamic edge-cached /sitemap.xml for search crawlers & AI search engines
app.get('/sitemap.xml', async (c) => {
  const baseUrl = resolvePublicBaseUrl(c.env, c.req.url);
  const sql = getD1(c.env);
  const [items, modelsUpdatedAt] = await Promise.all([
    querySitemapItems(sql),
    queryModelsCatalogUpdatedAt(sql).catch(() => MODEL_CATALOG_UPDATED_AT),
  ]);
  const xml = buildSitemapXml(items, baseUrl, modelsUpdatedAt);
  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=600, s-maxage=3600, stale-while-revalidate=7200',
      ...TEXT_SECURITY_HEADERS,
    },
  });
});

// Dynamic edge-cached /llms.txt for AI search engines & LLM crawlers (llmstxt.org)
app.get('/llms.txt', async (c) => {
  const baseUrl = resolvePublicBaseUrl(c.env, c.req.url);
  let items: LlmsTxtItem[] = [];
  let stats: LlmsTxtStats = {
    totalSources: 0,
    totalWeeklySignals: 0,
    mustReadWeekly: 0,
  };
  let dbSucceeded = false;

  try {
    const sql = getD1(c.env);
    const [weekly, totalSources] = await Promise.all([
      queryWeeklyTop(sql, { days: 7, limit: 10 }, null),
      queryEnabledSourceCount(sql).catch(() => 0),
    ]);
    items = weekly.items.map(mapCardToLlmsTxtItem);
    stats = {
      totalSources,
      totalWeeklySignals: weekly.totalSignals,
      mustReadWeekly: weekly.mustReadCount,
    };
    dbSucceeded = true;
  } catch (err) {
    console.warn('[fathom-worker] Dynamic /llms.txt lookup failed, serving static fallback:', err);
  }

  const body = buildLlmsTxt(baseUrl, items, stats);
  const headers: Record<string, string> = {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': dbSucceeded
      ? 'public, max-age=600, s-maxage=3600, stale-while-revalidate=7200'
      : 'public, max-age=30',
    ...TEXT_SECURITY_HEADERS,
  };
  if (!dbSucceeded) {
    headers['X-Fathom-Skip-Cache'] = '1';
  }

  return new Response(body, {
    status: 200,
    headers,
  });
});

// Dynamic Home `/` SEO HTML (preserves existing head meta/WebSite JSON-LD + injects ItemList JSON-LD & semantic pre-render)
// Versioned by current ASSETS index.html bundle hash so redeploys never serve stale JS chunks.
app.get('/', async (c) => {
  if (!c.env.ASSETS) {
    return c.json(
      {
        error: 'NOT_FOUND',
        message: 'Static asset binding is not configured.',
      },
      404
    );
  }

  const baseHtmlRes = await c.env.ASSETS.fetch(new Request(new URL('/', c.req.url)));
  if (!baseHtmlRes.ok) {
    return baseHtmlRes;
  }

  const baseHtml = await baseHtmlRes.text();
  const isAuthenticatedReq = hasAuthCredentials(c.req.raw);

  // Skip default homepage SSR & edge cache when filter/search query params alter the feed (e.g. ?q=, ?pack=, ?sourceId=)
  if (!isDefaultHomeSeoRequest(c.req.url)) {
    return new Response(baseHtml, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': isAuthenticatedReq ? 'private, no-store' : 'public, max-age=60',
        Vary: 'Authorization, Cookie',
        'X-Fathom-Cache': 'BYPASS',
        ...HTML_SECURITY_HEADERS,
      },
    });
  }

  // Normalize benign tracking params (utm_*, ref, etc.) to the canonical "/" cache key
  const canonicalHomeUrl = new URL('/', c.req.url).toString();
  const { edgeCache, cacheKey } = await resolveHtmlCache(
    c, isAuthenticatedReq, canonicalHomeUrl, baseHtmlRes, baseHtml
  );

  const cachedResponse = await matchHtmlEdgeCache(edgeCache, cacheKey);
  if (cachedResponse) {
    return cachedResponse;
  }

  let injectedHtml = baseHtml;
  let seoSucceeded = false;
  try {
    const sql = getD1(c.env);
    const homeData = await queryHomeSeoItems(sql, HOME_SSR_LIMIT);
    const baseUrl = resolvePublicBaseUrl(c.env, c.req.url);
    injectedHtml = injectHomeSeoHtml(baseHtml, homeData, baseUrl);
    seoSucceeded = true;
  } catch (err) {
    console.warn('[fathom-worker] Dynamic Home SEO lookup failed for /:', err);
  }

  const cacheControl = isAuthenticatedReq
    ? 'private, no-store'
    : seoSucceeded
      ? 'no-store'
      : 'public, max-age=30';

  const response = new Response(injectedHtml, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': cacheControl,
      Vary: 'Authorization, Cookie',
      'X-Fathom-Cache': !edgeCache || !seoSucceeded ? 'BYPASS' : 'MISS',
      ...HTML_SECURITY_HEADERS,
    },
  });

  if (edgeCache && seoSucceeded) {
    await storeHtmlEdgeCache(c, edgeCache, cacheKey, response, HTML_EDGE_CACHE_CONTROL);
  }

  return response;
});

// Dynamic Weekly Top 10 SEO HTML (meta + ItemList JSON-LD + semantic pre-render)
// Versioned by current ASSETS index.html bundle hash so redeploys never serve stale JS chunks.
app.get('/weekly', async (c) => {
  if (!c.env.ASSETS) {
    return c.json(
      {
        error: 'NOT_FOUND',
        message: 'Static asset binding is not configured.',
      },
      404
    );
  }

  const baseHtmlRes = await c.env.ASSETS.fetch(new Request(new URL('/', c.req.url)));
  if (!baseHtmlRes.ok) {
    return baseHtmlRes;
  }

  const baseHtml = await baseHtmlRes.text();
  const isAuthenticatedReq = hasAuthCredentials(c.req.raw);
  const { edgeCache, cacheKey } = await resolveHtmlCache(
    c, isAuthenticatedReq, c.req.url, baseHtmlRes, baseHtml
  );

  const cachedResponse = await matchHtmlEdgeCache(edgeCache, cacheKey);
  if (cachedResponse) {
    return cachedResponse;
  }

  let injectedHtml = baseHtml;
  let seoSucceeded = false;
  try {
    const sql = getD1(c.env);
    const weekly = await queryWeeklyTop(
      sql,
      {
        days: 7,
        limit: 10,
        pack: c.req.query('pack'),
      },
      null
    );
    const baseUrl = resolvePublicBaseUrl(c.env, c.req.url);
    injectedHtml = injectWeeklySeoHtml(baseHtml, weekly, baseUrl);
    seoSucceeded = true;
  } catch (err) {
    console.warn('[fathom-worker] Dynamic Weekly SEO lookup failed for /weekly:', err);
  }

  const cacheControl = isAuthenticatedReq
    ? 'private, no-store'
    : seoSucceeded
      ? 'no-store'
      : 'public, max-age=30';

  const response = new Response(injectedHtml, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': cacheControl,
      Vary: 'Authorization, Cookie',
      'X-Fathom-Cache': !edgeCache || !seoSucceeded ? 'BYPASS' : 'MISS',
      ...HTML_SECURITY_HEADERS,
    },
  });

  if (edgeCache && seoSucceeded) {
    await storeHtmlEdgeCache(c, edgeCache, cacheKey, response, HTML_LONG_EDGE_CACHE_CONTROL);
  }

  return response;
});

// Dynamic Consumer-Friendly New Models Quick Guide SEO HTML (meta + ItemList JSON-LD + semantic pre-render)
// Versioned by current ASSETS index.html bundle hash so redeploys never serve stale JS chunks.
app.get('/models', async (c) => {
  if (!c.env.ASSETS) {
    return c.json(
      {
        error: 'NOT_FOUND',
        message: 'Static asset binding is not configured.',
      },
      404
    );
  }

  const baseHtmlRes = await c.env.ASSETS.fetch(new Request(new URL('/', c.req.url)));
  if (!baseHtmlRes.ok) {
    return baseHtmlRes;
  }

  const baseHtml = await baseHtmlRes.text();
  const isAuthenticatedReq = hasAuthCredentials(c.req.raw);
  const { edgeCache, cacheKey } = await resolveHtmlCache(
    c, isAuthenticatedReq, c.req.url, baseHtmlRes, baseHtml
  );

  const cachedResponse = await matchHtmlEdgeCache(edgeCache, cacheKey);
  if (cachedResponse) {
    return cachedResponse;
  }

  const { response: catalog, fromFallback } = await loadModelCatalog(c.env);
  const baseUrl = resolvePublicBaseUrl(c.env, c.req.url);
  const injectedHtml = injectModelsSeoHtml(baseHtml, catalog, baseUrl);

  const cacheControl = isAuthenticatedReq
    ? 'private, no-store'
    : fromFallback
      ? 'public, max-age=30'
      : 'no-store';

  const response = new Response(injectedHtml, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': cacheControl,
      Vary: 'Authorization, Cookie',
      'X-Fathom-Cache': !edgeCache || fromFallback ? 'BYPASS' : 'MISS',
      ...HTML_SECURITY_HEADERS,
    },
  });

  if (edgeCache && !fromFallback) {
    await storeHtmlEdgeCache(c, edgeCache, cacheKey, response, HTML_LONG_EDGE_CACHE_CONTROL);
  }

  return response;
});

// Dynamic Daily Digest SEO HTML (meta + CollectionPage/ItemList JSON-LD + semantic pre-render)
// Versioned by current ASSETS index.html bundle hash so redeploys never serve stale JS chunks.
app.get('/digest', async (c) => {
  if (!c.env.ASSETS) {
    return c.json(
      {
        error: 'NOT_FOUND',
        message: 'Static asset binding is not configured.',
      },
      404
    );
  }

  const baseHtmlRes = await c.env.ASSETS.fetch(new Request(new URL('/', c.req.url)));
  if (!baseHtmlRes.ok) {
    return baseHtmlRes;
  }

  const baseHtml = await baseHtmlRes.text();
  const isAuthenticatedReq = hasAuthCredentials(c.req.raw);
  const canonicalDigestUrl = new URL('/digest', c.req.url).toString();
  const { edgeCache, cacheKey } = await resolveHtmlCache(
    c, isAuthenticatedReq, canonicalDigestUrl, baseHtmlRes, baseHtml
  );

  const cachedResponse = await matchHtmlEdgeCache(edgeCache, cacheKey);
  if (cachedResponse) {
    return cachedResponse;
  }

  let injectedHtml = baseHtml;
  let seoSucceeded = false;
  try {
    const sql = getD1(c.env);
    const digests = await queryDigestSeoData(sql, DIGEST_SSR_LIMIT);
    const baseUrl = resolvePublicBaseUrl(c.env, c.req.url);
    injectedHtml = injectDigestSeoHtml(baseHtml, digests, baseUrl);
    seoSucceeded = true;
  } catch (err) {
    console.warn('[fathom-worker] Dynamic Digest SEO lookup failed for /digest:', err);
  }

  const cacheControl = isAuthenticatedReq
    ? 'private, no-store'
    : seoSucceeded
      ? 'no-store'
      : 'public, max-age=30';

  const response = new Response(injectedHtml, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': cacheControl,
      Vary: 'Authorization, Cookie',
      'X-Fathom-Cache': !edgeCache || !seoSucceeded ? 'BYPASS' : 'MISS',
      ...HTML_SECURITY_HEADERS,
    },
  });

  if (edgeCache && seoSucceeded) {
    await storeHtmlEdgeCache(c, edgeCache, cacheKey, response, HTML_LONG_EDGE_CACHE_CONTROL);
  }

  return response;
});

// Dynamic Sources Directory SEO HTML (meta + CollectionPage/ItemList JSON-LD + semantic pre-render)
// Versioned by current ASSETS index.html bundle hash so redeploys never serve stale JS chunks.
app.get('/sources', async (c) => {
  if (!c.env.ASSETS) {
    return c.json(
      {
        error: 'NOT_FOUND',
        message: 'Static asset binding is not configured.',
      },
      404
    );
  }

  const baseHtmlRes = await c.env.ASSETS.fetch(new Request(new URL('/', c.req.url)));
  if (!baseHtmlRes.ok) {
    return baseHtmlRes;
  }

  const baseHtml = await baseHtmlRes.text();
  const isAuthenticatedReq = hasAuthCredentials(c.req.raw);
  const canonicalSourcesUrl = new URL('/sources', c.req.url).toString();
  const { edgeCache, cacheKey } = await resolveHtmlCache(
    c, isAuthenticatedReq, canonicalSourcesUrl, baseHtmlRes, baseHtml
  );

  const cachedResponse = await matchHtmlEdgeCache(edgeCache, cacheKey);
  if (cachedResponse) {
    return cachedResponse;
  }

  let injectedHtml = baseHtml;
  let seoSucceeded = false;
  try {
    const sql = getD1(c.env);
    const sources = await querySourcesSeoData(sql, SOURCES_SSR_LIMIT);
    const baseUrl = resolvePublicBaseUrl(c.env, c.req.url);
    injectedHtml = injectSourcesSeoHtml(baseHtml, sources, baseUrl);
    seoSucceeded = true;
  } catch (err) {
    console.warn('[fathom-worker] Dynamic Sources SEO lookup failed for /sources:', err);
  }

  const cacheControl = isAuthenticatedReq
    ? 'private, no-store'
    : seoSucceeded
      ? 'no-store'
      : 'public, max-age=30';

  const response = new Response(injectedHtml, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': cacheControl,
      Vary: 'Authorization, Cookie',
      'X-Fathom-Cache': !edgeCache || !seoSucceeded ? 'BYPASS' : 'MISS',
      ...HTML_SECURITY_HEADERS,
    },
  });

  if (edgeCache && seoSucceeded) {
    await storeHtmlEdgeCache(c, edgeCache, cacheKey, response, HTML_LONG_EDGE_CACHE_CONTROL);
  }

  return response;
});

// Canonical 301 redirect for bare /items and /items/ paths back to home `/`
const redirectBareItemsToHome = () =>
  new Response(null, {
    status: 301,
    headers: {
      Location: '/',
      'Cache-Control': 'public, max-age=3600, s-maxage=86400',
      ...TEXT_SECURITY_HEADERS,
    },
  });

app.on(['GET', 'HEAD'], '/items', redirectBareItemsToHome);
app.on(['GET', 'HEAD'], '/items/', redirectBareItemsToHome);

// 只收录迁移时已核实的空闲旧号，指纹按 canonical_url 原始 UTF-8 字节计算。
type LegacyItemRedirect = readonly [targetId: number, urlSha256: string];
export const LEGACY_ITEM_REDIRECTS: ReadonlyMap<number, LegacyItemRedirect> = new Map([
  [124, [77, '3ae556345626a1af135da52e354526ddc98dc209626770850823bd25fdaa0925']],
  [157, [89, '69fbec9981f84b435a9deadb2f44143e2e52e655849d0255056557c8b934cbaf']],
  [260, [61, '5cc41335d9b90895027decf99700d73ed9d2831495a6e0e31e352c54d3220cfe']],
  [261, [31, '4e4027f73fb45fbd5f186cabe0adb31d89893153c9a282d98d27a660da1deb9d']],
  [268, [27, 'dcc51d121573e6a9e96d6e3f63cfb4aea485900eb3c404896b4e0e3b6405a68d']],
  [273, [110, '7cbcf3136252aa225380ac4e5cf7f2488eec12691c39a4df347563009f60f81e']],
  [276, [28, '5267a8a9965b2917c3d1e41dd23e71157646a7962c25e75ed8d8c839f4cd7346']],
  [285, [64, 'd06b63846d7a54293de8a82c7f10b26883452308529ebba61c2b9d9bd71aceda']],
  [308, [78, '1922d9d520f9ceba156c8955a8a60040d5e2afc0876ccc29f015a1849842ed78']],
  [309, [102, '03a93e25380255fd32e8b3ef17b2af30d8fa27966c5092852cd46a8e3fe39337']],
  [315, [83, 'a5e43b1572bfaf36e2648a8679bb6d6c1304267e28a5add3ce5a3d2947a21312']],
  [324, [82, '13d96f6971fff698ebc53296b5f40ff14d755c304dc9f7e1b703b58e032f85a9']],
  [326, [18, 'ac7fc762e340cf363a551aaad637aba02dafd3f1545c475c58ddff7d0b6f615e']],
  [369, [19, '0b22ca37fd3884c923ac214e3cf2efde652c9f3083c83a4b7ec3e12802fdbd51']],
  [407, [4, 'd6c04b6931fe925ac7165cf7a5e0124af4d0d95d31222aa3942bcbe7af6a11a1']],
  [459, [3, '05196ec7145b12b92c842e69b2fbbd04ba0e13847d77a9df23cfeec2e6596392']],
  [508, [104, '00e1094b39c9bd7db4d5a179b1d56173f85c915075057fd3cc64bfbb9b735b11']],
  [559, [41, '5db6dc603d48729507a4d2e9cc6ca4f9f6939d86b831f3c9af0c83a73b131819']],
  [853, [30, '8b3f4385e5941a15f758b2d84e9c2fd42e545719375e99a196c1e4f972892f5a']],
  [1082, [95, 'f840e500fe6ff0f174bd487f8b51bb422cfd5b1aef536a76df1d46b4213f3e64']],
  [1132, [20, '31b15211a72c299a3e20a60cf9649f046539178dd16240029ee48d0f5fe6e69d']],
  [1294, [75, '4cebee8e00bfdb0d777c3d233e5e45cf1edb306e3a08ed9decd6c5e5e63e66c5']],
  [1310, [108, '678a1dbb537494b10e9536b5e44a16cad037cc7d693f55133d9c022cff0dbfc2']],
  [1328, [12, '426d0015ac9915237d670771b8358e1381d0be7482963a410ca2abd077a2e9fd']],
  [1357, [51, '4259f931d6d0b1220ee183fe798a3d53f41bd47e5307596adaa78a1dcad084d4']],
  [1440, [65, '259b49d0f833a9c134c3d34eacbedcbdf0391daaeeaab70e79bdcef26b42dbb0']],
  [1530, [74, '04f365e3534c7676b173e6b251e1b6d4b1f351ed1e25d357448ca31fe687eb23']],
  [1557, [26, '5fa8ed454b1399f2c002042ea54b518733df59c4988dd95a9e3f43265bee9457']],
  [1593, [33, '820179cedc73c6960c32dceeeead0213742e6cc1cbc9ebdfafd0e0f1a0f1f789']],
  [1621, [76, '69748ed582278ac19b50f77da7481342db8340b5dcbeb1b8a9289c3c9e085552']],
  [1655, [48, 'fb12ccf47eab03c6ed1a608747170f16bd256db865418c7cb463d6c57dfb74b1']],
  [1673, [84, '2c802c4c70e69d955f5ef99713964ecf56d89dc04aa0dc4a3d187cd0618b5930']],
  [1772, [50, '8685b2ba77c31eda1341d23cad9e45e234e686ced4c5fff5866db95f014a7788']],
  [1926, [42, '101760f18991cee508bc0fd447f31773d6bbca2b37ec0a996ece0310e1e6af6b']],
  [2048, [1, 'be8df0964f9bf43cee141e8db504ecc61e89802ec8a9907e9bb4f60008f35d33']],
  [2097, [13, '67626c11204e8ab4f9dea6b14845afa606a4e6a87b259e3358b0e833a76e48a5']],
  [2098, [14, '52890464b930b8e67fe19c59a1fa2cc44da6553cc815283b74f3861ec4517c8c']],
  [2127, [47, 'eb973781eaccfab945dcf5dfa19f5450fa7f69144233da610e5c6923f0d47c66']],
  [2239, [11, '405742c61e44c0a92470f34c5a546b76f8721ac0a55914d2845d359b0e8a99e0']],
  [2269, [109, '41f69273b0f052fc3017e551b4cf4407a6bb0c4222a50f7ecb33459ef901c0a2']],
  [2274, [71, '19e5bf25f88546e50c3f756db153a75db2e5425d30f7e0ffda7df64334ee9e84']],
  [2275, [45, '485b3725f878d0a2ea3e616c21dc54c943f5e826eea4820477d087db0ee87d58']],
  [2276, [103, 'bcb138e2775990be6991134609da10ff5fd28a9a6e2fe1ffd80cf02ee21f8f94']],
  [2411, [72, '52cf3ca1129d8ab5cff8560869f786042053fd14dd9d65cd507d1e00c4367302']],
  [2474, [44, '4fab33da78714cc20d4d123fce384cd72a33a76d263d67cd14414a13e7cb4e74']],
  [2517, [46, '08aea7ba9a78806882193d243a66e0c875d08dc8f113d68987108361703edcd5']],
  [2758, [32, 'c50be22723c3b556bcd6a19a80e0422b1140d2316241c47dceb46f2dfa626f47']],
  [2810, [90, 'ed62d92017d769f7e1531181a6493b06ee17a45e07ef750ed72ee2f3f22a3114']],
  [2917, [94, '14abc07a730e5b2bb486ba14e5fc771e4ca00b944514047e3d01811855d2356f']],
  [3232, [101, 'ec7ba34467225292d5006ed82f435c0d304bac13ae61df0a8276502b53c8f0af']],
]);

// Dynamic per-item Open Graph, JSON-LD & semantic pre-render for GET /items/:id
// Returns real HTTP 404 (noindex, follow + semantic nav) for invalid, missing, or skip items.
// Versioned by current ASSETS index.html bundle hash so redeploys never serve stale JS chunks.
app.get('/items/:id', async (c) => {
  if (!c.env.ASSETS) {
    return c.json(
      {
        error: 'NOT_FOUND',
        message: 'Static asset binding is not configured.',
      },
      404
    );
  }

  const isAuthenticatedReq = hasAuthCredentials(c.req.raw);
  const itemId = parsePositiveItemId(c.req.param('id'));
  if (itemId === null) {
    const baseHtmlRes = await c.env.ASSETS.fetch(new Request(new URL('/', c.req.url)));
    const baseHtml = baseHtmlRes.ok ? await baseHtmlRes.text() : '';
    const notFoundHtml = injectNotFoundSeoHtml(baseHtml, 'invalid_id');
    return new Response(notFoundHtml, {
      status: 404,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': isAuthenticatedReq ? 'private, no-store' : 'no-store',
        Vary: 'Authorization, Cookie',
        'X-Fathom-Cache': 'BYPASS',
        ...HTML_SECURITY_HEADERS,
      },
    });
  }

  const baseHtmlRes = await c.env.ASSETS.fetch(new Request(new URL('/', c.req.url)));
  if (!baseHtmlRes.ok) {
    return baseHtmlRes;
  }

  const legacy = LEGACY_ITEM_REDIRECTS.get(itemId);
  if (legacy && c.env.DB && new URL(c.req.url).pathname === `/items/${itemId}`) {
    const [targetId, expectedHash] = legacy;
    // 同次读取先排除任何占用旧号的记录（包括 skip）。不能确认时沿用原网页逻辑。
    const target = await d1First<{ canonical_url: string; verdict: string }>(
      c.env.DB,
      `SELECT i.canonical_url, a.verdict
       FROM items i JOIN item_analyses a ON a.item_id = i.id
       WHERE i.id = ? AND NOT EXISTS (SELECT 1 FROM items WHERE id = ?)`,
      [targetId, itemId]
    ).catch(() => null);
    const verdict = target?.verdict.trim().toLowerCase();
    if (target && verdict && verdict !== 'skip') {
      const bytes = new TextEncoder().encode(target.canonical_url);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
      if (hash === expectedHash) {
        return new Response(null, {
          status: 301,
          headers: {
            Location: `/items/${targetId}`,
            'Cache-Control': isAuthenticatedReq ? 'private, no-store' : 'no-store',
            Vary: 'Authorization, Cookie',
            'X-Fathom-Cache': 'BYPASS',
            ...HTML_SECURITY_HEADERS,
          },
        });
      }
    }
  }

  const baseHtml = await baseHtmlRes.text();
  const canonicalItemUrl = new URL(`/items/${itemId}`, c.req.url).toString();
  const htmlCache = await resolveHtmlCache(
    c, isAuthenticatedReq, canonicalItemUrl, baseHtmlRes, baseHtml
  );
  const { edgeCache, cacheKey } = htmlCache;

  const cachedResponse = await matchHtmlEdgeCache(edgeCache, cacheKey);
  if (cachedResponse) {
    return cachedResponse;
  }

  let item: ItemOgRecord | null = null;
  let dbFailed = false;
  let complete = false;
  try {
    const sql = getD1(c.env);
    item = await queryItemForOg(sql, itemId);
    if (item && allowDetailExtras(c.req.raw)) {
      const [related, resonance] = await Promise.allSettled([
        queryRelatedItemsForSeo(sql, item.id, item.packCode, ITEM_RELATED_SSR_LIMIT, htmlCache),
        queryItemResonanceForSeo(sql, item),
      ]);
      if (related.status === 'fulfilled') item.relatedItems = related.value;
      if (resonance.status === 'fulfilled') item.resonance = resonance.value;
      complete = related.status === 'fulfilled' && resonance.status === 'fulfilled';
    }
  } catch (err) {
    if (isD1DailyLimitError(err)) {
      return new Response('文章暂时无法读取，请稍后重试。', {
        status: 503,
        headers: {
          'Cache-Control': isAuthenticatedReq ? 'private, no-store' : 'no-store',
          'X-Fathom-Cache': 'BYPASS',
          'Retry-After': String(D1_QUOTA_RETRY_SECONDS),
          Vary: 'Authorization, Cookie',
          ...HTML_SECURITY_HEADERS,
        },
      });
    }
    dbFailed = true;
    console.warn(`[fathom-worker] Dynamic OG lookup failed for /items/${itemId}:`, err);
  }

  if (!dbFailed && !item) {
    const notFoundHtml = injectNotFoundSeoHtml(baseHtml, 'not_found');
    return new Response(notFoundHtml, {
      status: 404,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': isAuthenticatedReq ? 'private, no-store' : 'no-store',
        Vary: 'Authorization, Cookie',
        'X-Fathom-Cache': 'BYPASS',
        ...HTML_SECURITY_HEADERS,
      },
    });
  }

  if (dbFailed || !item) {
    return new Response(baseHtml, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': isAuthenticatedReq ? 'private, no-store' : 'public, max-age=30',
        Vary: 'Authorization, Cookie',
        'X-Fathom-Cache': 'BYPASS',
        ...HTML_SECURITY_HEADERS,
      },
    });
  }

  const baseUrl = resolvePublicBaseUrl(c.env, c.req.url);
  const injectedHtml = injectItemOgTags(baseHtml, item, baseUrl);
  const cacheControl = isAuthenticatedReq ? 'private, no-store' : 'no-store';

  const response = new Response(injectedHtml, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': cacheControl,
      Vary: 'Authorization, Cookie',
      'X-Fathom-Cache': edgeCache && complete ? 'MISS' : 'BYPASS',
      ...HTML_SECURITY_HEADERS,
    },
  });

  if (edgeCache && complete) {
    await storeHtmlEdgeCache(c, edgeCache, cacheKey, response, HTML_EDGE_CACHE_CONTROL);
  }

  return response;
});

// Serve IndexNow domain verification key file for both default key and custom env.INDEXNOW_KEY
app.get('/:keyFile{[a-zA-Z0-9-]+\\.txt}', async (c, next) => {
  const activeKey = resolveIndexNowKey(c.env);
  if (activeKey && c.req.param('keyFile') === `${activeKey}.txt`) {
    return new Response(activeKey, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
        ...TEXT_SECURITY_HEADERS,
      },
    });
  }
  return next();
});

// Serve static SPA assets & /mascot/* from Workers Static Assets binding
app.all('*', async (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.json(
    {
      error: 'NOT_FOUND',
      message: 'Static asset binding is not configured.',
    },
    404
  );
});

export const MAIN_FETCH_CRON = '0 * * * *';
export const DAILY_MODELS_REFRESH_CRON = '10 1 * * *';

export function shouldRunScheduledCleanup(scheduledTimeMs: number): boolean {
  const date = new Date(scheduledTimeMs);
  if (Number.isNaN(date.getTime())) {
    return false;
  }
  return date.getUTCHours() === 3 && date.getUTCMinutes() === 0;
}

export default {
  fetch: app.fetch,
  async scheduled(
    controller: ScheduledController,
    env: WorkerEnv,
    ctx: ExecutionContext
  ): Promise<void> {
    const scheduledTime = controller?.scheduledTime ?? Date.now();
    // 失败直接反馈给调度器。只允许流水线按额度和退避重试，避免整轮重复消耗。
    controller.noRetry?.();
    ctx.waitUntil((async () => {
      const finalBatch: D1Statement[] = [];
      const states: {
        task: TaskStatus['task'];
        status: 'ok' | 'partial' | 'error';
        failures?: number;
        issue?: string;
        runId?: string;
      }[] = [];
      if (controller.cron === DAILY_MODELS_REFRESH_CRON) {
        try {
          const summary = await runDailyModelsRefresh(env, {
            nowMs: scheduledTime,
            trigger: 'cron',
            llmTimeoutMs: CRON_LLM_TIMEOUT_MS,
          });
          if (summary.status === 'ok') {
            await purgeModelsEdgeCache({
              assets: env.ASSETS,
              origins: [resolvePublicBaseUrl(env, DEFAULT_PUBLIC_BASE_URL)],
            });
          }
          states.push({
            task: 'models',
            status: summary.status === 'skipped' ? 'error' : summary.status,
            failures: summary.errors.length,
          });
        } catch {
          states.push({ task: 'models', status: 'error' });
        }
      } else {
        const cleanupDue = shouldRunScheduledCleanup(scheduledTime);
        // 为最终状态批处理和当天的清理保留额度。
        let initialSubrequests = cleanupDue ? 2 : 1;
        try {
          const digest = await ensureDailyDigest(env, { nowMs: scheduledTime, push: false });
          initialSubrequests += digest.generated ? 5 : digest.reason === 'already_exists' ? 1 : 2;
          states.push({ task: 'digest', status: 'ok' });
        } catch {
          initialSubrequests += 5;
          states.push({ task: 'digest', status: 'error' });
        }

        // 队列认领和提交各预留一次，提交结果与任务状态共用最后一次批处理。
        const target = resolveIndexNowTarget(env);
        const indexNowHost = 'base' in target ? target.base.host : undefined;
        if (indexNowHost) initialSubrequests += 2;
        const runId = crypto.randomUUID();
        const maxNewItems = resolveCronMaxNewItems(env);
        const budget = new SubrequestBudget(DEFAULT_CRON_SUBREQUEST_LIMIT, initialSubrequests);
        const hourly: typeof states[number] = { task: 'hourly', runId, status: 'error' };
        let allowHeal = false;
        try {
          const summary = await runFetchCycle(env, {
            scheduledTime,
            runId,
            indexNowHost,
            batchSize: resolveCronBatchSize(env),
            maxNewItems,
            subrequestLimit: DEFAULT_CRON_SUBREQUEST_LIMIT,
            initialSubrequests,
            budget,
          });
          allowHeal = !summary.alreadyRunning && !summary.errors.length &&
            summary.itemsDiscovered + (summary.retries ?? 0) < maxNewItems;
          hourly.status = summary.status ?? (summary.alreadyRunning || summary.errors.length ? 'partial' : 'ok');
          hourly.issue = summary.issue;
          hourly.failures = summary.errors.length;
        } catch {
          hourly.failures = 1;
        }
        states.push(hourly);

        if (allowHeal) {
          try {
            const result = await healTopRecentBilingualGaps(
              getD1(env), env, budget, DEFAULT_SELF_HEAL_MAX_ITEMS
            );
            if (result !== null) {
              states.push({ task: 'selfHeal', status: result.healed === result.checked ? 'ok' : 'partial' });
            }
          } catch {
            states.push({ task: 'selfHeal', status: 'partial' });
          }
        }
        if (cleanupDue) {
          try {
            await cleanupOldSkipNoise(env);
            states.push({ task: 'cleanup', status: 'ok' });
          } catch {
            states.push({ task: 'cleanup', status: 'error' });
          }
        }
        // 紧邻最终批处理发送，缩短外部响应与确认之间的间隔。
        if (indexNowHost) {
          try {
            await submitQueuedIndexNow(env, null, { finalBatch });
          } catch {
            // 内部队列故障随下一轮调度恢复，不覆盖最近一次真实的外部提交结果。
            hourly.status = 'error';
            hourly.issue = 'queue';
            hourly.failures = (hourly.failures ?? 0) + 1;
          }
        }
      }

      const updatedAt = nowIso();
      const alerts = states.filter(state => state.status !== 'ok');
      if (alerts.length) console.warn('[fathom-worker] 定时任务告警', alerts);
      try {
        finalBatch.push(...states.map(({ task, status, failures, issue, runId }) => ({
          sql: `INSERT INTO task_status (task, status, updated_at, last_success_at, failures, issue, run_id)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(task) DO UPDATE SET status = excluded.status,
                  updated_at = excluded.updated_at, failures = excluded.failures,
                  issue = excluded.issue, run_id = excluded.run_id,
                  last_success_at = COALESCE(excluded.last_success_at, task_status.last_success_at)`,
          params: [task, status, updatedAt, status === 'ok' ? updatedAt : null,
            failures ?? (status === 'ok' ? 0 : 1), issue ?? null, runId ?? null],
        })));
        await d1Batch(getD1(env), finalBatch);
      } catch {
        throw new Error('定时任务状态写入失败');
      }
      if (alerts.some(state => state.status === 'error')) {
        throw new Error('定时任务失败，请检查信源管理页');
      }
    })());
  },
};
