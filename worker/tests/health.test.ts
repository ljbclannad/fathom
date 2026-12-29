import { afterEach, describe, expect, it, vi } from 'vitest';
import { signJwt } from '../src/auth';
import * as db from '../src/db';
import type { SqlClient } from '../src/db';
import { app } from '../src/index';
import { healthRoutes } from '../src/routes/health';
import type { HealthStatus, WorkerEnv } from '../src/types';

function createTestEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ASSETS: { fetch: vi.fn(async () => new Response('ok')) } as unknown as Fetcher,
    DATABASE_URL: 'postgresql://user:pass@localhost/neondb',
    FATHOM_AUTH_JWT_SECRET: 'test-jwt-secret-with-at-least-32-chars!',
    FATHOM_LLM_API_KEY: 'test-llm-key',
    FATHOM_LLM_MODEL: 'deepseek-chat',
    ...overrides,
  };
}

function createMockEdgeCache() {
  const store = new Map<string, Response>();
  const match = vi.fn(async (req: RequestInfo | URL) => {
    const key = typeof req === 'string' ? req : req instanceof URL ? req.toString() : req.url;
    const hit = store.get(key);
    return hit ? hit.clone() : undefined;
  });
  const put = vi.fn(async (req: RequestInfo | URL, res: Response) => {
    const key = typeof req === 'string' ? req : req instanceof URL ? req.toString() : req.url;
    store.set(key, res.clone());
  });
  return { store, match, put, cache: { match, put } as unknown as Cache };
}

function createHealthySql(schemaVersion = '9') {
  const taggedSql = vi.fn(async (strings: TemplateStringsArray) => {
    const text = strings.join(' ');
    if (text.includes('SELECT 1 AS ok')) {
      return [{ ok: 1 }];
    }
    if (text.includes('flyway_schema_history')) {
      return [{ version: schemaVersion }];
    }
    return [];
  });
  return {
    taggedSql,
    sql: Object.assign(taggedSql, { query: vi.fn(async () => []) }) as unknown as SqlClient,
  };
}

describe('GET /api/health caching, live bypass, lite zero-SQL mode, and DEGRADED non-caching', () => {
  const originalCachesDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'caches');

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalCachesDescriptor) {
      Object.defineProperty(globalThis, 'caches', originalCachesDescriptor);
    } else {
      delete (globalThis as Record<string, unknown>).caches;
    }
  });

  it('caches healthy UP response (MISS -> HIT with 0 extra SQL) and preserves backward-compatible JSON shape', async () => {
    const mockCache = createMockEdgeCache();
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: { default: mockCache.cache },
    });

    const { taggedSql, sql } = createHealthySql('9');
    vi.spyOn(db, 'getSql').mockReturnValue(sql);
    const env = createTestEnv();

    const res1 = await app.fetch(new Request('https://radar.manbangbang.com/api/health'), env);
    expect(res1.status).toBe(200);
    expect(res1.headers.get('X-Fathom-Cache')).toBe('MISS');
    expect(res1.headers.get('Cache-Control')).toBe(
      'public, max-age=60, s-maxage=1800, stale-while-revalidate=3600'
    );
    expect(res1.headers.get('Vary')).toContain('Authorization');
    expect(res1.headers.get('Vary')).toContain('Cookie');

    const body1 = (await res1.json()) as HealthStatus;
    expect(body1).toMatchObject({
      status: 'UP',
      database: 'connected',
      schemaVersion: '9',
      llmMode: 'deepseek-chat',
      storageBackend: 'cloudflare-workers-neon',
      pipelineRunning: false,
      virtualThread: false,
    });
    expect(typeof body1.timestamp).toBe('string');
    expect(Number.isNaN(Date.parse(body1.timestamp))).toBe(false);
    expect(taggedSql).toHaveBeenCalledTimes(2);
    expect(mockCache.put).toHaveBeenCalledTimes(1);

    // 2nd request hits edge cache with zero additional SQL queries
    const res2 = await app.fetch(new Request('https://radar.manbangbang.com/api/health'), env);
    expect(res2.status).toBe(200);
    expect(res2.headers.get('X-Fathom-Cache')).toBe('HIT');
    expect(res2.headers.get('Cache-Control')).toBe(
      'public, max-age=60, s-maxage=1800, stale-while-revalidate=3600'
    );
    const body2 = (await res2.json()) as HealthStatus;
    expect(body2).toEqual(body1);
    expect(taggedSql).toHaveBeenCalledTimes(2);
  });

  it('never caches DEGRADED responses (no-store + X-Fathom-Skip-Cache: 1) and recovers cleanly on next UP check', async () => {
    const mockCache = createMockEdgeCache();
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: { default: mockCache.cache },
    });

    const failingSql = Object.assign(
      vi.fn(async () => {
        throw new Error('Neon compute unreachable');
      }),
      { query: vi.fn(async () => []) }
    ) as unknown as SqlClient;
    const getSqlSpy = vi.spyOn(db, 'getSql').mockReturnValue(failingSql);
    const env = createTestEnv();

    // Direct router check verifies handler sets X-Fathom-Skip-Cache: 1 + Cache-Control: no-store
    const directRes = await healthRoutes.fetch(
      new Request('https://radar.manbangbang.com/'),
      env
    );
    expect(directRes.status).toBe(200);
    expect(directRes.headers.get('X-Fathom-Skip-Cache')).toBe('1');
    expect(directRes.headers.get('Cache-Control')).toBe('no-store');
    const directBody = (await directRes.json()) as HealthStatus;
    expect(directBody).toMatchObject({
      status: 'DEGRADED',
      database: 'unreachable',
      schemaVersion: null,
      llmMode: 'deepseek-chat',
      storageBackend: 'cloudflare-workers-neon',
      pipelineRunning: false,
      virtualThread: false,
    });

    // Full app pipeline strips internal X-Fathom-Skip-Cache, marks BYPASS, keeps no-store, and writes nothing to cache
    const appRes = await app.fetch(new Request('https://radar.manbangbang.com/api/health'), env);
    expect(appRes.status).toBe(200);
    expect(appRes.headers.get('Cache-Control')).toBe('no-store');
    expect(appRes.headers.get('X-Fathom-Cache')).toBe('BYPASS');
    expect(appRes.headers.get('X-Fathom-Skip-Cache')).toBeNull();
    expect(mockCache.put).not.toHaveBeenCalled();
    expect(mockCache.store.size).toBe(0);
    expect(((await appRes.json()) as HealthStatus).status).toBe('DEGRADED');

    // Subsequent DB recovery immediately returns UP and populates edge cache
    const { sql: healthySql } = createHealthySql('9');
    getSqlSpy.mockReturnValue(healthySql);
    const recoveredRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/health'),
      env
    );
    expect(recoveredRes.status).toBe(200);
    expect(recoveredRes.headers.get('X-Fathom-Cache')).toBe('MISS');
    expect(((await recoveredRes.json()) as HealthStatus).status).toBe('UP');
    expect(mockCache.put).toHaveBeenCalledTimes(1);
  });

  it('bypasses edge cache and runs live DB checks for ?live=1 and ?db=1 (including DEGRADED state)', async () => {
    const mockCache = createMockEdgeCache();
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: { default: mockCache.cache },
    });

    const { taggedSql, sql } = createHealthySql('9');
    const getSqlSpy = vi.spyOn(db, 'getSql').mockReturnValue(sql);
    const env = createTestEnv();

    // Populate public edge cache first via default /api/health
    const cachedSeed = await app.fetch(
      new Request('https://radar.manbangbang.com/api/health'),
      env
    );
    expect(cachedSeed.headers.get('X-Fathom-Cache')).toBe('MISS');
    expect(taggedSql).toHaveBeenCalledTimes(2);
    expect(mockCache.put).toHaveBeenCalledTimes(1);

    const matchCallsBefore = mockCache.match.mock.calls.length;

    // ?live=1 hits DB live and skips edge cache read/write
    const liveRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/health?live=1'),
      env
    );
    expect(liveRes.status).toBe(200);
    expect(liveRes.headers.get('Cache-Control')).toBe('no-store');
    expect(liveRes.headers.get('X-Fathom-Cache')).toBe('BYPASS');
    expect(mockCache.match).toHaveBeenCalledTimes(matchCallsBefore);
    expect(mockCache.put).toHaveBeenCalledTimes(1);
    expect(taggedSql).toHaveBeenCalledTimes(4);
    expect(((await liveRes.json()) as HealthStatus).database).toBe('connected');

    // ?db=1 also hits DB live and skips edge cache read/write
    const dbRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/health?db=1'),
      env
    );
    expect(dbRes.status).toBe(200);
    expect(dbRes.headers.get('Cache-Control')).toBe('no-store');
    expect(dbRes.headers.get('X-Fathom-Cache')).toBe('BYPASS');
    expect(mockCache.match).toHaveBeenCalledTimes(matchCallsBefore);
    expect(mockCache.put).toHaveBeenCalledTimes(1);
    expect(taggedSql).toHaveBeenCalledTimes(6);
    expect(((await dbRes.json()) as HealthStatus).database).toBe('connected');

    // ?live=1 with unreachable DB returns DEGRADED + no-store + X-Fathom-Skip-Cache: 1 + BYPASS
    const failingSql = Object.assign(
      vi.fn(async () => {
        throw new Error('DB down');
      }),
      { query: vi.fn(async () => []) }
    ) as unknown as SqlClient;
    getSqlSpy.mockReturnValue(failingSql);
    const liveDownRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/health?live=1'),
      env
    );
    expect(liveDownRes.status).toBe(200);
    expect(liveDownRes.headers.get('Cache-Control')).toBe('no-store');
    expect(liveDownRes.headers.get('X-Fathom-Skip-Cache')).toBe('1');
    expect(liveDownRes.headers.get('X-Fathom-Cache')).toBe('BYPASS');
    expect(mockCache.put).toHaveBeenCalledTimes(1);
    const liveDownBody = (await liveDownRes.json()) as HealthStatus;
    expect(liveDownBody.status).toBe('DEGRADED');
    expect(liveDownBody.database).toBe('unreachable');
  });

  it('skips Neon SQL entirely for ?lite=1 and returns backward-compatible UP status with no-store', async () => {
    const mockCache = createMockEdgeCache();
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: { default: mockCache.cache },
    });

    const getSqlSpy = vi.spyOn(db, 'getSql').mockImplementation(() => {
      throw new Error('getSql must not be called in ?lite=1 mode');
    });

    const res = await app.fetch(
      new Request('https://radar.manbangbang.com/api/health?lite=1'),
      createTestEnv({ DATABASE_URL: '', FATHOM_LLM_API_KEY: '' })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('X-Fathom-Cache')).toBe('BYPASS');
    expect(getSqlSpy).not.toHaveBeenCalled();
    expect(mockCache.match).not.toHaveBeenCalled();
    expect(mockCache.put).not.toHaveBeenCalled();

    const body = (await res.json()) as HealthStatus;
    expect(body).toMatchObject({
      status: 'UP',
      database: 'skipped',
      schemaVersion: null,
      llmMode: 'heuristic-fallback',
      storageBackend: 'cloudflare-workers-neon',
      pipelineRunning: false,
      virtualThread: false,
    });
    expect(typeof body.timestamp).toBe('string');
  });

  it('strictly bypasses edge cache for Authorization Bearer and auth Cookie requests', async () => {
    const mockCache = createMockEdgeCache();
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: { default: mockCache.cache },
    });

    const { sql } = createHealthySql('9');
    vi.spyOn(db, 'getSql').mockReturnValue(sql);
    const env = createTestEnv();

    const userJwt = await signJwt(
      { id: 7, username: 'alice', displayName: 'Alice', avatarUrl: null, role: 'USER' },
      env.FATHOM_AUTH_JWT_SECRET!
    );

    const bearerRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/health', {
        headers: { Authorization: `Bearer ${userJwt.token}` },
      }),
      env
    );
    expect(bearerRes.status).toBe(200);
    expect(bearerRes.headers.get('Cache-Control')).toBe('private, no-store');
    expect(bearerRes.headers.get('X-Fathom-Cache')).toBe('BYPASS');
    expect(mockCache.match).not.toHaveBeenCalled();
    expect(mockCache.put).not.toHaveBeenCalled();

    const cookieRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/health', {
        headers: { Cookie: 'fathom_session=secret-session' },
      }),
      env
    );
    expect(cookieRes.status).toBe(200);
    expect(cookieRes.headers.get('Cache-Control')).toBe('private, no-store');
    expect(cookieRes.headers.get('X-Fathom-Cache')).toBe('BYPASS');
    expect(mockCache.match).not.toHaveBeenCalled();
    expect(mockCache.put).not.toHaveBeenCalled();
  });
});
