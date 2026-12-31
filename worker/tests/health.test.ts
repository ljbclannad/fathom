import { afterEach, describe, expect, it, vi } from 'vitest';
import { signJwt } from '../src/auth';
import { app } from '../src/index';
import { healthRoutes } from '../src/routes/health';
import type { HealthStatus, WorkerEnv } from '../src/types';
import { closeAllTestD1, createFailingD1, createTestD1 } from './helpers/d1Harness';

function createTestEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ASSETS: { fetch: vi.fn(async () => new Response('ok')) } as unknown as Fetcher,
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

function createCountingD1(db: D1Database): { db: D1Database; getCount: () => number } {
  let count = 0;
  const wrapped = {
    prepare(query: string) {
      count++;
      return db.prepare(query);
    },
    batch(statements: D1PreparedStatement[]) {
      return db.batch(statements);
    },
    exec(query: string) {
      return db.exec(query);
    },
  } as unknown as D1Database;
  return { db: wrapped, getCount: () => count };
}

describe('GET /api/health caching, live bypass, lite zero-SQL mode, and DEGRADED non-caching', () => {
  const originalCachesDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'caches');

  afterEach(() => {
    vi.restoreAllMocks();
    closeAllTestD1();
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

    const { db, adapter } = createTestD1();
    const tables = adapter.rawDb.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table'"
    ).all();
    const businessTables = tables.filter(({ name }) =>
      !String(name).startsWith('sqlite_') && name !== 'd1_migrations'
    );
    const counting = createCountingD1(db);
    const env = createTestEnv({ DB: counting.db });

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
      schemaVersion: String(businessTables.length),
      llmMode: 'deepseek-chat',
      storageBackend: 'cloudflare-workers-d1',
      pipelineRunning: false,
      virtualThread: false,
    });
    expect(typeof body1.timestamp).toBe('string');
    expect(Number.isNaN(Date.parse(body1.timestamp))).toBe(false);
    expect(counting.getCount()).toBe(2); // SELECT 1 + schema count
    expect(mockCache.put).toHaveBeenCalledTimes(1);

    // 2nd request hits edge cache with zero additional D1 queries
    const res2 = await app.fetch(new Request('https://radar.manbangbang.com/api/health'), env);
    expect(res2.status).toBe(200);
    expect(res2.headers.get('X-Fathom-Cache')).toBe('HIT');
    expect(res2.headers.get('Cache-Control')).toBe(
      'public, max-age=60, s-maxage=1800, stale-while-revalidate=3600'
    );
    const body2 = (await res2.json()) as HealthStatus;
    expect(body2).toEqual(body1);
    expect(counting.getCount()).toBe(2);
  });

  it('never caches DEGRADED responses (no-store + X-Fathom-Skip-Cache: 1) and recovers cleanly on next UP check', async () => {
    const mockCache = createMockEdgeCache();
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: { default: mockCache.cache },
    });

    const failingEnv = createTestEnv({ DB: createFailingD1('D1 compute unreachable') });

    // Direct router check verifies handler sets X-Fathom-Skip-Cache: 1 + Cache-Control: no-store
    const directRes = await healthRoutes.fetch(
      new Request('https://radar.manbangbang.com/'),
      failingEnv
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
      storageBackend: 'cloudflare-workers-d1',
      pipelineRunning: false,
      virtualThread: false,
    });

    // Full app pipeline strips internal X-Fathom-Skip-Cache, marks BYPASS, keeps no-store, and writes nothing to cache
    const appRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/health'),
      failingEnv
    );
    expect(appRes.status).toBe(200);
    expect(appRes.headers.get('Cache-Control')).toBe('no-store');
    expect(appRes.headers.get('X-Fathom-Cache')).toBe('BYPASS');
    expect(appRes.headers.get('X-Fathom-Skip-Cache')).toBeNull();
    expect(mockCache.put).not.toHaveBeenCalled();
    expect(mockCache.store.size).toBe(0);
    expect(((await appRes.json()) as HealthStatus).status).toBe('DEGRADED');

    // Subsequent DB recovery immediately returns UP and populates edge cache
    const { db } = createTestD1();
    const recoveredRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/health'),
      createTestEnv({ DB: db })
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

    const { db } = createTestD1();
    const counting = createCountingD1(db);
    const env = createTestEnv({ DB: counting.db });

    // Populate public edge cache first via default /api/health
    const cachedSeed = await app.fetch(
      new Request('https://radar.manbangbang.com/api/health'),
      env
    );
    expect(cachedSeed.headers.get('X-Fathom-Cache')).toBe('MISS');
    expect(counting.getCount()).toBe(2);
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
    expect(counting.getCount()).toBe(4);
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
    expect(counting.getCount()).toBe(6);
    expect(((await dbRes.json()) as HealthStatus).database).toBe('connected');

    // ?live=1 with unreachable DB returns DEGRADED + no-store + X-Fathom-Skip-Cache: 1 + BYPASS
    const liveDownRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/health?live=1'),
      createTestEnv({ DB: createFailingD1('DB down') })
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

  it('skips D1 SQL entirely for ?lite=1 and returns backward-compatible UP status with no-store', async () => {
    const mockCache = createMockEdgeCache();
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: { default: mockCache.cache },
    });

    const res = await app.fetch(
      new Request('https://radar.manbangbang.com/api/health?lite=1'),
      createTestEnv({
        DB: createFailingD1('D1 must not be queried in ?lite=1 mode'),
        FATHOM_LLM_API_KEY: '',
      })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('X-Fathom-Cache')).toBe('BYPASS');
    expect(mockCache.match).not.toHaveBeenCalled();
    expect(mockCache.put).not.toHaveBeenCalled();

    const body = (await res.json()) as HealthStatus;
    expect(body).toMatchObject({
      status: 'UP',
      database: 'skipped',
      schemaVersion: null,
      llmMode: 'heuristic-fallback',
      storageBackend: 'cloudflare-workers-d1',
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

    const { db } = createTestD1();
    const env = createTestEnv({ DB: db });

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
