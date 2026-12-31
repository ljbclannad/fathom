import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/index';
import { edgeCacheMiddleware } from '../src/lib/edgeCache';
import { loadModelCatalog, resolveModelsCatalogCacheVersion, seedModelCatalogIfEmpty } from '../src/lib/modelsStore';
import type { AppEnv, WorkerEnv } from '../src/types';
import {
  closeAllTestD1, createTestD1, insertRow, TEST_CONTENT_CACHE_SQL, TEST_INIT_SQL, TEST_SEED_SQL,
} from './helpers/d1Harness';

const legacyLinks = [
  ['gemini-live-duplex-1', 1328],
  ['openai-skydive', 1057],
  ['qwen-image-2-1', 945],
  ['gemini-4-neon', 234],
] as const;

function useNode(store: Map<string, Response>) {
  vi.stubGlobal('caches', {
    default: {
      match: async (key: Request) => store.get(key.url)?.clone(),
      put: async (key: Request, response: Response) => store.set(key.url, response.clone()),
    },
  });
}

function request(db: D1Database, path: string, headers?: Record<string, string>) {
  const env: WorkerEnv = {
    DB: db,
    ASSETS: {
      fetch: async () => new Response('<html><head></head><body><div id="root"></div></body></html>', {
        headers: { ETag: '"bundle-1"' },
      }),
    } as unknown as Fetcher,
  };
  return app.fetch(new Request('https://local.test' + path, { headers }), env);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  closeAllTestD1();
});

describe('模型关联与跨节点缓存', () => {
  it('迁移只清除四个原始关联，可重复应用且不重置版本，每条内容变更仅多写一行', async () => {
    const { db, adapter } = createTestD1({ migrate: false });
    const sql = adapter.rawDb;
    sql.exec(TEST_INIT_SQL);
    sql.exec(TEST_SEED_SQL);
    await seedModelCatalogIfEmpty(db);
    for (const [slug, id] of legacyLinks) {
      sql.prepare('UPDATE model_catalog_entries SET related_item_id = ? WHERE slug = ?').run(id, slug);
    }
    sql.exec("UPDATE model_catalog_entries SET related_item_id = 945 WHERE slug = 'deepseek'");
    sql.exec(TEST_CONTENT_CACHE_SQL);
    const links = sql.prepare('SELECT slug, related_item_id FROM model_catalog_entries WHERE related_item_id IS NOT NULL');
    expect(links.all()).toEqual([{ slug: 'deepseek', related_item_id: 945 }]);
    const objects = sql.prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'trigger')")
      .all().map(row => row.name);
    expect(objects).toContain('content_cache_version');
    for (const table of ['items', 'item_analyses', 'sources', 'daily_digests', 'model_catalog_entries']) {
      for (const action of ['insert', 'update', 'delete']) {
        expect(objects).toContain('cache_' + table + '_' + action);
      }
    }
    sql.exec(`
      UPDATE model_catalog_entries SET related_item_id = 7 WHERE slug = 'openai-skydive';
      UPDATE model_catalog_entries SET source = 'auto_item', related_item_id = 234 WHERE slug = 'gemini-4-neon';
    `);
    const changes = sql.prepare('SELECT total_changes() AS n');
    const before = Number(changes.get()?.n);
    sql.exec(`
      INSERT INTO items (id, canonical_url, title) VALUES (7, 'https://local.test/7', '本地文章');
      UPDATE items SET status = 'failed' WHERE id = 7;
      INSERT INTO item_analyses (item_id, one_liner) VALUES (7, '本地摘要');
    `);
    expect(Number(changes.get()?.n) - before).toBe(6);
    sql.exec(TEST_CONTENT_CACHE_SQL);
    expect(sql.prepare('SELECT * FROM content_cache_version').all()).toEqual([{ id: 1, content: 3, models: 5 }]);
    expect(links.all()).toHaveLength(3);
    const catalog = await loadModelCatalog({ DB: db });
    expect(catalog.response.models.find(m => m.slug === 'openai-skydive')?.relatedItemId).toBe(7);
  });

  it('新库与静态降级均不带旧编号，存量关联按来源、模型标识与编号精确识别', async () => {
    const { db, adapter } = createTestD1({ seedSources: false });
    await seedModelCatalogIfEmpty(db);
    const fresh = await loadModelCatalog({ DB: db });
    const fallback = await loadModelCatalog({});
    for (const [slug, id] of legacyLinks) {
      expect(fresh.response.models.find(m => m.slug === slug)?.relatedItemId).toBeNull();
      expect(fallback.response.models.find(m => m.slug === slug)?.relatedItemId).toBeNull();
      adapter.rawDb.prepare('UPDATE model_catalog_entries SET related_item_id = ? WHERE slug = ?').run(id, slug);
      await insertRow(db, 'items', { id, canonical_url: 'https://local.test/' + id, title: '无关文章' });
    }
    adapter.rawDb.exec(`
      UPDATE model_catalog_entries SET related_item_id = 1328 WHERE slug = 'deepseek';
      UPDATE model_catalog_entries SET related_item_id = 9999 WHERE slug = 'chatgpt';
    `);
    const result = await loadModelCatalog({ DB: db });
    expect(result.fromFallback).toBe(false);
    const ids = new Map(result.response.models.map(m => [m.slug, m.relatedItemId]));
    for (const [slug] of legacyLinks) expect(ids.get(slug)).toBeNull();
    expect(ids.get('deepseek')).toBe(1328);
    expect(ids.get('chatgpt')).toBeNull();
  });

  it('目录、关联文章及成功刷新各自更新模型版本，未关联的写入和失败刷新保持命中', async () => {
    const { db, adapter } = createTestD1({ seedSources: false });
    await seedModelCatalogIfEmpty(db);
    const version = await resolveModelsCatalogCacheVersion(db);
    const nodes = [new Map<string, Response>(), new Map<string, Response>()];
    const paths = ['/api/models?q=deepseek', '/models', '/api/models?category=chat', '/sitemap.xml'];
    for (const node of nodes) {
      useNode(node);
      for (const path of paths) await request(db, path);
    }
    await insertRow(db, 'items', { id: 7, title: '文章', canonical_url: 'https://local.test/7' });
    await insertRow(db, 'model_catalog_refresh_runs', { run_date: '2026-12-29', status: 'error' });
    expect(await resolveModelsCatalogCacheVersion(db)).toBe(version);
    expect((await request(db, paths[0])).headers.get('X-Fathom-Cache')).toBe('HIT');
    expect((await request(db, '/sitemap.xml')).headers.get('X-Fathom-Cache')).toBe('MISS');
    adapter.rawDb.exec("UPDATE model_catalog_entries SET related_item_id = 7 WHERE slug = 'deepseek'");
    for (const node of nodes) {
      useNode(node);
      for (const path of paths) {
        expect((await request(db, path)).headers.get('X-Fathom-Cache')).toBe('MISS');
      }
      expect(await (await request(db, paths[0])).json()).toMatchObject({ models: [{ relatedItemId: 7 }] });
    }
    await insertRow(db, 'item_analyses', { item_id: 7, one_liner: '无关文章', verdict: 'SKIP' });
    useNode(nodes[0]);
    expect(await (await request(db, paths[0])).json()).toMatchObject({ models: [{ relatedItemId: null }] });
    adapter.rawDb.exec("UPDATE item_analyses SET verdict = 'skim' WHERE item_id = 7");
    expect(await (await request(db, paths[0])).json()).toMatchObject({ models: [{ relatedItemId: 7 }] });
    adapter.rawDb.exec('DELETE FROM items WHERE id = 7');
    expect(await (await request(db, paths[0])).json()).toMatchObject({ models: [{ relatedItemId: null }] });
    for (const path of paths) await request(db, path);
    await insertRow(db, 'model_catalog_refresh_runs', { run_date: '2026-12-30', status: 'ok' });
    expect(await resolveModelsCatalogCacheVersion(db)).toMatch(/^2026-12-30-r\d+-m\d+$/);
    for (const path of paths) {
      expect((await request(db, path)).headers.get('X-Fathom-Cache')).toBe('MISS');
    }
  });

  it('新内容写入、状态变更、重新分析与信源错误会使不同节点和参数的旧响应立即失效', async () => {
    const { db, adapter } = createTestD1({ seedSources: false });
    await insertRow(db, 'sources', {
      id: 1, pack_code: 'ai_agent', source_type: 'rss', name: '本地信源', endpoint: 'https://local.test/rss',
    });
    const nodes = [new Map<string, Response>(), new Map<string, Response>()];
    const paths = [
      '/api/items?days=1&excludeSkip=true', '/api/items?q=agent&limit=3', '/api/stats/summary',
      '/api/stats/tags?days=1', '/api/packs', '/api/sources', '/api/sources?pack=ai_agent',
      '/api/digests/weekly', '/api/feed.xml?lang=zh', '/sitemap.xml', '/llms.txt', '/', '/sources', '/weekly',
    ];
    for (const node of nodes) {
      useNode(node);
      for (const path of paths) {
        expect((await request(db, path)).headers.get('X-Fathom-Cache'), path).toBe('MISS');
        expect((await request(db, path)).headers.get('X-Fathom-Cache'), path).toBe('HIT');
      }
    }
    await insertRow(db, 'items', {
      id: 1, source_id: 1, title: 'Agent 新文章', canonical_url: 'https://local.test/news',
    });
    for (const node of nodes) {
      useNode(node);
      for (const path of paths) {
        const res = await request(db, path);
        expect(res.headers.get('X-Fathom-Cache'), path).toBe('MISS');
      }
      expect(await (await request(db, '/api/stats/summary')).json()).toMatchObject({ totalItems: 1 });
      expect(await (await request(db, paths[0])).json()).toMatchObject([{ status: 'pending' }]);
      expect(await (await request(db, paths[1])).json()).toMatchObject([{ id: 1 }]);
      await request(db, '/api/items/1');
    }
    adapter.rawDb.exec("UPDATE items SET status = 'failed' WHERE id = 1");
    useNode(nodes[0]);
    expect(await (await request(db, paths[0])).json()).toMatchObject([{ status: 'failed' }]);
    expect(await (await request(db, '/api/items/1')).json()).toMatchObject({ status: 'failed' });
    const sourcePath = '/api/sources?pack=ai_agent';
    expect(await (await request(db, sourcePath)).json()).toMatchObject([{ lastError: null }]);
    for (const lastError of ['抓取失败', '抓取超时', null]) {
      expect((await request(db, sourcePath)).headers.get('X-Fathom-Cache')).toBe('HIT');
      adapter.rawDb.prepare('UPDATE sources SET last_error = ? WHERE id = 1').run(lastError);
      const updated = await request(db, sourcePath);
      expect(updated.headers.get('X-Fathom-Cache')).toBe('MISS');
      expect(await updated.json()).toMatchObject([{ lastError }]);
    }
    await insertRow(db, 'item_analyses', { item_id: 1, one_liner: '分析', verdict: 'must_read' });
    expect(await (await request(db, '/api/stats/summary')).json()).toMatchObject({ mustReadUnread: 1 });
    await request(db, '/api/packs');
    adapter.rawDb.exec("UPDATE item_analyses SET verdict = 'SKIP' WHERE item_id = 1");
    expect(await (await request(db, '/api/stats/summary')).json()).toMatchObject({ totalItems: 0 });
    expect(await (await request(db, paths[0])).json()).toEqual([]);
    expect(await (await request(db, '/api/packs')).json()).toContainEqual(
      expect.objectContaining({ code: 'ai_agent', itemCount: 0 })
    );
  });

  it('匿名健康检查忽略已缓存的正常响应，实时反映任务失败、恢复和队列变化', async () => {
    const { db } = createTestD1({ seedSources: false });
    const url = 'https://local.test/api/health';
    const cached = Response.json({ status: 'UP', schedule: { queued: 0 } });
    const node = new Map([[url, cached]]);
    useNode(node);
    // 用本地响应模拟任务状态，缓存层不依赖任务表和队列实现。
    const probe = new Hono<AppEnv>();
    let result = { status: 'UP', schedule: { queued: 0 } };
    probe.use('/api/*', edgeCacheMiddleware);
    probe.get('/api/health', c => c.json(result));
    for (const [status, queued] of [['UP', 0], ['UP', 1], ['DEGRADED', 1], ['UP', 1], ['UP', 0]] as const) {
      result = { status, schedule: { queued } };
      const res = await probe.request(url, {}, { DB: db });
      expect(await res.json()).toEqual(result);
      expect(res.headers.get('X-Fathom-Cache')).toBe('BYPASS');
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(node.get(url)).toBe(cached);
    }
  });

  it('日报写入后列表和预渲染页面都返回新内容', async () => {
    const { db } = createTestD1({ seedSources: false });
    useNode(new Map());
    const paths = ['/api/digests?limit=1', '/digest'];
    for (const path of paths) await request(db, path);
    await insertRow(db, 'daily_digests', {
      digest_date: '2026-12-29',
      title: '新版简报',
      summary_markdown: '本地简报内容',
    });
    for (const path of paths) {
      const res = await request(db, path);
      expect(res.headers.get('X-Fathom-Cache')).toBe('MISS');
      expect(await res.text()).toContain(path === '/digest' ? '2026-12-29 每日简报' : '新版简报');
    }
  });

  it('旧库缺少版本表时跳过缓存，不能读取或填充默认版本', async () => {
    const { db, adapter } = createTestD1({ migrate: false });
    adapter.rawDb.exec(TEST_INIT_SQL);
    const node = new Map<string, Response>();
    useNode(node);
    for (const path of ['/api/items', '/api/models', '/', '/models']) {
      const res = await request(db, path);
      expect(res.status).toBe(200);
      expect(res.headers.get('X-Fathom-Cache')).toBe('BYPASS');
      expect(res.headers.get('Cache-Control')).toBe('no-store');
    }
    expect(node.size).toBe(0);
  });

  it('浏览器不复用旧响应，边缘命中只查一次版本，鉴权请求绕过共享缓存', async () => {
    const { db } = createTestD1({ seedSources: false });
    await seedModelCatalogIfEmpty(db);
    const prepare = vi.spyOn(db, 'prepare');
    const credentials: Record<string, string>[] = [
      { Authorization: 'Bearer invalid' },
      { Cookie: 'fathom_session=invalid' },
    ];
    for (const path of ['/api/items', '/api/models', '/api/packs', '/api/stats/summary', '/api/sources', '/', '/models']) {
      const node = new Map<string, Response>();
      useNode(node);
      const miss = await request(db, path);
      expect(miss.headers.get('X-Fathom-Cache')).toBe('MISS');
      expect(miss.headers.get('Cache-Control')).toBe('no-store');
      const cached = [...node.values()][0];
      expect(cached.headers.get('Cache-Control')).toMatch(/^public, max-age=\d+, s-maxage=[1-9]\d*,/);
      prepare.mockClear();
      const hit = await request(db, path === '/' ? '/?ref=test' : path + '?__cv=123&__mv=bogus');
      expect(hit.headers.get('X-Fathom-Cache'), path).toBe('HIT');
      expect(hit.headers.get('Cache-Control')).toBe('no-store');
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(prepare.mock.calls[0][0]).toMatch(/FROM content_cache_version\b[\s\S]*WHERE (v\.)?id = 1$/i);
      prepare.mockImplementationOnce(() => { throw new Error('模拟版本读取超时'); });
      const bypass = await request(db, path);
      expect(bypass.headers.get('X-Fathom-Cache')).toBe('BYPASS');
      expect(bypass.headers.get('Cache-Control')).toBe('no-store');
      expect([...node.values()][0]).toBe(cached);
      for (const headers of credentials) {
        prepare.mockClear();
        const auth = await request(db, path, headers);
        expect(auth.headers.get('X-Fathom-Cache')).toBe('BYPASS');
        expect(auth.headers.get('Cache-Control')).toBe('private, no-store');
        expect(prepare.mock.calls.some(([sql]) => sql.includes('content_cache_version'))).toBe(false);
        expect(node.size).toBe(1);
      }
    }
  });
});
