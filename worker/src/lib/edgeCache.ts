import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../types';

export interface EdgeCachePolicy {
  maxAge: number;
  sMaxAge: number;
  swr: number;
}

const AUTH_COOKIE_PATTERN = /(?:^|;\s*)(?:fathom_session|fathom_token|token)=/i;
const NUMERIC_ITEM_PATH_PATTERN = /^\/api\/items\/\d+$/;
const NUMERIC_SSR_ITEM_PATH_PATTERN = /^\/items\/\d+$/;

export const MAX_CACHEABLE_SEARCH_QUERY_LENGTH = 80;
export const ITEMS_SEARCH_CACHE_POLICY: EdgeCachePolicy = {
  maxAge: 60,
  sMaxAge: 600,
  swr: 1800,
};

export const HEALTH_CACHE_POLICY: EdgeCachePolicy = {
  maxAge: 60,
  sMaxAge: 1800,
  swr: 3600,
};

export const HTML_SHORT_CACHE_POLICY: EdgeCachePolicy = {
  maxAge: 300,
  sMaxAge: 1800,
  swr: 3600,
};

export const HTML_LONG_CACHE_POLICY: EdgeCachePolicy = {
  maxAge: 300,
  sMaxAge: 3600,
  swr: 7200,
};

export function isTruthyQueryFlag(value: string | null | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

const NEVER_CACHE_PREFIXES = ['/api/auth', '/api/library', '/api/webhooks'];

function normalizePathname(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith('/')) {
    return pathname.slice(0, -1);
  }
  return pathname;
}

export function hasAuthCredentials(req: Request): boolean {
  const authHeader = req.headers.get('Authorization');
  if (authHeader && authHeader.trim().length > 0) {
    return true;
  }
  const cookieHeader = req.headers.get('Cookie');
  if (cookieHeader && AUTH_COOKIE_PATTERN.test(cookieHeader)) {
    return true;
  }
  return false;
}

export function resolveCachePolicy(
  pathname: string,
  searchParams?: URLSearchParams
): EdgeCachePolicy | null {
  const path = normalizePathname(pathname);

  for (const prefix of NEVER_CACHE_PREFIXES) {
    if (path === prefix || path.startsWith(`${prefix}/`)) {
      return null;
    }
  }

  if (path === '/api/health') {
    if (
      searchParams &&
      (isTruthyQueryFlag(searchParams.get('live')) ||
        isTruthyQueryFlag(searchParams.get('db')) ||
        isTruthyQueryFlag(searchParams.get('lite')))
    ) {
      return null;
    }
    return HEALTH_CACHE_POLICY;
  }

  if (path === '/api/items') {
    if (searchParams && searchParams.has('q')) {
      const trimmedQ = (searchParams.get('q') ?? '').trim();
      if (trimmedQ.length > MAX_CACHEABLE_SEARCH_QUERY_LENGTH) {
        return null;
      }
      if (trimmedQ.length >= 1) {
        return ITEMS_SEARCH_CACHE_POLICY;
      }
    }
    return { maxAge: 60, sMaxAge: 1800, swr: 3600 };
  }
  if (NUMERIC_ITEM_PATH_PATTERN.test(path)) {
    return { maxAge: 60, sMaxAge: 1800, swr: 3600 };
  }
  if (path === '/api/stats/summary') {
    return { maxAge: 60, sMaxAge: 1800, swr: 3600 };
  }
  if (path === '/api/stats/tags') {
    return { maxAge: 120, sMaxAge: 3600, swr: 7200 };
  }
  if (path === '/api/sources') {
    return { maxAge: 120, sMaxAge: 3600, swr: 7200 };
  }
  if (path === '/api/packs') {
    return { maxAge: 300, sMaxAge: 3600, swr: 7200 };
  }
  if (path === '/api/digests' || path === '/api/digests/weekly') {
    return { maxAge: 60, sMaxAge: 3600, swr: 7200 };
  }
  if (path === '/api/models') {
    if (searchParams && searchParams.has('q')) {
      const trimmedQ = (searchParams.get('q') ?? '').trim();
      if (trimmedQ.length > MAX_CACHEABLE_SEARCH_QUERY_LENGTH) {
        return null;
      }
    }
    return { maxAge: 300, sMaxAge: 3600, swr: 7200 };
  }
  if (path === '/api/feed.xml') {
    return { maxAge: 300, sMaxAge: 1800, swr: 3600 };
  }
  if (path === '/sitemap.xml' || path === '/llms.txt') {
    return { maxAge: 600, sMaxAge: 3600, swr: 7200 };
  }
  if (path === '/' || NUMERIC_SSR_ITEM_PATH_PATTERN.test(path)) {
    return HTML_SHORT_CACHE_POLICY;
  }
  if (
    path === '/weekly' ||
    path === '/models' ||
    path === '/digest' ||
    path === '/sources'
  ) {
    return HTML_LONG_CACHE_POLICY;
  }

  return null;
}

export function buildCanonicalCacheKey(rawUrl: string): Request {
  const url = new URL(rawUrl);
  url.pathname = normalizePathname(url.pathname);
  url.hash = '';

  const normalizedEntries: Array<[string, string]> = [];
  for (const [key, rawValue] of url.searchParams.entries()) {
    if (key === 'q') {
      const normalizedQ = rawValue.trim().toLowerCase();
      if (normalizedQ.length > 0) {
        normalizedEntries.push([key, normalizedQ]);
      }
      continue;
    }
    normalizedEntries.push([key, rawValue]);
  }

  normalizedEntries.sort(([k1, v1], [k2, v2]) => {
    if (k1 < k2) return -1;
    if (k1 > k2) return 1;
    if (v1 < v2) return -1;
    if (v1 > v2) return 1;
    return 0;
  });

  const sortedParams = new URLSearchParams();
  for (const [key, value] of normalizedEntries) {
    sortedParams.append(key, value);
  }
  const qs = sortedParams.toString();
  url.search = qs ? `?${qs}` : '';

  return new Request(url.toString(), { method: 'GET' });
}

export function formatCacheControl(policy: EdgeCachePolicy): string {
  return `public, max-age=${policy.maxAge}, s-maxage=${policy.sMaxAge}, stale-while-revalidate=${policy.swr}`;
}

export function getDefaultEdgeCache(): Cache | null {
  if (typeof caches === 'undefined' || !caches) {
    return null;
  }
  const cfCaches = caches as unknown as { default?: Cache };
  return cfCaches.default ?? null;
}

export function buildAssetVersionedCacheKey(
  reqUrl: string,
  baseHtmlRes: Response,
  baseHtml: string
): Request {
  const assetFingerprint =
    baseHtmlRes.headers.get('etag')?.replace(/[^a-zA-Z0-9._-]/g, '') ||
    baseHtml.match(/\/assets\/index-[a-zA-Z0-9_-]+\.js/)?.[0] ||
    'default';

  const canonicalReq = buildCanonicalCacheKey(reqUrl);
  const versionedUrl = new URL(canonicalReq.url);
  versionedUrl.searchParams.set('__asset', assetFingerprint);
  return new Request(versionedUrl.toString(), { method: 'GET' });
}

export const MODELS_CACHE_VERSION_PATH = '/__internal/models-cache-version';
export const DEFAULT_MODELS_CACHE_VERSION = '0';
const MODELS_CACHE_VERSION_TTL_SECONDS = 86_400;

function buildModelsCacheVersionKey(origin: string): Request {
  return new Request(`${origin}${MODELS_CACHE_VERSION_PATH}`, { method: 'GET' });
}

export async function readModelsCacheVersion(
  edgeCache: Cache | null,
  origin: string
): Promise<string> {
  if (!edgeCache) {
    return DEFAULT_MODELS_CACHE_VERSION;
  }
  try {
    const cached = await edgeCache.match(buildModelsCacheVersionKey(origin));
    if (!cached) {
      return DEFAULT_MODELS_CACHE_VERSION;
    }
    const version = (await cached.text()).trim();
    return version || DEFAULT_MODELS_CACHE_VERSION;
  } catch {
    return DEFAULT_MODELS_CACHE_VERSION;
  }
}

async function buildModelsVersionedCacheKey(
  edgeCache: Cache | null,
  rawUrl: string
): Promise<Request> {
  const parsed = new URL(rawUrl);
  // Remove any caller-supplied __mv before canonical sorting so parameter ordering stays deterministic.
  parsed.searchParams.delete('__mv');
  const canonicalReq = buildCanonicalCacheKey(parsed.toString());
  const url = new URL(canonicalReq.url);
  const version = await readModelsCacheVersion(edgeCache, url.origin);
  url.searchParams.set('__mv', version);
  return new Request(url.toString(), { method: 'GET' });
}

export interface PurgeModelsEdgeCacheOptions {
  assets?: Fetcher;
  origins: readonly string[];
}

export async function purgeModelsEdgeCache(
  options: PurgeModelsEdgeCacheOptions
): Promise<string[]> {
  const edgeCache = getDefaultEdgeCache();
  if (!edgeCache) {
    return [];
  }
  const canDelete = typeof edgeCache.delete === 'function';
  const canPut = typeof edgeCache.put === 'function';
  if (!canDelete && !canPut) {
    return [];
  }

  const normalizedOrigins = Array.from(
    new Set(
      options.origins
        .map((raw) => {
          try {
            return new URL(raw).origin;
          } catch {
            return '';
          }
        })
        .filter(Boolean)
    )
  );
  if (normalizedOrigins.length === 0) {
    return [];
  }

  const nextVersion = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const keysToDelete = new Map<string, Request>();
  const addDeleteKey = (req: Request) => {
    keysToDelete.set(req.url, req);
  };
  const purged: string[] = [];

  for (const origin of normalizedOrigins) {
    // Rotate the /api/models cache generation sentinel so every arbitrary query variant
    // (?q=..., ?category=..., combinations) misses immediately without enumerating keys.
    if (canPut) {
      const versionKey = buildModelsCacheVersionKey(origin);
      try {
        await edgeCache.put(
          versionKey,
          new Response(nextVersion, {
            status: 200,
            headers: {
              'Content-Type': 'text/plain; charset=utf-8',
              'Cache-Control': `public, max-age=${MODELS_CACHE_VERSION_TTL_SECONDS}, s-maxage=${MODELS_CACHE_VERSION_TTL_SECONDS}`,
            },
          })
        );
        purged.push(versionKey.url);
      } catch {
        // Best-effort version rotation; never fail refresh
      }
    }

    if (!canDelete) {
      continue;
    }

    addDeleteKey(buildCanonicalCacheKey(`${origin}/api/models`));
    addDeleteKey(buildCanonicalCacheKey(`${origin}/models`));
    addDeleteKey(buildCanonicalCacheKey(`${origin}/sitemap.xml`));

    if (options.assets && typeof options.assets.fetch === 'function') {
      try {
        const baseHtmlRes = await options.assets.fetch(new Request(`${origin}/`));
        if (baseHtmlRes.ok) {
          const baseHtml = await baseHtmlRes.text();
          addDeleteKey(buildAssetVersionedCacheKey(`${origin}/models`, baseHtmlRes, baseHtml));
        }
      } catch {
        // Best-effort asset-versioned /models HTML cache eviction
      }
    }
  }

  if (canDelete) {
    await Promise.all(
      Array.from(keysToDelete.values()).map(async (key) => {
        try {
          const deleted = await edgeCache.delete(key);
          if (deleted) {
            purged.push(key.url);
          }
        } catch {
          // Best-effort cache eviction; never fail refresh
        }
      })
    );
  }
  return purged;
}

export const edgeCacheMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.req.method !== 'GET') {
    await next();
    return;
  }

  // STRICT auth bypass: authenticated GET requests never read or write caches.default
  if (hasAuthCredentials(c.req.raw)) {
    await next();
    c.header('Cache-Control', 'private, no-store');
    c.header('X-Fathom-Cache', 'BYPASS');
    return;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(c.req.url);
  } catch {
    await next();
    return;
  }

  const pathname = parsedUrl.pathname;
  const policy = resolveCachePolicy(pathname, parsedUrl.searchParams);
  if (!policy) {
    await next();
    return;
  }

  const edgeCache = getDefaultEdgeCache();
  const normalizedPath = normalizePathname(pathname);
  const cacheKey =
    normalizedPath === '/api/models'
      ? await buildModelsVersionedCacheKey(edgeCache, c.req.url)
      : buildCanonicalCacheKey(c.req.url);

  if (edgeCache) {
    try {
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        const headers = new Headers(cached.headers);
        headers.set('X-Fathom-Cache', 'HIT');
        if (!headers.get('Vary')) {
          headers.set('Vary', 'Authorization, Cookie');
        }
        if (normalizedPath === '/sitemap.xml' || normalizedPath === '/llms.txt') {
          if (!headers.has('X-Content-Type-Options')) {
            headers.set('X-Content-Type-Options', 'nosniff');
          }
          if (!headers.has('Referrer-Policy')) {
            headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
          }
        }
        return new Response(cached.body, {
          status: cached.status,
          statusText: cached.statusText,
          headers,
        });
      }
    } catch {
      // Fall through to origin handler if Cache API lookup transiently fails
    }
  }

  await next();

  if (c.res.status !== 200) {
    return;
  }

  if (c.res.headers.get('X-Fathom-Skip-Cache') === '1') {
    const headers = new Headers(c.res.headers);
    headers.delete('X-Fathom-Skip-Cache');
    headers.set('X-Fathom-Cache', 'BYPASS');
    try {
      c.res.headers.delete('X-Fathom-Skip-Cache');
    } catch {
      // Ignore if response headers are immutable
    }
    c.res = new Response(c.res.body, {
      status: c.res.status,
      statusText: c.res.statusText,
      headers,
    });
    return;
  }

  const cacheControl = formatCacheControl(policy);
  c.header('Cache-Control', cacheControl);
  c.header('Vary', 'Authorization, Cookie');
  c.header('X-Fathom-Cache', 'MISS');

  if (edgeCache) {
    // Store a clean copy without Set-Cookie or origin-specific CORS headers
    const cloned = c.res.clone();
    const cacheHeaders = new Headers(cloned.headers);
    cacheHeaders.delete('Set-Cookie');
    cacheHeaders.delete('Access-Control-Allow-Origin');
    cacheHeaders.delete('Access-Control-Allow-Credentials');
    cacheHeaders.delete('Access-Control-Expose-Headers');

    const toStore = new Response(cloned.body, {
      status: cloned.status,
      statusText: cloned.statusText,
      headers: cacheHeaders,
    });

    const putPromise = Promise.resolve(edgeCache.put(cacheKey, toStore)).catch(() => {
      // Best-effort cache write; never fail the request
    });

    let scheduled = false;
    try {
      const ctx = c.executionCtx;
      if (ctx && typeof ctx.waitUntil === 'function') {
        ctx.waitUntil(putPromise);
        scheduled = true;
      }
    } catch {
      // executionCtx is unavailable in direct unit test invocations
    }

    if (!scheduled) {
      await putPromise;
    }
  }
};
