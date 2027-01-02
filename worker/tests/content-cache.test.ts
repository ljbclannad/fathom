import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/index';
import { d1All } from '../src/dbD1';
import { edgeCacheMiddleware } from '../src/lib/edgeCache';
import { loadModelCatalog, resolveModelsCatalogCacheVersion, seedModelCatalogIfEmpty } from '../src/lib/modelsStore';
import type { AppEnv, WorkerEnv } from '../src/types';
import {
  closeAllTestD1, createTestD1, insertRow, TEST_CONTENT_CACHE_SQL, TEST_EFFECTIVE_TIME_SQL,
  TEST_INIT_SQL, TEST_SEED_SQL,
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
      fetch: async () => new Response('<html><head><link rel="canonical" href="/" /></head><body><div id="root"></div></body></html>', {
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

describe('文章详情的读取保护', () => {
  it('3119 篇中访问 84 个不同详情，旧库可读，迁移后按评分和时间索引查找，三包各取一次候选', async () => {
    const { db, adapter } = createTestD1({ migrate: false });
    const sql = adapter.rawDb;
    sql.exec(TEST_INIT_SQL);
    sql.exec(TEST_CONTENT_CACHE_SQL);
    sql.exec(`
      INSERT INTO sources(id, pack_code, source_type, name, endpoint)
        VALUES (1, 'ai_agent', 'rss', '源1', 'a'), (2, 'dev', 'rss', '源2', 'b'), (3, 'paper', 'rss', '源3', 'c');
      WITH RECURSIVE ids(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM ids WHERE n < 3119)
      INSERT INTO items(id, source_id, title, canonical_url, metadata_json, published_at, fetched_at)
        SELECT n, 1 + n % 3, '文章' || n, 'https://example.org/article/' || n || '/post',
          json_object('external_url', 'https://example.org/article/' || (n - 1) || '/post', 'repo_full_name', 'org/lib_' || n),
          CASE WHEN n % 5 <> 0 THEN strftime('%Y-%m-%dT%H:%M:%fZ', '2026-12-31', '-' || (n % 180) || ' days') END,
          strftime('%Y-%m-%dT%H:%M:%fZ', '2026-12-31', '-' || (n % 180) || ' days') FROM ids;
      INSERT INTO item_analyses(item_id, one_liner, score, verdict, analyzed_at)
        SELECT id, '摘要', 45 + (id * 17) % 56, CASE WHEN id % 11 = 0 THEN 'skip' ELSE 'skim' END, fetched_at FROM items;
    `);
    const before = await (await request(db, '/items/1')).text();
    sql.exec(TEST_EFFECTIVE_TIME_SQL);
    sql.exec(TEST_EFFECTIVE_TIME_SQL);
    const prepare = vi.spyOn(db, 'prepare');
    const node = new Map<string, Response>();
    useNode(node);
    const ids = Array.from({ length: 93 }, (_, i) => i + 1).filter(id => id % 11 !== 0).slice(0, 84);
    for (const id of ids) {
      const res = await request(db, '/items/' + id);
      expect(res.headers.get('X-Fathom-Cache')).toBe('MISS');
      const html = await res.text();
      if (id === 1) expect(html).toBe(before);
      expect(html.match(/href="\/items\/\d+"/g)).toHaveLength(5);
      expect(html).not.toContain(`href="/items/${id}"`);
    }
    const queries = prepare.mock.calls.map(([query]) => query);
    const related = queries.filter(q => q.includes('a.score >= 70'));
    const siblings = queries.filter(q => q.includes('BETWEEN'));
    expect(related).toHaveLength(3);
    expect(siblings).toHaveLength(84);
    for (const [query, index] of [[related[0], 'idx_item_analyses_score'], [siblings[0], 'idx_items_effective_time']]) {
      const plan = sql.prepare('EXPLAIN QUERY PLAN ' + query).all().map(row => row.detail).join('\n');
      expect(plan).toContain(index);
      expect(plan).not.toMatch(/SCAN [ia]\b/);
    }
    prepare.mockClear();
    for (const id of ids) {
      const hit = await request(db, '/items/' + id + '?__cv=wrong');
      expect(hit.headers.get('X-Fathom-Cache')).toBe('HIT');
    }
    expect(prepare).toHaveBeenCalledTimes(84);
    expect(prepare.mock.calls.every(([q]) => q.includes('content_cache_version'))).toBe(true);
  });

  it.each([
    'short',
    'articles/edge-cache-test-2027-01',  // 原 LIKE 模式恰好 50 字节
    'articles/edge-cache-tests-2027-01', // 多一个字母后为 51 字节
    'articles/edge-cache_文',            // URL 编码和通配符转义后为 51 字节
    'articles/2027/01/how-to-cache-article-pages-and-related-signals',
  ])('详情网页与接口在 D1 的 50 字节模式限制下仍能关联并缓存 %s', async (path) => {
    const { db, adapter } = createTestD1({ seedSources: false });
    const sql = adapter.rawDb;
    // Node 的 SQLite 默认允许 50000 字节。仅模拟 D1 的上限，匹配仍由另一条 SQLite 连接执行。
    const nativeLike = createTestD1({ migrate: false }).adapter.rawDb.prepare(
      'SELECT ? LIKE ? ESCAPE ? AS matched'
    );
    sql.function('like', { varargs: true }, (pattern, value, escape) => {
      if (new TextEncoder().encode(String(pattern)).length > 50) {
        throw new Error('LIKE or GLOB pattern too complex');
      }
      return nativeLike.get(value, pattern, escape ?? '\\')?.matched ?? 0;
    });
    const url = new URL(path, 'https://example.invalid/').href;
    sql.prepare(`
      INSERT INTO items(id, title, canonical_url, metadata_json, raw_content) VALUES
        (1, '正文', ?, '{}', '原文'),
        (2, '同一网址', ? || '?utm_source=rss', '{}', ''),
        (3, '讨论外链', 'https://news.ycombinator.com/item?id=3', json_object('external_url', ?), ''),
        (4, '不同事件', ? || '-other', '{}', ''),
        (5, '跳过项', ? || '?utm_source=skip', '{}', '')
    `).run(url, url, url.replace('example.invalid', 'EXAMPLE.INVALID'), url, url);
    sql.exec(`INSERT INTO item_analyses(item_id, one_liner, score, verdict) VALUES
      (2, '摘要', 90, 'skim'), (3, '摘要', 80, 'skim'), (5, '摘要', 99, 'skip')`);
    useNode(new Map());

    const page = await request(db, '/items/1');
    expect(page.headers.get('X-Fathom-Cache')).toBe('MISS');
    expect(await page.text()).toContain('已在 3 个信源同步出现');
    const detail = await request(db, '/api/items/1');
    expect(detail.headers.get('X-Fathom-Cache')).toBe('MISS');
    expect(await detail.json()).toMatchObject({ rawContent: '原文', relatedSignals: [{ id: 2 }, { id: 3 }] });
    for (const route of ['/items/1', '/api/items/1']) {
      expect((await request(db, route)).headers.get('X-Fathom-Cache')).toBe('HIT');
    }
  });

  it('同包共享的六条公开候选按页面排除自身，鉴权绕过，内容修改立即失效', async () => {
    const { db, adapter } = createTestD1({ seedSources: false });
    adapter.rawDb.exec(`
      WITH RECURSIVE ids(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM ids WHERE n < 7)
      INSERT INTO items(id, title, canonical_url, raw_content)
        SELECT n, '文章' || n, 'https://local.test/' || n, '原始全文' FROM ids;
      INSERT INTO item_analyses(item_id, one_liner, score) SELECT id, '摘要', 100 - id FROM items;
    `);
    const node = new Map<string, Response>();
    useNode(node);
    const first = await (await request(db, '/items/1')).text();
    expect(first).toContain('href="/items/6"');
    expect(first).not.toContain('href="/items/1"');
    const prepare = vi.spyOn(db, 'prepare');
    const second = await (await request(db, '/items/2?__cv=bad')).text();
    expect(second).toContain('href="/items/1"');
    expect(second).not.toContain('href="/items/2"');
    expect(prepare.mock.calls.some(([q]) => q.includes('a.score >= 70'))).toBe(false);
    const shared = [...node.keys()].filter(k => k.includes('/.fathom/related-v1'));
    expect(shared).toHaveLength(1);
    const candidates = await node.get(shared[0])!.clone().json<Record<string, unknown>[]>();
    expect(candidates.map(r => r.id)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(Object.keys(candidates[0]).sort()).toEqual(['id', 'score', 'sourceName', 'title', 'titleZh']);
    const matches = vi.spyOn(caches.default, 'match');
    const puts = vi.spyOn(caches.default, 'put');
    for (const path of ['/items/3', '/api/items/3']) {
      const auth = await request(db, path, { Cookie: 'fathom_session=invalid' });
      expect(auth.headers.get('Cache-Control')).toBe('private, no-store');
    }
    expect(matches).not.toHaveBeenCalled();
    expect(puts).not.toHaveBeenCalled();
    adapter.rawDb.exec("UPDATE item_analyses SET verdict = 'skip' WHERE item_id = 1");
    const updated = await (await request(db, '/items/2')).text();
    expect(updated).not.toContain('href="/items/1"');
    expect(updated).toContain('href="/items/7"');
    expect((await request(db, '/items/1')).status).toBe(404);
    expect((await request(db, '/api/items/2?ref=a')).headers.get('X-Fathom-Cache')).toBe('MISS');
    expect((await request(db, '/api/items/2?ref=b')).headers.get('X-Fathom-Cache')).toBe('HIT');
  });

  it('同一地址六分钟内大量访问冷详情只省略附加信息，保留收录、正文、热缓存和其他访客', async () => {
    const start = Date.parse('2026-12-20T12:00:00Z');
    const now = vi.spyOn(Date, 'now').mockReturnValue(start);
    const { db, adapter } = createTestD1({ seedSources: false });
    adapter.rawDb.exec(`
      WITH RECURSIVE ids(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM ids WHERE n < 62)
      INSERT INTO items(id, title, canonical_url, raw_content)
        SELECT n, '文章' || n, 'https://local.test/' || n, '原始全文' FROM ids;
      INSERT INTO item_analyses(item_id, one_liner, score) SELECT id, '摘要', 90 FROM items;
    `);
    const node = new Map<string, Response>();
    useNode(node);
    const headers = { 'CF-Connecting-IP': '192.0.2.1', 'User-Agent': 'Googlebot' };
    for (let id = 1; id <= 60; id++) {
      now.mockReturnValue(start + id * 4000);
      const response = await request(db, '/items/' + id, headers);
      expect(response.headers.get('X-Fathom-Cache')).toBe('MISS');
    }
    expect((await request(db, '/items/1', headers)).headers.get('X-Fathom-Cache')).toBe('HIT');
    const prepare = vi.spyOn(db, 'prepare');
    const page = await request(db, '/items/61', headers);
    expect(page.status).toBe(200);
    expect(page.headers.get('X-Fathom-Cache')).toBe('BYPASS');
    const html = await page.text();
    expect(html).toContain('文章61');
    expect(html).toContain('rel="canonical" href="https://local.test/items/61"');
    expect(html).toContain('TechArticle');
    expect(html).not.toContain('noindex');
    expect(html).not.toContain('相关高分信号');
    const detail = await request(db, '/api/items/61', headers);
    expect(detail.headers.get('Cache-Control')).toBe('no-store');
    expect(detail.headers.get('X-Fathom-Cache')).toBe('BYPASS');
    expect(await detail.json()).toMatchObject({ id: 61, rawContent: '原始全文', relatedSignals: [] });
    expect(prepare).toHaveBeenCalledTimes(4);
    expect(prepare.mock.calls.every(([q]) => q.includes('content_cache_version') || q.includes('WHERE i.id = ?'))).toBe(true);
    const other = await request(db, '/items/61', { 'CF-Connecting-IP': '192.0.2.2' });
    expect(await other.text()).toContain('相关高分信号');
    now.mockReturnValue(start + 365_000);
    expect(await (await request(db, '/items/62', headers)).text()).toContain('相关高分信号');
  });

  it('按现有 D1 结果在实例内预警，达到软预算时只读正文，UTC 次日恢复', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-21T23:59:58Z'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { db, adapter } = createTestD1({ seedSources: false });
    adapter.rawDb.exec(`
      INSERT INTO items(id, title, canonical_url, raw_content) VALUES
        (1, '原文', 'https://local.test/1', '文章内容'), (2, '推荐', 'https://local.test/2', '');
      INSERT INTO item_analyses(item_id, one_liner, score) VALUES (2, '摘要', 90);
    `);
    const prepare = vi.spyOn(db, 'prepare');
    for (const rows_read of [3_500_000, 1, 499_999]) {
      prepare.mockReturnValueOnce({
        all: async () => ({ results: [], meta: { rows_read } }),
      } as unknown as D1PreparedStatement);
      await d1All(db, 'SELECT 1');
      if (rows_read === 1) {
        expect(warn).toHaveBeenCalledTimes(1);
        expect(await (await request(db, '/items/1')).text()).toContain('相关高分信号');
      }
    }
    expect(warn).toHaveBeenCalledTimes(2);
    prepare.mockClear();
    const node = new Map<string, Response>();
    useNode(node);
    expect(await (await request(db, '/items/1')).text()).not.toContain('相关高分信号');
    const detail = await request(db, '/api/items/1');
    expect(await detail.json()).toMatchObject({ rawContent: '文章内容' });
    expect(prepare).toHaveBeenCalledTimes(4);
    expect(node.size).toBe(0);
    now.mockReturnValue(Date.parse('2026-12-22T00:00:01Z'));
    expect(await (await request(db, '/items/1')).text()).toContain('相关高分信号');
    expect((await request(db, '/items/1')).headers.get('X-Fathom-Cache')).toBe('HIT');
  });

  it('关联查询触发日限额保留已读正文，不缓存降级结果，正文也不可读时返回可重试的 503', async () => {
    const start = Date.parse('2026-12-23T10:00:00Z');
    const now = vi.spyOn(Date, 'now').mockReturnValue(start);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { db, adapter } = createTestD1({ seedSources: false });
    adapter.rawDb.exec(`
      INSERT INTO items(id, title, canonical_url, raw_content) VALUES
        (1, '原文', 'https://github.com/org/project', '完整正文'),
        (2, '同一事件', 'https://github.com/org/project/releases', '');
      INSERT INTO item_analyses(item_id, one_liner, score) VALUES (2, '摘要', 90);
    `);
    const node = new Map<string, Response>();
    useNode(node);
    const original = db.prepare.bind(db);
    let failing = 'BETWEEN';
    const prepare = vi.spyOn(db, 'prepare').mockImplementation(sql => {
      if (sql.includes(failing)) throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit.");
      return original(sql);
    });
    const detail = await request(db, '/api/items/1');
    expect(detail.status).toBe(200);
    expect(detail.headers.get('X-Fathom-Cache')).toBe('BYPASS');
    expect(await detail.json()).toMatchObject({ rawContent: '完整正文', relatedSignals: [] });
    expect(node.size).toBe(0);
    prepare.mockClear();
    const during = await request(db, '/items/1');
    expect(await during.text()).toContain('原文');
    expect(during.headers.get('X-Fathom-Cache')).toBe('BYPASS');
    expect(prepare).toHaveBeenCalledTimes(2);
    failing = 'WHERE i.id = ?';
    for (const path of ['/items/1', '/api/items/1']) {
      const unavailable = await request(db, path);
      expect(unavailable.status).toBe(503);
      expect(unavailable.headers.get('Cache-Control')).toBe('no-store');
      expect(unavailable.headers.get('Retry-After')).toBe('300');
      expect(await unavailable.text()).not.toContain('D1_ERROR');
    }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(node.size).toBe(0);
    prepare.mockRestore();
    now.mockReturnValue(start + 301_000);
    expect(await (await request(db, '/items/1')).text()).toContain('多源共振');
    const recovered = await request(db, '/api/items/1');
    expect(recovered.headers.get('X-Fathom-Cache')).toBe('MISS');
    expect(await recovered.json()).toMatchObject({ relatedSignals: [{ id: 2 }] });
  });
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
