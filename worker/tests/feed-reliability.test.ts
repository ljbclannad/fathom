import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runFetchCycle, SubrequestBudget } from '../src/collectors/pipeline';
import { d1All, d1First } from '../src/dbD1';
import worker, { DAILY_MODELS_REFRESH_CRON, MAIN_FETCH_CRON } from '../src/index';
import { runDailyModelsRefresh } from '../src/lib/modelsRefresh';
import { queryModelsCatalogUpdatedAt, resolveModelsCatalogCacheVersion } from '../src/lib/modelsStore';
import { healthRoutes } from '../src/routes/health';
import type { WorkerEnv } from '../src/types';
import { closeAllTestD1, createFailingD1, createTestD1, insertRow } from './helpers/d1Harness';

const ASSETS = { fetch: vi.fn() } as unknown as Fetcher;
const HOUR = 3_600_000;
const NOW = Date.parse('2027-01-01T05:00:00Z');
const url = 'https://example.test/article';
const page = '<a href="/article">测试文章标题</a>';

async function seed(db: D1Database, id = 1, interval = 60) {
  await insertRow(db, 'sources', {
    id, pack_code: 'ai_agent', source_type: 'web_index', name: '测试源' + id,
    endpoint: 'https://example.test/' + id, fetch_interval_min: interval,
  });
}

async function scheduled(env: WorkerEnv, cron = MAIN_FETCH_CRON) {
  const tasks: Promise<unknown>[] = [];
  await worker.scheduled(
    { cron, scheduledTime: Date.now() } as ScheduledController, env,
    { waitUntil: (task: Promise<unknown>) => tasks.push(task) } as unknown as ExecutionContext
  );
  await Promise.all(tasks);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(page));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  closeAllTestD1();
});

describe('跨轮抓取和分析预算', () => {
  it('有积压的 32 个源与空队列源按到期顺序轮转，慢源仍能追加新候选并推进旧队列', async () => {
    const { db } = createTestD1({ seedSources: false });
    for (let id = 1; id <= 54; id++) {
      await seed(db, id);
      await insertRow(db, 'source_attempts', {
        source_id: id, attempted_at: new Date(NOW - (id <= 34 ? 25 : 2) * HOUR),
      });
      // 34 个超期源中 32 个积压 144 条，其余 20 个源中 3 个积压 5 条。
      const queued = id <= 32 ? (id <= 16 ? 5 : 4) : ({ 35: 2, 36: 2, 37: 1 }[id] ?? 0);
      for (let n = 0; n < queued; n++) {
        const canonicalUrl = `https://example.test/${id}/old-${n}`;
        await insertRow(db, 'fetch_candidates', {
          source_id: id, canonical_url: canonicalUrl,
          signal_json: JSON.stringify({ canonicalUrl, title: '旧候选' + n }),
        });
      }
    }
    const completed: number[] = [];
    vi.mocked(fetch).mockImplementation(async input => {
      const id = Number(String(input).split('/').pop());
      if (id === 1) await new Promise(resolve => setTimeout(resolve, 5));
      completed.push(id);
      return new Response((id <= 32 ? ['old-0', 'new', 'new'] : ['new']).map(path =>
        `<a href="${input}/${path}">测试文章标题</a>`).join(''));
    });
    for (let tick = 0; tick < 6; tick++) {
      vi.setSystemTime(NOW + tick * HOUR);
      const budget = new SubrequestBudget(36, 4);
      const result = await runFetchCycle({ ASSETS, DB: db }, { budget });
      expect(result.sourcesProcessed).toBe(10);
      expect(result.itemsAnalyzed).toBe(6);
      expect(budget.consumed).toBeLessThanOrEqual(36);
      if (tick === 0) {
        expect(completed.indexOf(1)).toBeGreaterThan(completed.indexOf(2));
        expect(await d1First(db, 'SELECT COUNT(*) AS n FROM fetch_candidates WHERE source_id = 1'))
          .toEqual({ n: 5 });
        expect(await d1First(db, 'SELECT canonical_url FROM items WHERE source_id = 1'))
          .toEqual({ canonical_url: 'https://example.test/1/old-0' });
      }
    }
    expect(vi.mocked(fetch).mock.calls.slice(0, 54).map(([input]) => String(input)))
      .toEqual(Array.from({ length: 54 }, (_, i) => `https://example.test/${i + 1}`));
    expect(await d1First(db, "SELECT COUNT(*) AS n FROM items WHERE canonical_url LIKE '%/old-0' AND source_id <= 32"))
      .toEqual({ n: 32 });
    expect(await d1First(db, "SELECT COUNT(*) AS n FROM fetch_candidates WHERE canonical_url LIKE '%/new' AND source_id <= 32"))
      .toEqual({ n: 32 });
  });

  it('持续新增时每源最多积压十五条，重复网址不占余量，满队列继续抓取并保留队首', async () => {
    const { db } = createTestD1({ seedSources: false });
    await seed(db);
    vi.mocked(fetch).mockImplementation(async () => new Response(
      Array.from({ length: 10 }, (_, n) =>
        `<a href="/story-${n < 5 ? n : Date.now() + n}">测试文章标题</a>`).join('')
    ));
    for (let tick = 0; tick < 3; tick++) {
      vi.setSystemTime(NOW + tick * HOUR);
      const summary = await runFetchCycle({ ASSETS, DB: db }, { maxNewItems: 0 });
      expect(summary.sourcesProcessed).toBe(1);
      expect(await d1First(db, 'SELECT COUNT(*) AS n FROM fetch_candidates'))
        .toEqual({ n: tick === 0 ? 10 : 15 });
    }
    vi.setSystemTime(NOW + 3 * HOUR);
    await runFetchCycle({ ASSETS, DB: db });
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(await d1First(db, 'SELECT canonical_url FROM items ORDER BY id LIMIT 1'))
      .toEqual({ canonical_url: 'https://example.test/story-0' });
    expect(await d1First(db, 'SELECT COUNT(*) AS n FROM fetch_candidates')).toEqual({ n: 12 });
  });

  it('十源各三条，首轮六源，五轮处理完已从上游消失的三十条', async () => {
    const { db } = createTestD1({ seedSources: false });
    for (let id = 1; id <= 10; id++) await seed(db, id);
    vi.mocked(fetch).mockImplementation(async (input) => {
      const links = [1, 2, 3].map(n => `<a href="${input}/${n}">测试文章标题</a>`);
      return new Response(Date.now() === NOW ? links.join('') : '<main></main>');
    });
    for (let tick = 0; tick < 5; tick++) {
      vi.setSystemTime(NOW + tick * HOUR);
      const budget = new SubrequestBudget(36, 1);
      const summary = await runFetchCycle({ ASSETS, DB: db }, { budget });
      expect(summary.itemsAnalyzed).toBe(6);
      const live = await healthRoutes.request('/?live=1', {}, { ASSETS, DB: db });
      expect(await live.json()).toMatchObject({
        schedule: { batchSize: 10, maxNewItems: 6, queued: 30 - (tick + 1) * 6 },
      });
      expect(budget.consumed).toBeLessThanOrEqual(36);
      const rows = await d1All<{ source_id: number }>(db, 'SELECT source_id FROM items ORDER BY id');
      expect(new Set(rows.slice(-6).map(row => row.source_id)).size).toBe(6);
      expect(new Set(rows.map(row => row.source_id)).size).toBe(Math.min(10, (tick + 1) * 6));
    }
    expect(await d1First(db, 'SELECT COUNT(*) AS n FROM item_analyses')).toEqual({ n: 30 });
  });

  it('短 RSS 和模型调用共用额度，先保证六个源的分析再补全文本', async () => {
    const { db } = createTestD1({ seedSources: false });
    for (let id = 1; id <= 10; id++) {
      await insertRow(db, 'sources', {
        id, pack_code: 'ai_agent', source_type: 'rss', name: '订阅源' + id,
        endpoint: 'https://example.test/rss/' + id,
      });
    }
    let llmCalls = 0;
    vi.mocked(fetch).mockImplementation(async input => {
      const endpoint = String(input);
      if (endpoint.includes('/chat/completions')) {
        llmCalls++;
        return Response.json({ choices: [{ message: { content: '{}' } }] });
      }
      if (!endpoint.includes('/rss/')) return new Response('<main/>');
      const id = endpoint.split('/').pop();
      const posts = [1, 2, 3].map(n =>
        `<item><title>短文标题</title><link>https://example.test/${id}/${n}</link></item>`
      );
      return new Response(`<rss version="2.0"><channel>${posts.join('')}</channel></rss>`);
    });
    const budget = new SubrequestBudget(36, 2);
    const env = { ASSETS, DB: db, FATHOM_LLM_API_KEY: 'mock', FATHOM_LLM_BASE_URL: 'https://llm.test' };
    const summary = await runFetchCycle(env, { budget });
    expect(summary.itemsAnalyzed).toBe(6);
    expect(await d1First(db, 'SELECT COUNT(DISTINCT source_id) AS n FROM items')).toEqual({ n: 6 });
    expect(llmCalls).toBe(6);
    expect(budget.consumed).toBeLessThanOrEqual(36);
    expect(vi.mocked(fetch).mock.calls.length).toBeLessThanOrEqual(18);
  });

  it('HN 超时后在首抓全部结束后只补试一次，恢复时不留下错误', async () => {
    const { db } = createTestD1({ seedSources: false });
    await insertRow(db, 'sources', {
      id: 1, pack_code: 'ai_agent', source_type: 'hn', name: 'HN', endpoint: 'agent',
    });
    for (let id = 2; id <= 4; id++) await seed(db, id);
    vi.mocked(fetch).mockRejectedValueOnce(new DOMException('私密地址', 'TimeoutError'))
      .mockImplementation(async input => String(input).includes('algolia')
        ? Response.json({ hits: [] }) : new Response('<main/>'));
    const budget = new SubrequestBudget(36);
    const summary = await runFetchCycle({ ASSETS, DB: db }, { budget });
    expect(summary).toMatchObject({ status: 'ok', sourcesProcessed: 4, errors: [] });
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(vi.mocked(fetch).mock.calls[4][0]).toContain('hn.algolia.com');
    expect(budget.consumed).toBe(9);
    expect(await d1First(db, 'SELECT last_error FROM sources WHERE id=1')).toEqual({ last_error: null });
  });

  it.each([
    ['日摘要生成后只够六篇分析', 8, 0, 6],
    ['超过补试时间窗口', 0, 23_000, 6],
    ['多个 HN 源超时仍全轮只补一次', 0, 0, 7],
  ] as const)('%s', async (_, initial, elapsed, expectedCalls) => {
    const { db } = createTestD1({ seedSources: false });
    for (let id = 1; id <= 6; id++) {
      await insertRow(db, 'sources', {
        id, pack_code: 'ai_agent', source_type: 'hn', name: 'HN' + id, endpoint: 'agent' + id,
      });
    }
    vi.mocked(fetch).mockImplementation(async () => {
      vi.setSystemTime(NOW + elapsed);
      throw new DOMException('私密地址', 'TimeoutError');
    });
    const budget = new SubrequestBudget(36, initial);
    const summary = await runFetchCycle({ ASSETS, DB: db, FATHOM_LLM_API_KEY: 'mock' }, { budget });
    expect(fetch).toHaveBeenCalledTimes(expectedCalls);
    expect(budget.consumed).toBe(initial + 4 + expectedCalls);
    expect(budget.remaining()).toBeGreaterThanOrEqual(6 * 3);
    expect(summary.status).toBe('error');
    expect(summary.errors).toHaveLength(6);
    expect(await d1First(db, "SELECT COUNT(*) AS n FROM sources WHERE last_error='抓取超时'")).toEqual({ n: 6 });
  });

  it('单独指定信源时也不能突破剩余额度', async () => {
    const { db } = createTestD1({ seedSources: false });
    await seed(db);
    const budget = new SubrequestBudget(4);
    await runFetchCycle({ ASSETS, DB: db }, { sourceId: 1, budget });
    expect(fetch).not.toHaveBeenCalled();
    expect(budget.consumed).toBe(4);
  });

  it('HN 返回 HTTP 错误时不重试', async () => {
    const { db } = createTestD1({ seedSources: false });
    await insertRow(db, 'sources', {
      id: 1, pack_code: 'ai_agent', source_type: 'hn', name: 'HN', endpoint: 'agent',
    });
    vi.mocked(fetch).mockResolvedValueOnce(new Response('', { status: 429 }));
    const summary = await runFetchCycle({ ASSETS, DB: db });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(summary.errors).toEqual(['HN：抓取失败（HTTP 429）']);
  });

  it('不提前抓取，失败不覆盖上次成功，空结果能消除错误', async () => {
    const { db } = createTestD1({ seedSources: false });
    await seed(db, 1, 120);
    vi.mocked(fetch).mockResolvedValueOnce(new Response('<main/>'))
      .mockRejectedValueOnce(new DOMException('私密地址', 'TimeoutError'))
      .mockResolvedValueOnce(new Response('<main/>'));
    expect((await runFetchCycle({ ASSETS, DB: db })).errors).toEqual([]);
    vi.setSystemTime(NOW + HOUR);
    expect((await runFetchCycle({ ASSETS, DB: db })).sourcesProcessed).toBe(0);
    vi.setSystemTime(NOW + 2 * HOUR);
    expect((await runFetchCycle({ ASSETS, DB: db })).errors).toHaveLength(1);
    expect(await d1First(db, 'SELECT last_error, last_fetched_at FROM sources')).toEqual({
      last_error: expect.stringMatching(/超时/), last_fetched_at: new Date(NOW).toISOString(),
    });
    vi.setSystemTime(NOW + 4 * HOUR);
    expect((await runFetchCycle({ ASSETS, DB: db })).errors).toEqual([]);
    expect(await d1First(db, 'SELECT last_error FROM sources')).toEqual({ last_error: null });
  });

  it('并发只抓取和处理一次，跨源相同网址只入库一次', async () => {
    const { db } = createTestD1({ seedSources: false });
    await seed(db);
    await seed(db, 2);
    const results = await Promise.all([runFetchCycle({ ASSETS, DB: db }), runFetchCycle({ ASSETS, DB: db })]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(results.filter(r => r.alreadyRunning)).toHaveLength(1);
    expect(await d1First(db, 'SELECT COUNT(*) AS n FROM item_analyses')).toEqual({ n: 1 });
  });

  it('写分析失败后不受网址去重阻挡，退避后并发只重试一次并共享上限', async () => {
    const { db, adapter } = createTestD1({ seedSources: false });
    await seed(db);
    adapter.rawDb.exec(`CREATE TRIGGER fail_write BEFORE INSERT ON item_analyses
      WHEN NEW.item_id = 1 AND (SELECT COUNT(*) FROM sources) = 1
      BEGIN SELECT RAISE(ABORT, '私密数据库信息'); END;`);
    const env = { ASSETS, DB: db, FATHOM_CRON_MAX_NEW_ITEMS: '1' };
    const first = await runFetchCycle(env);
    expect(first.itemsAnalyzed).toBe(0);
    expect(await d1First(db, 'SELECT status FROM items')).toEqual({ status: 'failed' });
    await seed(db, 2);
    vi.mocked(fetch).mockImplementation(async () => new Response(page + '<a href="/new">全新文章标题</a>'));
    vi.setSystemTime(NOW + HOUR);
    const results = await Promise.all([runFetchCycle(env), runFetchCycle(env)]);
    expect(await d1First(db, 'SELECT status FROM items WHERE id = 1')).toEqual({ status: 'analyzed' });
    expect(results.reduce((sum, r) => sum + r.itemsAnalyzed, 0)).toBe(1);
    expect(first.errors).toHaveLength(1);
    expect(JSON.stringify(first)).not.toContain('私密');
  });

  it('重试最多两次，按一小时、两小时退避，预算不足时不占用机会', async () => {
    const { db, adapter } = createTestD1({ seedSources: false });
    await seed(db, 1, 1440);
    adapter.rawDb.exec(`CREATE TRIGGER fail_write BEFORE INSERT ON item_analyses
      BEGIN SELECT RAISE(ABORT, '写入失败'); END;`);
    const env = { ASSETS, DB: db, FATHOM_LLM_API_KEY: 'mock', FATHOM_LLM_BASE_URL: 'https://llm.test' };
    vi.mocked(fetch).mockImplementation(async input => String(input).includes('/chat/completions')
      ? Response.json({ choices: [{ message: { content: '{}' } }] }) : new Response(page));
    expect((await runFetchCycle(env)).status).toBe('error');
    vi.setSystemTime(NOW + HOUR);
    const budget = new SubrequestBudget(6);
    expect((await runFetchCycle(env, { budget })).retries).toBe(0);
    expect(budget.consumed).toBeLessThanOrEqual(6);
    for (const [hour, retries] of [[1, 1], [2, 0], [3, 1], [6, 0]]) {
      vi.setSystemTime(NOW + hour * HOUR);
      expect((await runFetchCycle(env)).retries).toBe(retries);
    }
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(await d1First(db, 'SELECT attempts FROM analysis_retries')).toEqual({ attempts: 2 });
  });

  it('信源超过批次时，失败和新源均轮转，额度耗尽不推进未请求的源', async () => {
    const { db } = createTestD1({ seedSources: false });
    for (let id = 1; id <= 5; id++) await seed(db, id);
    vi.mocked(fetch).mockImplementation(async input =>
      new Response('<main/>', { status: String(input).endsWith('/1') ? 503 : 200 }));
    const env = { ASSETS, DB: db };
    expect((await runFetchCycle(env, { subrequestLimit: 6 })).sourcesProcessed).toBe(2);
    expect(await d1All(db, 'SELECT source_id FROM source_attempts ORDER BY source_id'))
      .toEqual([{ source_id: 1 }, { source_id: 2 }]);
    for (let tick = 1; tick <= 2; tick++) {
      vi.setSystemTime(NOW + tick * HOUR);
      await runFetchCycle(env, { batchSize: 2 });
    }
    expect(vi.mocked(fetch).mock.calls.map(([input]) => String(input).slice(-1)))
      .toEqual(['1', '2', '3', '4', '5', '1']);
  });

  it('候选批次写入失败时不清空旧错误或推进时间，重跑后恢复', async () => {
    const { db, adapter } = createTestD1({ seedSources: false });
    await seed(db);
    adapter.rawDb.exec(`UPDATE sources SET last_error='抓取超时';
      CREATE TRIGGER fail_enqueue BEFORE INSERT ON fetch_candidates
      WHEN (SELECT COUNT(*) FROM sources) = 1
      BEGIN SELECT RAISE(ABORT, '写入失败'); END;`);
    const env = { ASSETS, DB: db };
    await expect(runFetchCycle(env)).rejects.toThrow('写入失败');
    expect(await d1First(db, 'SELECT last_error, last_fetched_at FROM sources'))
      .toEqual({ last_error: '抓取超时', last_fetched_at: null });
    expect(await d1First(db, 'SELECT status, lease_until FROM task_status'))
      .toEqual({ status: 'error', lease_until: null });
    await seed(db, 2);
    expect((await runFetchCycle(env)).itemsAnalyzed).toBe(1);
  });

  it('模型超时使用已有规则评分时，保留分析并报告降级', async () => {
    const { db } = createTestD1({ seedSources: false });
    await seed(db);
    vi.mocked(fetch).mockResolvedValueOnce(new Response(page))
      .mockRejectedValueOnce(new DOMException('私密信息', 'TimeoutError'));
    const env = { ASSETS, DB: db, FATHOM_LLM_API_KEY: 'mock', FATHOM_LLM_BASE_URL: 'https://llm.test' };
    const summary = await runFetchCycle(env);
    expect(summary).toMatchObject({ status: 'partial', itemsAnalyzed: 1 });
    expect(await (await healthRoutes.request('/?live=1', {}, env)).json()).toMatchObject({ status: 'DEGRADED' });
    expect(summary.errors).toHaveLength(1);
    expect(JSON.stringify(summary)).not.toContain('私密');
  });

  it('仅恢复近期滞留记录，跳过新鲜、历史、已分析及禁用源记录', async () => {
    const { db } = createTestD1({ seedSources: false });
    await seed(db);
    await seed(db, 2);
    await db.prepare('UPDATE sources SET enabled = 0 WHERE id = 2').run();
    for (const [id, age] of [2, 0, 100, 4, 3].entries()) {
      await insertRow(db, 'items', {
        id: id + 1, source_id: id === 3 ? 2 : 1, canonical_url: url + id, title: '待分析',
        fetched_at: new Date(NOW - age * HOUR), status: 'pending',
      });
    }
    await insertRow(db, 'item_analyses', { item_id: 5, one_liner: '保留原分析' });
    vi.mocked(fetch).mockResolvedValueOnce(new Response('<main/>'));
    await runFetchCycle({ ASSETS, DB: db });
    expect(await d1All(db, 'SELECT item_id FROM item_analyses ORDER BY item_id'))
      .toEqual([{ item_id: 1 }, { item_id: 5 }]);
  });
});

describe('调度告警', () => {
  it('租约生效期间显示运行中，超时告警，下一轮可以接管', async () => {
    const { db } = createTestD1({ seedSources: false });
    const env = { ASSETS, DB: db };
    await insertRow(db, 'task_status', {
      task: 'fetch', status: 'running', updated_at: new Date(NOW), lease_until: new Date(NOW + 60_000),
    });
    const active = await healthRoutes.request('/?live=1', {}, env);
    expect(await active.json()).toMatchObject({ pipelineRunning: true });
    expect(active.headers.get('Cache-Control')).toBe('no-store');
    vi.setSystemTime(NOW + HOUR);
    const stale = await healthRoutes.request('/?live=1', {}, env);
    expect(await stale.json()).toMatchObject({
      status: 'DEGRADED', pipelineRunning: false, tasks: [{ status: 'stale' }],
    });
    expect((await runFetchCycle(env)).alreadyRunning).toBe(false);
    expect(await (await healthRoutes.request('/?live=1', {}, env)).json())
      .toMatchObject({ status: 'UP', pipelineRunning: false });
  });

  it('部分失败保留最近成功时间，恢复后解除告警，调度停止后提示过期', async () => {
    const { db } = createTestD1({ seedSources: false });
    const env = { ASSETS, DB: db };
    for (const id of [1, 2]) await seed(db, id);
    vi.mocked(fetch).mockImplementation(async () => new Response('<main/>'));
    await scheduled(env);
    vi.setSystemTime(NOW + HOUR);
    vi.mocked(fetch).mockRejectedValueOnce(new Error('内部信息'));
    await scheduled(env);
    expect(await d1First(db, "SELECT status, last_success_at, failures FROM task_status WHERE task='hourly'"))
      .toEqual({ status: 'partial', last_success_at: new Date(NOW).toISOString(), failures: 1 });
    expect(await (await healthRoutes.request('/?live=1', {}, env)).json()).toMatchObject({
      status: 'UP', tasks: expect.arrayContaining([
        expect.objectContaining({ task: 'hourly', status: 'partial', issue: 'source' }),
      ]),
    });
    const [{ run_id: fetchRun }, { run_id: hourlyRun }] = await d1All<{ run_id: string }>(db,
      "SELECT run_id FROM task_status WHERE task IN ('fetch','hourly') ORDER BY task");
    expect(fetchRun).toBeTruthy();
    expect(fetchRun).toBe(hourlyRun);
    await runFetchCycle(env, { sourceId: 1 });
    expect(await d1First(db, "SELECT run_id FROM task_status WHERE task='fetch'")).toEqual({ run_id: null });
    vi.setSystemTime(NOW + 2 * HOUR);
    await scheduled(env);
    expect(await (await healthRoutes.request('/?live=1', {}, env)).json()).toMatchObject({ status: 'UP' });
    vi.setSystemTime(NOW + 5 * HOUR);
    expect(await (await healthRoutes.request('/?live=1', {}, env)).json()).toMatchObject({
      status: 'DEGRADED', tasks: expect.arrayContaining([expect.objectContaining({ task: 'hourly', status: 'stale' })]),
    });
  });

  it('多个源失败或分析降级仍影响整体健康', async () => {
    const { db } = createTestD1({ seedSources: false });
    const env = { ASSETS, DB: db };
    for (const id of [1, 2, 3]) await seed(db, id);
    vi.mocked(fetch).mockRejectedValueOnce(new Error()).mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce(new Response('<main/>'));
    await scheduled(env);
    expect(await (await healthRoutes.request('/?live=1', {}, env)).json()).toMatchObject({
      status: 'DEGRADED', tasks: expect.arrayContaining([
        expect.objectContaining({ task: 'hourly', status: 'partial', issue: null, failures: 2 }),
      ]),
    });
  });

  it('网页索引 HTTP 错误可发现，调度拒绝全失败，健康状态不泄露上游详情', async () => {
    const { db } = createTestD1({ seedSources: false });
    await seed(db);
    vi.mocked(fetch).mockResolvedValueOnce(new Response('私密响应', { status: 503 }));
    await expect(scheduled({ ASSETS, DB: db })).rejects.toThrow();
    const result = await healthRoutes.request('/?live=1', {}, { ASSETS, DB: db });
    const body = await result.text();
    expect(body).toContain('DEGRADED');
    expect(body).not.toContain('私密');
    expect(await d1First(db, 'SELECT last_fetched_at, last_error FROM sources')).toEqual({
      last_fetched_at: null, last_error: expect.stringContaining('503'),
    });
  });

  it('队列读写故障只影响当前调度，恢复后无新目标也不覆盖历史推送结果', async () => {
    const { db } = createTestD1({ seedSources: false });
    const env = { ASSETS, DB: db };
    await insertRow(db, 'task_status', {
      task: 'indexNow', status: 'partial', updated_at: new Date(NOW - HOUR), issue: 'history', failures: 1,
    });
    const prepare = db.prepare.bind(db);
    const broken = vi.spyOn(db, 'prepare').mockImplementation(sql => {
      if (sql.includes('INSERT INTO indexnow_sites')) throw new Error('内部错误');
      return prepare(sql);
    });
    await expect(scheduled(env)).rejects.toThrow();
    broken.mockRestore();
    expect(await (await healthRoutes.request('/?live=1', {}, env)).json()).toMatchObject({
      status: 'DEGRADED', tasks: expect.arrayContaining([
        expect.objectContaining({ task: 'hourly', status: 'error', issue: 'queue' }),
      ]),
    });
    vi.setSystemTime(NOW + HOUR);
    await scheduled(env);
    expect(await (await healthRoutes.request('/?live=1', {}, env)).json()).toMatchObject({
      status: 'UP', tasks: expect.arrayContaining([
        expect.objectContaining({ task: 'indexNow', status: 'partial', issue: 'history', updatedAt: new Date(NOW - HOUR).toISOString() }),
      ]),
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('D1 故障不可当成任务成功或空闲', async () => {
    const env = { ASSETS, DB: createFailingD1('内部数据库故障') };
    await expect(scheduled(env)).rejects.toThrow();
    const health = await healthRoutes.request('/?live=1', {}, env);
    expect(await health.json()).toMatchObject({ status: 'DEGRADED', pipelineRunning: null });
  });

  it('模型发现单源失败保留成功时间，双源正常为空才更新', async () => {
    const { db } = createTestD1({ seedSources: false });
    await insertRow(db, 'model_catalog_refresh_runs', { run_date: '2026-12-31', status: 'ok' });
    vi.mocked(fetch).mockResolvedValueOnce(new Response('私密响应', { status: 503 }))
      .mockResolvedValueOnce(Response.json({ data: [] }));
    const env = { ASSETS, DB: db };
    expect(await runDailyModelsRefresh(env)).toMatchObject({
      status: 'partial', updatedAt: '2026-12-31', llmCalled: false,
      errors: ['OpenRouter HTTP 503'], errorMessage: '模型发现部分失败；OpenRouter HTTP 503',
    });
    expect(await d1First(db, "SELECT error_message FROM model_catalog_refresh_runs WHERE status = 'partial'"))
      .toEqual({ error_message: '模型发现部分失败；OpenRouter HTTP 503' });
    expect(await runDailyModelsRefresh(env)).toMatchObject({
      status: 'ok', updatedAt: '2027-01-01', llmCalled: false,
      errors: [], errorMessage: null,
    });
  });

  it.each([
    ['OpenRouter 返回 503', false, true, 'partial', 1],
    ['站内查询失败', true, false, 'partial', 1],
    ['双源失败', true, true, 'error', 2],
  ] as const)('%s时按独立故障告警，恢复后刷新成功时间和缓存版本', async (
    _, itemsFailed, routerFailed, status, failures
  ) => {
    const { db } = createTestD1({ seedSources: false });
    const env = { ASSETS, DB: db };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(fetch).mockImplementation(async () => Response.json({ data: [] }));
    await scheduled(env, DAILY_MODELS_REFRESH_CRON);
    const version = await resolveModelsCatalogCacheVersion(db);
    expect(await queryModelsCatalogUpdatedAt(db)).toBe('2027-01-01');

    vi.setSystemTime(NOW + 24 * HOUR);
    const prepare = db.prepare.bind(db);
    const query = vi.spyOn(db, 'prepare').mockImplementation(sql => {
      if (itemsFailed && sql.includes('FROM items i')) throw new Error('私密数据库信息');
      return prepare(sql);
    });
    if (routerFailed) vi.mocked(fetch).mockResolvedValueOnce(new Response('私密响应', { status: 503 }));
    const run = scheduled(env, DAILY_MODELS_REFRESH_CRON);
    if (status === 'error') await expect(run).rejects.toThrow();
    else await run;
    query.mockRestore();

    const alert = { task: 'models', status, failures };
    expect(await (await healthRoutes.request('/?live=1', {}, env)).json()).toMatchObject({
      status: 'DEGRADED', tasks: [{ ...alert, lastSuccessAt: new Date(NOW).toISOString() }],
    });
    expect(warn).toHaveBeenCalledWith('[fathom-worker] 定时任务告警', [alert]);
    expect(await queryModelsCatalogUpdatedAt(db)).toBe('2027-01-01');
    expect(await resolveModelsCatalogCacheVersion(db)).toBe(version);

    warn.mockClear();
    vi.setSystemTime(NOW + 48 * HOUR);
    await scheduled(env, DAILY_MODELS_REFRESH_CRON);
    expect(await (await healthRoutes.request('/?live=1', {}, env)).json()).toMatchObject({
      status: 'UP', tasks: [{ task: 'models', status: 'ok', failures: 0, lastSuccessAt: new Date().toISOString() }],
    });
    expect(warn).not.toHaveBeenCalled();
    expect(await queryModelsCatalogUpdatedAt(db)).toBe('2027-01-03');
    expect(await resolveModelsCatalogCacheVersion(db)).not.toBe(version);
  });

  it('模型刷新记录写失败时返回脱敏错误，不宣告成功', async () => {
    const { db, adapter } = createTestD1({ seedSources: false });
    await insertRow(db, 'model_catalog_refresh_runs', { run_date: '2026-12-31', status: 'ok' });
    adapter.rawDb.exec(`CREATE TRIGGER fail_log BEFORE INSERT ON model_catalog_refresh_runs
      BEGIN SELECT RAISE(ABORT, '私密信息'); END;`);
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ data: [] }));
    const summary = await runDailyModelsRefresh({ ASSETS, DB: db });
    expect(summary).toMatchObject({ status: 'error', updatedAt: '2026-12-31' });
    expect(JSON.stringify(summary)).not.toContain('私密');
  });

  it('模型发现双源失败不更新目录时间，只保留上次成功日期', async () => {
    const { db } = createTestD1({ seedSources: false });
    await insertRow(db, 'model_catalog_refresh_runs', { run_date: '2026-12-31', status: 'ok' });
    const prepare = db.prepare.bind(db);
    vi.spyOn(db, 'prepare').mockImplementation(sql => {
      if (sql.includes('FROM items i')) throw new Error('私密数据库信息');
      return prepare(sql);
    });
    vi.mocked(fetch).mockRejectedValue(new DOMException('私密地址', 'TimeoutError'));
    const result = await runDailyModelsRefresh({ ASSETS, DB: db });
    expect(result.status).toBe('error');
    expect(result.errors).toEqual(['站内模型候选查询失败', 'OpenRouter 请求超时']);
    expect(result.updatedAt).toBe('2026-12-31');
    expect(JSON.stringify(result)).not.toContain('私密');
    await expect(scheduled({ ASSETS, DB: db }, DAILY_MODELS_REFRESH_CRON)).rejects.toThrow();
    expect(await d1First(db, "SELECT COUNT(*) AS n FROM model_catalog_refresh_runs WHERE status='ok'")).toEqual({ n: 1 });
  });
});
