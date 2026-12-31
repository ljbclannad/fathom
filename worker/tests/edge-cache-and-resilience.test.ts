import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LOGIN_MAX_FAILED_ATTEMPTS,
  LOGIN_RETRY_AFTER_SECONDS,
  resetLoginRateLimiter,
  signJwt,
} from '../src/auth';
import * as db from '../src/db';
import type { SqlClient } from '../src/db';
import { app } from '../src/index';
import {
  buildCanonicalCacheKey,
  hasAuthCredentials,
  HEALTH_CACHE_POLICY,
  ITEMS_SEARCH_CACHE_POLICY,
  MAX_CACHEABLE_SEARCH_QUERY_LENGTH,
  resolveCachePolicy,
} from '../src/lib/edgeCache';
import {
  DETAIL_TRUNCATION_SUFFIX,
  getItemDetailById,
  mapItemCard,
  MAX_DETAIL_RAW_CONTENT_CHARS,
  MAX_DETAIL_SKILL_MD_CHARS,
  queryItemCards,
} from '../src/routes/items';
import type { ItemCard, WorkerEnv } from '../src/types';
import { closeAllTestD1, createTestD1, insertRow } from './helpers/d1Harness';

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

async function seedSampleRow(
  db: D1Database,
  overrides: Record<string, unknown> = {}
): Promise<Record<string, unknown>> {
  const row = makeSampleRow(overrides);
  const recentIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const sourceId = Number(row.source_id ?? 1);
  await insertRow(db, 'sources', {
    id: sourceId,
    pack_code: String(row.source_pack_code ?? 'ai_agent'),
    source_type: 'github_search',
    name: String(row.source_name ?? 'GitHub Agent Radar'),
    endpoint: `https://source-${sourceId}.example/feed`,
    config_json: {},
    fetch_interval_min: 60,
    enabled: 1,
  });
  await insertRow(db, 'items', {
    id: Number(row.id),
    source_id: sourceId,
    canonical_url: String(row.canonical_url ?? `https://example.com/item-${row.id}`),
    content_type: String(row.content_type ?? 'article'),
    provenance: String(row.provenance ?? 'community'),
    title: String(row.title ?? `Item ${row.id}`),
    author: String(row.author ?? 'author'),
    raw_summary: String(row.raw_summary ?? 'Summary'),
    raw_content: String(row.raw_content ?? ''),
    metadata_json: row.metadata_json ?? {},
    status: String(row.status ?? 'analyzed'),
    published_at: recentIso,
    fetched_at: recentIso,
  });
  if (row.analysis_id !== null && row.analysis_id !== undefined) {
    await insertRow(db, 'item_analyses', {
      id: Number(row.analysis_id),
      item_id: Number(row.id),
      one_liner: String(row.one_liner ?? 'One liner'),
      title_zh: row.title_zh ?? null,
      title_en: row.title_en ?? null,
      summary_zh: row.summary_zh ?? null,
      summary_en: row.summary_en ?? null,
      highlights_zh_json: row.highlights_zh_json ?? [],
      highlights_en_json: row.highlights_en_json ?? [],
      verdict: String(row.verdict ?? 'skim'),
      score: Number(row.score ?? 50),
      highlights_json: row.highlights_json ?? [],
      fit_scenarios: String(row.fit_scenarios ?? ''),
      tags_json: row.tags_json ?? [],
      security_report_json: row.security_report_json ?? {},
      model_name: String(row.model_name ?? 'test-model'),
      analyzed_at: String(row.analyzed_at ?? recentIso),
    });
  }
  if (row.note_id !== null && row.note_id !== undefined) {
    const userId = Number(overrides.__note_user_id ?? 7);
    await insertRow(db, 'user_notes', {
      id: Number(row.note_id),
      user_id: userId,
      item_id: Number(row.id),
      is_bookmarked: row.note_is_bookmarked ? 1 : 0,
      is_read: row.note_is_read ? 1 : 0,
      note_markdown: String(row.note_markdown ?? ''),
      updated_at: String(row.note_updated_at ?? recentIso),
    });
  }
  return row;
}

function createTestEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ASSETS: {
      fetch: vi.fn(async () => new Response('ok', { status: 200 })),
    } as unknown as Fetcher,
    DATABASE_URL: 'postgresql://user:pass@localhost/neondb',
    FATHOM_ADMIN_PASSWORD: 'correct-admin-password',
    FATHOM_AUTH_JWT_SECRET: 'test-jwt-secret-with-at-least-32-chars!',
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

function makeSampleRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 101,
    source_id: 1,
    canonical_url: 'https://github.com/acme/agent-skill',
    content_type: 'skill',
    provenance: 'github_radar',
    title: 'acme/agent-skill: High-Signal Agent Skill',
    author: 'acme',
    raw_summary: 'Portable SKILL.md harness for coding agents.',
    raw_content: 'Short body content.',
    metadata_json: {
      stars: 1250,
      forks: 88,
      repo_full_name: 'acme/agent-skill',
      language: 'TypeScript',
      topics: ['agent', 'mcp'],
      points: 140,
      hn_points: 140,
      upvotes: 42,
      external_url: 'https://github.com/acme/agent-skill',
      story_url: 'https://news.ycombinator.com/item?id=123',
      detected_files: ['SKILL.md', 'README.md'],
      pack_code: 'ai_agent',
      pushed_at: '2026-12-14T10:00:00Z',
      open_issues: 5,
      skill_md_path: 'SKILL.md',
      skill_md_content: 'HUGE_SKILL_MD_BODY_'.repeat(3000),
      unused_huge_blob: 'UNWANTED_DATA_'.repeat(2000),
    },
    status: 'analyzed',
    published_at: '2026-12-15T08:00:00Z',
    fetched_at: '2026-12-15T08:05:00Z',
    source_name: 'GitHub Agent Radar',
    source_pack_code: 'ai_agent',
    analysis_id: 1001,
    one_liner: 'Portable skill harness.',
    title_zh: '高信号 Agent Skill 框架',
    title_en: 'High-Signal Agent Skill Framework',
    summary_zh: '便携式 Agent Skill 执行框架。',
    summary_en: 'Portable Agent Skill execution harness.',
    highlights_zh_json: ['支持 MCP'],
    highlights_en_json: ['Supports MCP'],
    verdict: 'must_read',
    score: 91,
    highlights_json: ['Supports MCP'],
    fit_scenarios: 'Agent builders',
    tags_json: ['agent', 'mcp'],
    security_report_json: { risk_level: 'low', has_skill_md: true, findings: [] },
    model_name: 'deepseek-chat',
    analyzed_at: '2026-12-15T08:10:00Z',
    note_id: null,
    note_is_bookmarked: false,
    note_is_read: false,
    note_markdown: null,
    note_updated_at: null,
    ...overrides,
  };
}

describe('Edge cache middleware & resilience protections', () => {
  const originalCachesDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'caches');

  beforeEach(() => {
    resetLoginRateLimiter();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    closeAllTestD1();
    resetLoginRateLimiter();
    if (originalCachesDescriptor) {
      Object.defineProperty(globalThis, 'caches', originalCachesDescriptor);
    } else {
      delete (globalThis as Record<string, unknown>).caches;
    }
  });

  it('normalizes cache keys with sorted query params and enforces route allowlist/denylist', () => {
    const keyA = buildCanonicalCacheKey(
      'https://radar.manbangbang.com/api/items?limit=40&days=1&excludeSkip=true'
    );
    const keyB = buildCanonicalCacheKey(
      'https://radar.manbangbang.com/api/items?excludeSkip=true&days=1&limit=40'
    );
    expect(keyA.url).toBe(keyB.url);
    expect(keyA.url).toBe(
      'https://radar.manbangbang.com/api/items?days=1&excludeSkip=true&limit=40'
    );

    expect(resolveCachePolicy('/api/items')).toEqual({ maxAge: 60, sMaxAge: 1800, swr: 3600 });
    expect(resolveCachePolicy('/api/items/42')).toEqual({ maxAge: 60, sMaxAge: 1800, swr: 3600 });
    expect(resolveCachePolicy('/api/items/not-a-number')).toBeNull();
    expect(resolveCachePolicy('/api/stats/summary')).toEqual({
      maxAge: 60,
      sMaxAge: 1800,
      swr: 3600,
    });
    expect(resolveCachePolicy('/api/stats/tags')).toEqual({
      maxAge: 120,
      sMaxAge: 3600,
      swr: 7200,
    });
    expect(resolveCachePolicy('/api/sources')).toEqual({ maxAge: 120, sMaxAge: 3600, swr: 7200 });
    expect(resolveCachePolicy('/api/packs')).toEqual({ maxAge: 300, sMaxAge: 3600, swr: 7200 });
    expect(resolveCachePolicy('/api/digests')).toEqual({ maxAge: 60, sMaxAge: 3600, swr: 7200 });
    expect(resolveCachePolicy('/api/digests/weekly')).toEqual({
      maxAge: 60,
      sMaxAge: 3600,
      swr: 7200,
    });
    expect(resolveCachePolicy('/api/models')).toEqual({ maxAge: 300, sMaxAge: 3600, swr: 7200 });
    expect(resolveCachePolicy('/api/feed.xml')).toEqual({ maxAge: 300, sMaxAge: 1800, swr: 3600 });
    expect(resolveCachePolicy('/')).toEqual({ maxAge: 300, sMaxAge: 1800, swr: 3600 });
    expect(resolveCachePolicy('/items/42')).toEqual({ maxAge: 300, sMaxAge: 1800, swr: 3600 });
    expect(resolveCachePolicy('/items/not-a-number')).toBeNull();
    expect(resolveCachePolicy('/weekly')).toEqual({ maxAge: 300, sMaxAge: 3600, swr: 7200 });
    expect(resolveCachePolicy('/digest')).toEqual({ maxAge: 300, sMaxAge: 3600, swr: 7200 });
    expect(resolveCachePolicy('/sources')).toEqual({ maxAge: 300, sMaxAge: 3600, swr: 7200 });
    expect(resolveCachePolicy('/models')).toEqual({ maxAge: 300, sMaxAge: 3600, swr: 7200 });

    // /api/health default is cacheable; live/db/lite bypass edge cache
    expect(resolveCachePolicy('/api/health')).toEqual(HEALTH_CACHE_POLICY);
    expect(HEALTH_CACHE_POLICY).toEqual({ maxAge: 60, sMaxAge: 1800, swr: 3600 });
    expect(resolveCachePolicy('/api/health', new URLSearchParams('live=1'))).toBeNull();
    expect(resolveCachePolicy('/api/health', new URLSearchParams('db=1'))).toBeNull();
    expect(resolveCachePolicy('/api/health', new URLSearchParams('lite=1'))).toBeNull();

    // Never-cache routes
    expect(resolveCachePolicy('/api/auth/me')).toBeNull();
    expect(resolveCachePolicy('/api/auth/login')).toBeNull();
    expect(resolveCachePolicy('/api/library')).toBeNull();
    expect(resolveCachePolicy('/api/library/export')).toBeNull();
    expect(resolveCachePolicy('/api/webhooks')).toBeNull();

    // Auth credential detection
    expect(hasAuthCredentials(new Request('https://radar.manbangbang.com/api/items'))).toBe(false);
    expect(
      hasAuthCredentials(
        new Request('https://radar.manbangbang.com/api/items', {
          headers: { Cookie: 'theme=dark; lang=zh-CN' },
        })
      )
    ).toBe(false);
    expect(
      hasAuthCredentials(
        new Request('https://radar.manbangbang.com/api/items', {
          headers: { Authorization: 'Bearer abc' },
        })
      )
    ).toBe(true);
    expect(
      hasAuthCredentials(
        new Request('https://radar.manbangbang.com/api/items', {
          headers: { Cookie: 'fathom_session=secret123' },
        })
      )
    ).toBe(true);
    expect(
      hasAuthCredentials(
        new Request('https://radar.manbangbang.com/api/items', {
          headers: { Cookie: 'theme=dark; fathom_token=tok' },
        })
      )
    ).toBe(true);
    expect(
      hasAuthCredentials(
        new Request('https://radar.manbangbang.com/api/items', {
          headers: { Cookie: 'token=xyz' },
        })
      )
    ).toBe(true);
  });

  it('caches public GET /api/items on MISS and serves HIT without calling DB a second time', async () => {
    const mockCache = createMockEdgeCache();
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: { default: mockCache.cache },
    });

    const { db } = createTestD1({ seedSources: false });
    await seedSampleRow(db);
    const counting = createCountingD1(db);
    const env = createTestEnv({ DB: counting.db });

    // 1st request -> MISS, executes DB once and stores in edge cache
    const res1 = await app.fetch(
      new Request('https://radar.manbangbang.com/api/items?limit=40&days=1'),
      env
    );
    expect(res1.status).toBe(200);
    expect(res1.headers.get('X-Fathom-Cache')).toBe('MISS');
    expect(res1.headers.get('Cache-Control')).toBe(
      'public, max-age=60, s-maxage=1800, stale-while-revalidate=3600'
    );
    expect(res1.headers.get('Vary')).toContain('Authorization');
    expect(res1.headers.get('Vary')).toContain('Cookie');
    const items1 = (await res1.json()) as ItemCard[];
    expect(items1).toHaveLength(1);
    expect(items1[0].id).toBe(101);
    // 1 primary feed query + 1 resonance sibling lookback query on MISS
    const callsAfterMiss = counting.getCount();
    expect(callsAfterMiss).toBe(2);
    expect(mockCache.put).toHaveBeenCalledTimes(1);

    // 2nd request with reordered query params -> HIT, zero additional DB calls!
    const res2 = await app.fetch(
      new Request('https://radar.manbangbang.com/api/items?days=1&limit=40'),
      env
    );
    expect(res2.status).toBe(200);
    expect(res2.headers.get('X-Fathom-Cache')).toBe('HIT');
    expect(res2.headers.get('Cache-Control')).toBe(
      'public, max-age=60, s-maxage=1800, stale-while-revalidate=3600'
    );
    const items2 = (await res2.json()) as ItemCard[];
    expect(items2).toHaveLength(1);
    expect(items2[0].id).toBe(101);
    expect(counting.getCount()).toBe(callsAfterMiss);
  });

  it('strictly bypasses cache for Authorization Bearer and auth Cookie requests without polluting public cache', async () => {
    const mockCache = createMockEdgeCache();
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: { default: mockCache.cache },
    });

    const { db } = createTestD1({ seedSources: false });
    await insertRow(db, 'users', {
      id: 7,
      username: 'alice',
      display_name: 'Alice',
      role: 'USER',
    });
    await seedSampleRow(db, {
      note_id: 999,
      note_is_bookmarked: true,
      note_is_read: true,
      note_markdown: 'Secret note for user 7',
      note_updated_at: new Date().toISOString(),
    });
    const env = createTestEnv({ DB: db });

    const userJwt = await signJwt(
      { id: 7, username: 'alice', displayName: 'Alice', avatarUrl: null, role: 'USER' },
      env.FATHOM_AUTH_JWT_SECRET!
    );

    // 1. Authenticated Bearer request BEFORE public cache exists -> BYPASS, never writes cache
    const bearerRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/items?days=1&limit=40', {
        headers: { Authorization: `Bearer ${userJwt.token}` },
      }),
      env
    );
    expect(bearerRes.status).toBe(200);
    expect(bearerRes.headers.get('X-Fathom-Cache')).toBe('BYPASS');
    expect(bearerRes.headers.get('Cache-Control')).toBe('private, no-store');
    const bearerItems = (await bearerRes.json()) as ItemCard[];
    expect(bearerItems[0].note.isBookmarked).toBe(true);
    expect(bearerItems[0].note.noteMarkdown).toBe('Secret note for user 7');
    expect(mockCache.match).not.toHaveBeenCalled();
    expect(mockCache.put).not.toHaveBeenCalled();
    expect(mockCache.store.size).toBe(0);

    // 2. Cookie-authenticated request -> BYPASS, never reads/writes cache
    const cookieRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/items?days=1&limit=40', {
        headers: { Cookie: 'fathom_session=session-abc-123' },
      }),
      env
    );
    expect(cookieRes.status).toBe(200);
    expect(cookieRes.headers.get('X-Fathom-Cache')).toBe('BYPASS');
    expect(cookieRes.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mockCache.match).not.toHaveBeenCalled();
    expect(mockCache.put).not.toHaveBeenCalled();

    // 3. Subsequent anonymous request -> MISS -> gets clean public response (no private note) & populates public cache
    const anonRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/items?days=1&limit=40'),
      env
    );
    expect(anonRes.status).toBe(200);
    expect(anonRes.headers.get('X-Fathom-Cache')).toBe('MISS');
    const anonItems = (await anonRes.json()) as ItemCard[];
    expect(anonItems[0].note.isBookmarked).toBe(false);
    expect(anonItems[0].note.noteMarkdown).toBeNull();
    expect(mockCache.put).toHaveBeenCalledTimes(1);

    // 4. Another Bearer request AFTER public cache is populated -> STILL BYPASS, never reads public cache!
    const matchCallsBefore = mockCache.match.mock.calls.length;
    const bearerRes2 = await app.fetch(
      new Request('https://radar.manbangbang.com/api/items?days=1&limit=40', {
        headers: { Authorization: `Bearer ${userJwt.token}` },
      }),
      env
    );
    expect(bearerRes2.status).toBe(200);
    expect(bearerRes2.headers.get('X-Fathom-Cache')).toBe('BYPASS');
    expect(bearerRes2.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mockCache.match).toHaveBeenCalledTimes(matchCallsBefore);
    const bearerItems2 = (await bearerRes2.json()) as ItemCard[];
    expect(bearerItems2[0].note.isBookmarked).toBe(true);
  });

  it('strips skill_md_content and huge unused blobs in mapItemCard & list queries, and bounds detail payloads', async () => {
    const row = makeSampleRow();
    const card = mapItemCard(row, false);

    // Slim metadata: strips skill_md_content and unlisted huge blobs
    expect(card.metadata).not.toHaveProperty('skill_md_content');
    expect(card.metadata).not.toHaveProperty('unused_huge_blob');
    // Retains lightweight frontend/clustering keys
    expect(card.metadata.stars).toBe(1250);
    expect(card.metadata.forks).toBe(88);
    expect(card.metadata.repo_full_name).toBe('acme/agent-skill');
    expect(card.metadata.language).toBe('TypeScript');
    expect(card.metadata.topics).toEqual(['agent', 'mcp']);
    expect(card.metadata.points).toBe(140);
    expect(card.metadata.hn_points).toBe(140);
    expect(card.metadata.upvotes).toBe(42);
    expect(card.metadata.detected_files).toEqual(['SKILL.md', 'README.md']);
    expect(card.metadata.pack_code).toBe('ai_agent');
    expect(card.metadata.pushed_at).toBe('2026-12-14T10:00:00Z');
    expect(card.metadata.open_issues).toBe(5);

    const { db } = createTestD1({ seedSources: false });
    await seedSampleRow(db);
    const listed = await queryItemCards(db, { days: 1, limit: 40 }, null);
    expect(listed).toHaveLength(1);
    expect(listed[0].metadata).not.toHaveProperty('skill_md_content');
    expect(listed[0].metadata).not.toHaveProperty('unused_huge_blob');

    // Verify detail endpoint bounds rawContent (24k) and skill_md_content (16k)
    const hugeRawContent = 'A'.repeat(MAX_DETAIL_RAW_CONTENT_CHARS + 5000);
    const hugeSkillMd = 'B'.repeat(MAX_DETAIL_SKILL_MD_CHARS + 4000);
    await db
      .prepare('UPDATE items SET raw_content = ?, metadata_json = ? WHERE id = ?')
      .bind(
        hugeRawContent,
        JSON.stringify({
          stars: 1250,
          skill_md_path: 'SKILL.md',
          skill_md_content: hugeSkillMd,
        }),
        101
      )
      .run();

    const detail = await getItemDetailById(db, 101, null);
    expect(detail).not.toBeNull();
    expect(detail!.rawContent.length).toBe(
      MAX_DETAIL_RAW_CONTENT_CHARS + DETAIL_TRUNCATION_SUFFIX.length
    );
    expect(detail!.rawContent.endsWith(DETAIL_TRUNCATION_SUFFIX)).toBe(true);
    expect(typeof detail!.metadata.skill_md_content).toBe('string');
    const boundedSkillMd = detail!.metadata.skill_md_content as string;
    expect(boundedSkillMd.length).toBe(
      MAX_DETAIL_SKILL_MD_CHARS + DETAIL_TRUNCATION_SUFFIX.length
    );
    expect(boundedSkillMd.endsWith(DETAIL_TRUNCATION_SUFFIX)).toBe(true);
  });

  it('rate-limits POST /api/auth/login with 429 and Retry-After after 8 failed attempts from the same IP', async () => {
    const env = createTestEnv();
    const attackerIp = '203.0.113.42';
    const otherIp = '198.51.100.77';

    const dbSpy = vi.spyOn(db, 'getSql').mockReturnValue(
      vi.fn(async () => [
        { id: 1, username: 'admin', display_name: 'Admin', avatar_url: null, role: 'ADMIN' },
      ]) as unknown as SqlClient
    );

    // 8 failed attempts from attackerIp -> all 401
    for (let i = 0; i < LOGIN_MAX_FAILED_ATTEMPTS; i++) {
      const res = await app.fetch(
        new Request('https://radar.manbangbang.com/api/auth/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'CF-Connecting-IP': attackerIp,
          },
          body: JSON.stringify({ password: `wrong-pass-${i}` }),
        }),
        env
      );
      expect(res.status).toBe(401);
    }

    // 9th attempt from same IP -> 429 BEFORE checking password (even if password is correct!)
    const blockedRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': attackerIp,
        },
        body: JSON.stringify({ password: 'correct-admin-password' }),
      }),
      env
    );
    expect(blockedRes.status).toBe(429);
    expect(blockedRes.headers.get('Retry-After')).toBe(String(LOGIN_RETRY_AFTER_SECONDS));
    const blockedBody = (await blockedRes.json()) as { error: string; message: string };
    expect(blockedBody.error).toBe('TOO_MANY_ATTEMPTS');
    expect(dbSpy).not.toHaveBeenCalled();

    // A different IP is unaffected and succeeds cleanly (and clears its own counter)
    const failOtherRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': `${otherIp}, 10.0.0.1`,
        },
        body: JSON.stringify({ password: 'wrong' }),
      }),
      env
    );
    expect(failOtherRes.status).toBe(401);

    const okOtherRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': `${otherIp}, 10.0.0.1`,
        },
        body: JSON.stringify({ password: 'correct-admin-password' }),
      }),
      env
    );
    expect(okOtherRes.status).toBe(200);
    expect(dbSpy).toHaveBeenCalledTimes(1);
  });

  it('caches /api/feed.xml with separate normalized keys for ?q= and ?lang= without collisions', async () => {
    const mockCache = createMockEdgeCache();
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: { default: mockCache.cache },
    });

    const { db } = createTestD1({ seedSources: false });
    await insertRow(db, 'sources', {
      id: 1,
      pack_code: 'ai_agent',
      source_type: 'github_search',
      name: 'GitHub Agent Radar',
      endpoint: 'topic:mcp',
      config_json: {},
      fetch_interval_min: 60,
      enabled: 1,
    });
    await insertRow(db, 'items', {
      id: 101,
      source_id: 1,
      canonical_url: 'https://example.com/mcp-agent',
      content_type: 'article',
      provenance: 'community',
      title: 'MCP Agent Harness',
      author: 'tester',
      raw_summary: 'Portable skill harness.',
      metadata_json: {},
      status: 'analyzed',
      published_at: new Date().toISOString(),
      fetched_at: new Date().toISOString(),
    });
    await insertRow(db, 'item_analyses', {
      item_id: 101,
      one_liner: 'Portable skill harness.',
      title_zh: 'MCP 智能体框架',
      title_en: 'MCP Agent Harness',
      summary_zh: '中文摘要。',
      summary_en: 'English summary.',
      highlights_zh_json: ['中文要点'],
      highlights_en_json: ['English highlight'],
      verdict: 'must_read',
      score: 91,
      highlights_json: ['Supports MCP'],
      tags_json: ['agent', 'mcp'],
      security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
      model_name: 'test-model',
      analyzed_at: new Date().toISOString(),
    });
    const counting = createCountingD1(db);
    const env = createTestEnv({
      DB: counting.db,
      FATHOM_FRONTEND_BASE_URL: 'https://radar.manbangbang.com',
    });

    // Key canonicalization checks
    const keyZh1 = buildCanonicalCacheKey(
      'https://radar.manbangbang.com/api/feed.xml?q=mcp&lang=zh'
    );
    const keyZh2 = buildCanonicalCacheKey(
      'https://radar.manbangbang.com/api/feed.xml?lang=zh&q=mcp'
    );
    const keyEn = buildCanonicalCacheKey(
      'https://radar.manbangbang.com/api/feed.xml?lang=en'
    );
    expect(keyZh1.url).toBe(keyZh2.url);
    expect(keyZh1.url).toBe('https://radar.manbangbang.com/api/feed.xml?lang=zh&q=mcp');
    expect(keyZh1.url).not.toBe(keyEn.url);

    // 1. ?q=mcp&lang=zh -> MISS
    const zhRes1 = await app.fetch(
      new Request('https://radar.manbangbang.com/api/feed.xml?q=mcp&lang=zh'),
      env
    );
    expect(zhRes1.status).toBe(200);
    expect(zhRes1.headers.get('X-Fathom-Cache')).toBe('MISS');
    const zhXml1 = await zhRes1.text();
    expect(zhXml1).toContain('<title>[91分] MCP 智能体框架</title>');
    const callsAfterZhMiss = counting.getCount();
    expect(callsAfterZhMiss).toBeGreaterThan(0);

    // 2. ?lang=zh&q=mcp (reordered params) -> HIT without DB call
    const zhRes2 = await app.fetch(
      new Request('https://radar.manbangbang.com/api/feed.xml?lang=zh&q=mcp'),
      env
    );
    expect(zhRes2.status).toBe(200);
    expect(zhRes2.headers.get('X-Fathom-Cache')).toBe('HIT');
    expect(await zhRes2.text()).toContain('<title>[91分] MCP 智能体框架</title>');
    expect(counting.getCount()).toBe(callsAfterZhMiss);

    // 3. ?lang=en -> MISS (separate cache key, no collision with zh)
    const enRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/feed.xml?lang=en'),
      env
    );
    expect(enRes.status).toBe(200);
    expect(enRes.headers.get('X-Fathom-Cache')).toBe('MISS');
    expect(await enRes.text()).toContain('<title>[91/100] MCP Agent Harness</title>');
    expect(counting.getCount()).toBeGreaterThan(callsAfterZhMiss);
    expect(mockCache.store.size).toBe(2);
  });

  it('caches anonymous /api/items?q=... with s-maxage=600, case-folded canonical key (MCP == mcp), >80-char skip, and strict auth bypass', async () => {
    const mockCache = createMockEdgeCache();
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: { default: mockCache.cache },
    });

    // Policy unit assertions
    expect(resolveCachePolicy('/api/items', new URLSearchParams('q=Claude&days=30'))).toEqual(
      ITEMS_SEARCH_CACHE_POLICY
    );
    expect(ITEMS_SEARCH_CACHE_POLICY).toEqual({ maxAge: 60, sMaxAge: 600, swr: 1800 });
    expect(
      resolveCachePolicy(
        '/api/items',
        new URLSearchParams(`q=${'a'.repeat(MAX_CACHEABLE_SEARCH_QUERY_LENGTH)}`)
      )
    ).toEqual(ITEMS_SEARCH_CACHE_POLICY);
    expect(
      resolveCachePolicy(
        '/api/items',
        new URLSearchParams(`q=${'a'.repeat(MAX_CACHEABLE_SEARCH_QUERY_LENGTH + 1)}`)
      )
    ).toBeNull();
    expect(resolveCachePolicy('/api/items', new URLSearchParams('q=   '))).toEqual({
      maxAge: 60,
      sMaxAge: 1800,
      swr: 3600,
    });

    // Canonical key case-folding & trimming for q
    const keyUpper = buildCanonicalCacheKey(
      'https://radar.manbangbang.com/api/items?q=MCP&days=30&limit=5'
    );
    const keyLowerTrim = buildCanonicalCacheKey(
      'https://radar.manbangbang.com/api/items?limit=5&days=30&q=%20mcp%20'
    );
    expect(keyUpper.url).toBe(keyLowerTrim.url);
    expect(keyUpper.url).toBe(
      'https://radar.manbangbang.com/api/items?days=30&limit=5&q=mcp'
    );
    expect(
      buildCanonicalCacheKey('https://radar.manbangbang.com/api/items?q=%20%20&days=7').url
    ).toBe('https://radar.manbangbang.com/api/items?days=7');

    const { db } = createTestD1({ seedSources: false });
    await seedSampleRow(db);
    const counting = createCountingD1(db);
    const env = createTestEnv({ DB: counting.db });

    // 1. Anonymous search with uppercase q=MCP -> MISS with s-maxage=600
    const res1 = await app.fetch(
      new Request('https://radar.manbangbang.com/api/items?q=MCP&days=30&limit=5'),
      env
    );
    expect(res1.status).toBe(200);
    expect(res1.headers.get('X-Fathom-Cache')).toBe('MISS');
    expect(res1.headers.get('Cache-Control')).toBe(
      'public, max-age=60, s-maxage=600, stale-while-revalidate=1800'
    );
    expect(res1.headers.get('Vary')).toContain('Authorization');
    const callsAfterMiss = counting.getCount();
    expect(callsAfterMiss).toBeGreaterThanOrEqual(1);
    expect(mockCache.put).toHaveBeenCalledTimes(1);

    // 2. Anonymous search with trimmed lowercase q=%20mcp%20 & reordered params -> HIT (0 extra DB calls)
    const res2 = await app.fetch(
      new Request('https://radar.manbangbang.com/api/items?limit=5&days=30&q=%20mcp%20'),
      env
    );
    expect(res2.status).toBe(200);
    expect(res2.headers.get('X-Fathom-Cache')).toBe('HIT');
    expect(res2.headers.get('Cache-Control')).toBe(
      'public, max-age=60, s-maxage=600, stale-while-revalidate=1800'
    );
    expect(counting.getCount()).toBe(callsAfterMiss);

    // 3. Authenticated Bearer search -> strict BYPASS, never hits public cache or writes to cache
    const userJwt = await signJwt(
      { id: 9, username: 'bob', displayName: 'Bob', avatarUrl: null, role: 'USER' },
      env.FATHOM_AUTH_JWT_SECRET!
    );
    const matchCallsBeforeAuth = mockCache.match.mock.calls.length;
    const authRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/items?q=mcp&days=30&limit=5', {
        headers: { Authorization: `Bearer ${userJwt.token}` },
      }),
      env
    );
    expect(authRes.status).toBe(200);
    expect(authRes.headers.get('X-Fathom-Cache')).toBe('BYPASS');
    expect(authRes.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mockCache.match).toHaveBeenCalledTimes(matchCallsBeforeAuth);
    expect(mockCache.put).toHaveBeenCalledTimes(1);

    // 4. Over-length search query (> 80 chars) -> skips edge cache without writing
    const longQ = 'x'.repeat(MAX_CACHEABLE_SEARCH_QUERY_LENGTH + 5);
    const longRes = await app.fetch(
      new Request(`https://radar.manbangbang.com/api/items?q=${longQ}&days=30&limit=5`),
      env
    );
    expect(longRes.status).toBe(200);
    expect(longRes.headers.get('X-Fathom-Cache')).toBeNull();
    expect(mockCache.put).toHaveBeenCalledTimes(1);
  });
});
