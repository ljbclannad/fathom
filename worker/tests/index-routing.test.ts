import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signJwt } from '../src/auth';
import { app } from '../src/index';
import type { WorkerEnv } from '../src/types';
import { closeAllTestD1, createTestD1, insertRow } from './helpers/d1Harness';

afterEach(() => {
  closeAllTestD1();
});

function createTestEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ASSETS: {
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        return new Response(`asset:${new URL(url).pathname}`, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }),
    } as unknown as Fetcher,
    FATHOM_ADMIN_PASSWORD: 'test-password',
    FATHOM_AUTH_JWT_SECRET: 'test-jwt-secret-with-at-least-32-chars',
    FATHOM_CORS_ALLOWED_ORIGINS: 'https://allowed.example.com, https://preview.example.com',
    ...overrides,
  };
}

describe('worker entrypoint routing & middleware', () => {
  it('Wrangler 配置的入口仅默认导出请求和定时任务处理器', async () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const config = readFileSync(resolve(root, 'wrangler.toml'), 'utf8');
    const main = config.match(/^main\s*=\s*"([^"]+)"/m)?.[1];
    if (!main) throw new Error('未找到 Wrangler 入口配置');
    const entry = await import(resolve(root, main));
    expect(Object.keys(entry)).toEqual(['default']);
    expect(entry.default.fetch).toBeTypeOf('function');
    expect(entry.default.scheduled).toBeTypeOf('function');
  });

  it('sets CORS headers for same-origin and configured origins, and omits for disallowed origins', async () => {
    const env = createTestEnv();

    const sameOriginRes = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/auth/me', {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://fathom.example.workers.dev',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Authorization, Content-Type',
        },
      }),
      env
    );
    expect(sameOriginRes.status).toBe(204);
    expect(sameOriginRes.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://fathom.example.workers.dev'
    );

    const allowedRes = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/auth/me', {
        method: 'GET',
        headers: { Origin: 'https://allowed.example.com' },
      }),
      env
    );
    expect(allowedRes.status).toBe(200);
    expect(allowedRes.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://allowed.example.com'
    );

    const disallowedRes = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/auth/me', {
        method: 'GET',
        headers: { Origin: 'https://evil.example.com' },
      }),
      env
    );
    expect(disallowedRes.status).toBe(200);
    expect(disallowedRes.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('resolves all /api/items static and dynamic routes without shadowing', async () => {
    const env = createTestEnv({ DB: createTestD1().db });

    // Static POST /api/items/ingest -> requireAdmin (401)
    const ingestRes = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/items/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://example.com' }),
      }),
      env
    );
    expect(ingestRes.status).toBe(401);
    const ingestBody = (await ingestRes.json()) as { error: string };
    expect(ingestBody.error).toBe('AUTH_REQUIRED');

    // Static POST /api/items/mark-read -> requireAuth (401)
    const markReadRes = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/items/mark-read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ read: true }),
      }),
      env
    );
    expect(markReadRes.status).toBe(401);
    const markReadBody = (await markReadRes.json()) as { error: string };
    expect(markReadBody.error).toBe('AUTH_REQUIRED');

    // Dynamic GET /api/items/:id validates numeric id -> 400
    const badIdRes = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/items/not-a-number'),
      env
    );
    expect(badIdRes.status).toBe(400);

    // Dynamic PUT /api/items/:id/note -> requireAuth (401)
    const noteRes = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/items/42/note', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isBookmarked: true }),
      }),
      env
    );
    expect(noteRes.status).toBe(401);

    // Dynamic POST /api/items/:id/ask -> requireAdmin (401)
    const askRes = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/items/42/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'What does it do?' }),
      }),
      env
    );
    expect(askRes.status).toBe(401);

    // Dynamic POST /api/items/:id/reanalyze -> requireAdmin (401)
    const reanalyzeRes = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/items/42/reanalyze', {
        method: 'POST',
      }),
      env
    );
    expect(reanalyzeRes.status).toBe(401);

    // Static POST /api/items/reanalyze-batch -> requireAdmin (401 anonymous, 403 USER)
    const batchAnonRes = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/items/reanalyze-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 5, minScore: 50, onlyNonChinese: true }),
      }),
      env
    );
    expect(batchAnonRes.status).toBe(401);
    expect(((await batchAnonRes.json()) as { error: string }).error).toBe('AUTH_REQUIRED');

    await env.DB!.prepare("INSERT INTO users (id, github_id, username, role) VALUES (7, '7', 'reader', 'USER')").run();
    const userJwt = await signJwt(
      { subject: 'github:7', id: 7, username: 'reader', displayName: 'Reader', avatarUrl: null, role: 'USER' },
      env.FATHOM_AUTH_JWT_SECRET!
    );
    const batchUserRes = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/items/reanalyze-batch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userJwt.token}`,
        },
        body: JSON.stringify({ limit: 5 }),
      }),
      env
    );
    expect(batchUserRes.status).toBe(403);
    expect(((await batchUserRes.json()) as { error: string }).error).toBe('FORBIDDEN');
  });

  it('returns JSON 404 for unknown /api/* routes and delegates non-API paths to ASSETS', async () => {
    const env = createTestEnv();

    const api404 = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/does-not-exist'),
      env
    );
    expect(api404.status).toBe(404);
    const body = (await api404.json()) as { error: string };
    expect(body.error).toBe('NOT_FOUND');

    const libraryRes = await app.fetch(
      new Request('https://fathom.example.workers.dev/library'),
      env
    );
    expect(libraryRes.status).toBe(200);
    expect(await libraryRes.text()).toBe('asset:/library');

    const mascotRes = await app.fetch(
      new Request('https://fathom.example.workers.dev/mascot/fathom-avatar.svg'),
      env
    );
    expect(mascotRes.status).toBe(200);
    expect(await mascotRes.text()).toBe('asset:/mascot/fathom-avatar.svg');
  });

  it('routes public GET /api/feed.xml and admin-protected POST /api/sources/cleanup cleanly', async () => {
    const { db } = createTestD1({ seedSources: false });
    await insertRow(db, 'sources', {
      id: 1,
      pack_code: 'ai_agent',
      source_type: 'github_search',
      name: 'Agent Radar',
      endpoint: 'topic:ai_agent',
      config_json: {},
      fetch_interval_min: 60,
      enabled: 1,
    });
    await insertRow(db, 'items', {
      id: 42,
      source_id: 1,
      canonical_url: 'https://example.com/signal?x=1&y=2',
      content_type: 'article',
      provenance: 'community',
      title: 'Agent & Eval <Guide>',
      author: 'tester',
      raw_summary: 'High-signal eval guide.',
      metadata_json: { pack_code: 'ai_agent' },
      status: 'analyzed',
      published_at: '2026-05-05T10:00:00.000Z',
      fetched_at: '2026-05-05T10:05:00.000Z',
    });
    await insertRow(db, 'item_analyses', {
      item_id: 42,
      one_liner: 'High-signal eval guide.',
      verdict: 'must_read',
      score: 92,
      highlights_json: ['Deterministic replay'],
      fit_scenarios: 'Engineering teams',
      tags_json: ['evals'],
      security_report_json: { has_skill_md: false, risk_level: 'low' },
      model_name: 'test-model',
      analyzed_at: '2026-05-05T10:06:00.000Z',
    });
    const oldDaysAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
    await insertRow(db, 'items', {
      id: 43,
      source_id: 1,
      canonical_url: 'https://example.com/old-skip',
      title: 'Old skip noise',
      metadata_json: {},
      status: 'analyzed',
      published_at: oldDaysAgo,
      fetched_at: oldDaysAgo,
    });
    await insertRow(db, 'item_analyses', {
      item_id: 43,
      one_liner: 'Old noise',
      verdict: 'skip',
      score: 20,
      highlights_json: [],
      tags_json: [],
      security_report_json: {},
      model_name: 'test-model',
      analyzed_at: oldDaysAgo,
    });

    const env = createTestEnv({
      DB: db,
      FATHOM_FRONTEND_BASE_URL: 'https://fathom.example.workers.dev',
    });

    // 1. Public GET /api/feed.xml works without Authorization header
    const feedRes = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/feed.xml?pack=ai_agent&minScore=80&limit=10'),
      env
    );
    expect(feedRes.status).toBe(200);
    expect(feedRes.headers.get('Content-Type')).toBe('application/rss+xml; charset=UTF-8');
    expect(feedRes.headers.get('Cache-Control')).toBe(
      'public, max-age=300, s-maxage=1800, stale-while-revalidate=3600'
    );
    const xml = await feedRes.text();
    expect(xml).toContain('<rss version="2.0"');
    expect(xml).toContain('[92分] Agent &amp; Eval &lt;Guide&gt;');
    expect(xml).toContain('<link>https://fathom.example.workers.dev/items/42</link>');
    expect(xml).toContain('<guid isPermaLink="true">https://example.com/signal?x=1&amp;y=2</guid>');
    expect(xml).toContain('<comments>https://fathom.example.workers.dev/items/42</comments>');
    expect(xml).toContain('https://fathom.example.workers.dev/items/42');

    // 2. POST /api/sources/cleanup rejects anonymous (401) and USER (403)
    const anonCleanup = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/sources/cleanup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ olderThanDays: 30 }),
      }),
      env
    );
    expect(anonCleanup.status).toBe(401);
    expect(((await anonCleanup.json()) as { error: string }).error).toBe('AUTH_REQUIRED');

    await env.DB!.prepare("INSERT INTO users (id, github_id, username, role) VALUES (7, '7', 'reader', 'USER')").run();
    const userJwt = await signJwt(
      { subject: 'github:7', id: 7, username: 'reader', displayName: 'Reader', avatarUrl: null, role: 'USER' },
      env.FATHOM_AUTH_JWT_SECRET!
    );
    const userCleanup = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/sources/cleanup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userJwt.token}`,
        },
        body: JSON.stringify({ olderThanDays: 30 }),
      }),
      env
    );
    expect(userCleanup.status).toBe(403);
    expect(((await userCleanup.json()) as { error: string }).error).toBe('FORBIDDEN');

    // 3. POST /api/sources/cleanup succeeds for ADMIN and clamps olderThanDays
    await env.DB!.prepare("INSERT INTO users (id, github_id, username, role) VALUES (1, '1', 'admin', 'ADMIN')").run();
    const adminJwt = await signJwt(
      { subject: 'github:1', id: 1, username: 'admin', displayName: 'Admin', avatarUrl: null, role: 'ADMIN' },
      env.FATHOM_AUTH_JWT_SECRET!
    );
    const adminCleanup = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/sources/cleanup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminJwt.token}`,
        },
        body: JSON.stringify({ olderThanDays: 2 }),
      }),
      env
    );
    expect(adminCleanup.status).toBe(200);
    expect(await adminCleanup.json()).toEqual({ deletedItems: 1, olderThanDays: 7 });
  });

  it('attaches consistent browser security headers on Worker-served HTML routes (/, /weekly, /models, /digest, /sources, and /items/:id)', async () => {
    const { db } = createTestD1({ seedSources: false });
    await insertRow(db, 'sources', {
      id: 1,
      pack_code: 'ai_agent',
      source_type: 'github_search',
      name: 'GitHub',
      endpoint: 'topic:security-headers',
      config_json: {},
      fetch_interval_min: 60,
      enabled: 1,
    });
    await insertRow(db, 'items', {
      id: 736,
      source_id: 1,
      canonical_url: 'https://example.com/valid-item-736',
      title: 'Valid Item',
      metadata_json: {},
      status: 'analyzed',
      published_at: '2026-12-15T08:00:00.000Z',
      fetched_at: '2026-12-15T08:05:00.000Z',
    });
    await insertRow(db, 'item_analyses', {
      item_id: 736,
      one_liner: 'Valid item.',
      title_zh: '测试信号',
      summary_zh: '摘要',
      summary_en: 'Summary.',
      verdict: 'must_read',
      score: 88,
      highlights_json: [],
      tags_json: [],
      security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
      model_name: 'test-model',
      analyzed_at: '2026-12-15T08:10:00.000Z',
    });
    const env = createTestEnv({
      DB: db,
      ASSETS: {
        fetch: vi.fn(async () => {
          return new Response(
            '<!doctype html><html><head><title>Fathom</title></head><body><div id="root"></div></body></html>',
            {
              status: 200,
              headers: { 'Content-Type': 'text/html; charset=utf-8' },
            }
          );
        }),
      } as unknown as Fetcher,
    });

    const expectSecurityHeaders = (res: Response, expectedStatus: number, path: string) => {
      expect(res.status, path).toBe(expectedStatus);
      expect(res.headers.get('X-Content-Type-Options'), path).toBe('nosniff');
      expect(res.headers.get('X-Frame-Options'), path).toBe('DENY');
      expect(res.headers.get('Referrer-Policy'), path).toBe('strict-origin-when-cross-origin');
      expect(res.headers.get('Permissions-Policy'), path).toBe(
        'camera=(), microphone=(), geolocation=()'
      );
    };

    for (const path of ['/', '/weekly', '/models', '/digest', '/sources', '/items/736']) {
      const res = await app.fetch(new Request(`https://radar.manbangbang.com${path}`), env);
      expectSecurityHeaders(res, 200, path);
    }

    const missingRes = await app.fetch(
      new Request('https://radar.manbangbang.com/items/999999'),
      env
    );
    expectSecurityHeaders(missingRes, 404, '/items/999999');
  });

  it('returns 301 to / for bare /items and /items/ (GET/HEAD) while preserving /items/:id and invalid-ID fallback', async () => {
    const assetsFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const pathname = new URL(url).pathname;
      if (pathname === '/') {
        return new Response(
          '<!doctype html><html><head><title>Fathom</title><link rel="canonical" href="https://radar.manbangbang.com/" /></head><body><div id="root"></div></body></html>',
          {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          }
        );
      }
      return new Response(`asset:${pathname}`, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    });

    const { db } = createTestD1({ seedSources: false });
    await insertRow(db, 'sources', {
      id: 1,
      pack_code: 'ai_agent',
      source_type: 'rss',
      name: 'Anthropic Engineering',
      endpoint: 'https://example.com/feed',
      config_json: {},
      fetch_interval_min: 60,
      enabled: 1,
    });
    await insertRow(db, 'items', {
      id: 736,
      source_id: 1,
      canonical_url: 'https://example.com/valid-signal-736',
      title: 'Valid Signal',
      metadata_json: {},
      status: 'analyzed',
      published_at: '2026-12-15T08:00:00.000Z',
      fetched_at: '2026-12-15T08:05:00.000Z',
    });
    await insertRow(db, 'item_analyses', {
      item_id: 736,
      one_liner: 'Valid item.',
      title_zh: '合法信号详情',
      summary_zh: '验证 /items/:id 正常返回 SSR HTML。',
      summary_en: 'Verifies /items/:id still returns SSR HTML.',
      verdict: 'must_read',
      score: 90,
      highlights_json: [],
      tags_json: [],
      security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
      model_name: 'test-model',
      analyzed_at: '2026-12-15T08:10:00.000Z',
    });

    const env = createTestEnv({
      DB: db,
      ASSETS: { fetch: assetsFetch } as unknown as Fetcher,
      FATHOM_FRONTEND_BASE_URL: 'https://radar.manbangbang.com',
    });

    const redirectCases: Array<{ method: 'GET' | 'HEAD'; url: string }> = [
      { method: 'GET', url: 'https://radar.manbangbang.com/items/' },
      { method: 'GET', url: 'https://radar.manbangbang.com/items' },
      { method: 'HEAD', url: 'https://radar.manbangbang.com/items/' },
      { method: 'HEAD', url: 'https://radar.manbangbang.com/items' },
      { method: 'GET', url: 'https://radar.manbangbang.com/items/?utm_source=test' },
    ];

    for (const tc of redirectCases) {
      const res = await app.fetch(new Request(tc.url, { method: tc.method }), env);
      expect(res.status, `${tc.method} ${tc.url}`).toBe(301);
      expect(res.headers.get('Location'), `${tc.method} ${tc.url}`).toBe('/');
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
      expect(await res.text()).toBe('');
    }
    expect(assetsFetch).not.toHaveBeenCalled();

    // Valid positive numeric /items/:id continues returning 200 SSR HTML
    const validItemRes = await app.fetch(
      new Request('https://radar.manbangbang.com/items/736'),
      env
    );
    expect(validItemRes.status).toBe(200);
    expect(validItemRes.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
    const validHtml = await validItemRes.text();
    expect(validHtml).toContain('[90分] 合法信号详情 — Fathom');
    expect(validHtml).toContain(
      '<link rel="canonical" href="https://radar.manbangbang.com/items/736" />'
    );

    // Non-numeric / invalid item IDs return real HTTP 404 with noindex, follow and nav links
    for (const invalidPath of ['/items/not-an-id', '/items/0', '/items/undefined']) {
      const res = await app.fetch(
        new Request(`https://radar.manbangbang.com${invalidPath}`),
        env
      );
      expect(res.status, invalidPath).toBe(404);
      expect(res.headers.get('Cache-Control'), invalidPath).toBe('no-store');
      const body = await res.text();
      expect(body, invalidPath).toContain('<meta name="robots" content="noindex, follow" />');
      expect(body, invalidPath).toContain('<title>404 — 未找到该信号 · Fathom</title>');
      expect(body, invalidPath).toContain('<a href="/">实时信号雷达</a>');
      expect(body, invalidPath).toContain('<a href="/weekly">本周必读 Top 10</a>');
      expect(body, invalidPath).toContain('<a href="/models">新模型速览</a>');
      expect(body, invalidPath).toContain('<a href="/digest">每日简报</a>');
      expect(body, invalidPath).toContain('<a href="/sources">信源目录</a>');
    }
  });
});
