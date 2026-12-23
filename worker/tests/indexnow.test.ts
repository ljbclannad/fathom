import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { signJwt } from '../src/auth';
import * as db from '../src/db';
import type { SqlClient } from '../src/db';
import workerDefault, { app } from '../src/index';
import * as pipeline from '../src/collectors/pipeline';
import * as qaAndDigest from '../src/analyzer/qaAndDigest';
import {
  buildIndexNowPayload,
  DEFAULT_INDEXNOW_KEY,
  INDEXNOW_ENDPOINT,
  INDEXNOW_MAX_URLS_PER_BATCH,
  isIndexNowEnabled,
  isNonProductionHost,
  isPubliclyIndexableItem,
  resolveIndexNowKey,
  submitIndexNowForItems,
} from '../src/lib/indexnow';
import type { WorkerEnv } from '../src/types';

const CURRENT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(CURRENT_DIR, '..', '..');

function createTestEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ASSETS: {
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        return new Response(`asset:${new URL(url).pathname}`, {
          status: 200,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }),
    } as unknown as Fetcher,
    DATABASE_URL: 'postgresql://user:pass@localhost/neondb',
    FATHOM_ADMIN_PASSWORD: 'test-password',
    FATHOM_AUTH_JWT_SECRET: 'test-jwt-secret-with-at-least-32-chars',
    FATHOM_FRONTEND_BASE_URL: 'https://radar.manbangbang.com',
    ...overrides,
  };
}

describe('IndexNow verification file & key resolution', () => {
  it('ships frontend/public/<key>.txt matching DEFAULT_INDEXNOW_KEY with exact UTF-8 bytes and no BOM/whitespace', () => {
    expect(DEFAULT_INDEXNOW_KEY).toMatch(/^[0-9a-f]{32}$/);
    const keyFilePath = resolve(REPO_ROOT, 'frontend', 'public', `${DEFAULT_INDEXNOW_KEY}.txt`);
    const rawBuffer = readFileSync(keyFilePath);
    // Must not start with UTF-8 BOM (EF BB BF)
    expect(rawBuffer.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(false);
    const content = rawBuffer.toString('utf8');
    expect(content).toBe(DEFAULT_INDEXNOW_KEY);
    expect(rawBuffer.byteLength).toBe(32);
  });

  it('resolves default key, custom env.INDEXNOW_KEY, and rejects malformed keys', () => {
    expect(resolveIndexNowKey({})).toBe(DEFAULT_INDEXNOW_KEY);
    expect(resolveIndexNowKey({ INDEXNOW_KEY: '   ' })).toBe(DEFAULT_INDEXNOW_KEY);
    expect(resolveIndexNowKey({ INDEXNOW_KEY: 'custom-indexnow-key-2026' })).toBe(
      'custom-indexnow-key-2026'
    );

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(resolveIndexNowKey({ INDEXNOW_KEY: 'short' })).toBeNull();
      expect(resolveIndexNowKey({ INDEXNOW_KEY: '../etc/passwd' })).toBeNull();
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('serves GET /<key>.txt for both default key and custom env.INDEXNOW_KEY, passing other .txt files to ASSETS', async () => {
    const defaultEnv = createTestEnv();
    const defaultRes = await app.fetch(
      new Request(`https://radar.manbangbang.com/${DEFAULT_INDEXNOW_KEY}.txt`),
      defaultEnv
    );
    expect(defaultRes.status).toBe(200);
    expect(defaultRes.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(await defaultRes.text()).toBe(DEFAULT_INDEXNOW_KEY);

    const customKey = 'b7e3c91a4d2f8065a1c3e5f7092b4d68';
    const customEnv = createTestEnv({ INDEXNOW_KEY: customKey });
    const customRes = await app.fetch(
      new Request(`https://radar.manbangbang.com/${customKey}.txt`),
      customEnv
    );
    expect(customRes.status).toBe(200);
    expect(customRes.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(await customRes.text()).toBe(customKey);

    const robotsRes = await app.fetch(
      new Request('https://radar.manbangbang.com/robots.txt'),
      customEnv
    );
    expect(robotsRes.status).toBe(200);
    expect(await robotsRes.text()).toBe('asset:/robots.txt');

    const unrelatedTxtRes = await app.fetch(
      new Request('https://radar.manbangbang.com/something-else-12345.txt'),
      customEnv
    );
    expect(unrelatedTxtRes.status).toBe(200);
    expect(await unrelatedTxtRes.text()).toBe('asset:/something-else-12345.txt');
  });
});

describe('IndexNow payload construction & eligibility helpers', () => {
  it('builds deduplicated payload with host, key, keyLocation, item URLs, and / + /weekly hubs', () => {
    const payload = buildIndexNowPayload({
      itemIds: [101, 202, 101, -5, 0, 303, Number.NaN],
      baseUrl: 'https://radar.manbangbang.com/',
      key: DEFAULT_INDEXNOW_KEY,
    });

    expect(payload).toEqual({
      host: 'radar.manbangbang.com',
      key: DEFAULT_INDEXNOW_KEY,
      keyLocation: `https://radar.manbangbang.com/${DEFAULT_INDEXNOW_KEY}.txt`,
      urlList: [
        'https://radar.manbangbang.com/items/101',
        'https://radar.manbangbang.com/items/202',
        'https://radar.manbangbang.com/items/303',
        'https://radar.manbangbang.com/',
        'https://radar.manbangbang.com/weekly',
      ],
    });
  });

  it('returns null when there are no valid item IDs (never pushes hubs alone)', () => {
    expect(
      buildIndexNowPayload({
        itemIds: [],
        baseUrl: 'https://radar.manbangbang.com',
        key: DEFAULT_INDEXNOW_KEY,
      })
    ).toBeNull();
    expect(
      buildIndexNowPayload({
        itemIds: [0, -1, 1.5],
        baseUrl: 'https://radar.manbangbang.com',
        key: DEFAULT_INDEXNOW_KEY,
      })
    ).toBeNull();
  });

  it('enforces the 100-URL batch cap while keeping / and /weekly when includeHubs is true', () => {
    const ids = Array.from({ length: 150 }, (_, idx) => idx + 1);
    const payloadWithHubs = buildIndexNowPayload({
      itemIds: ids,
      baseUrl: 'https://radar.manbangbang.com',
      key: DEFAULT_INDEXNOW_KEY,
      includeHubs: true,
    });

    expect(payloadWithHubs).not.toBeNull();
    expect(payloadWithHubs!.urlList).toHaveLength(INDEXNOW_MAX_URLS_PER_BATCH);
    expect(payloadWithHubs!.urlList[0]).toBe('https://radar.manbangbang.com/items/1');
    expect(payloadWithHubs!.urlList[97]).toBe('https://radar.manbangbang.com/items/98');
    expect(payloadWithHubs!.urlList).toContain('https://radar.manbangbang.com/');
    expect(payloadWithHubs!.urlList).toContain('https://radar.manbangbang.com/weekly');

    const payloadWithoutHubs = buildIndexNowPayload({
      itemIds: ids,
      baseUrl: 'https://radar.manbangbang.com',
      key: DEFAULT_INDEXNOW_KEY,
      includeHubs: false,
    });
    expect(payloadWithoutHubs!.urlList).toHaveLength(INDEXNOW_MAX_URLS_PER_BATCH);
    expect(payloadWithoutHubs!.urlList).not.toContain('https://radar.manbangbang.com/');
    expect(payloadWithoutHubs!.urlList[99]).toBe('https://radar.manbangbang.com/items/100');
  });

  it('matches purified sitemap public visibility criteria (verdict != skip, score >= 75, non-empty summary)', () => {
    expect(isPubliclyIndexableItem({ verdict: 'must_read', score: 88 })).toBe(true);
    expect(isPubliclyIndexableItem({ verdict: 'skim', score: 75 })).toBe(true);
    expect(isPubliclyIndexableItem({ verdict: 'skim', score: 74 })).toBe(false);
    expect(isPubliclyIndexableItem({ verdict: 'skim', score: 60 })).toBe(false);
    expect(isPubliclyIndexableItem({ verdict: 'skip', score: 90 })).toBe(false);
    expect(isPubliclyIndexableItem({ verdict: 'SKIP', score: 40 })).toBe(false);
    expect(
      isPubliclyIndexableItem({ verdict: 'must_read', score: 86, summaryZh: ' ', summaryEn: '', oneLiner: '' })
    ).toBe(false);
    expect(
      isPubliclyIndexableItem({ verdict: 'must_read', score: 86, summaryZh: '高分摘要', summaryEn: null, oneLiner: null })
    ).toBe(true);
    expect(isPubliclyIndexableItem(null)).toBe(false);
    expect(isPubliclyIndexableItem(undefined)).toBe(false);
  });

  it('correctly parses INDEXNOW_ENABLED flags and detects non-production hosts', () => {
    expect(isIndexNowEnabled({})).toBe(true);
    expect(isIndexNowEnabled({ INDEXNOW_ENABLED: 'true' })).toBe(true);
    expect(isIndexNowEnabled({ INDEXNOW_ENABLED: 'false' })).toBe(false);
    expect(isIndexNowEnabled({ INDEXNOW_ENABLED: '0' })).toBe(false);
    expect(isIndexNowEnabled({ INDEXNOW_ENABLED: 'FALSE' })).toBe(false);

    expect(isNonProductionHost('localhost')).toBe(true);
    expect(isNonProductionHost('sub.localhost')).toBe(true);
    expect(isNonProductionHost('127.0.0.1')).toBe(true);
    expect(isNonProductionHost('::1')).toBe(true);
    expect(isNonProductionHost('[::1]')).toBe(true);
    expect(isNonProductionHost('radar.manbangbang.com')).toBe(false);
  });
});

describe('submitIndexNowForItems guards & fault tolerance', () => {
  it('skips without calling fetch when there are no new items', async () => {
    const fetchMock = vi.fn();
    const res = await submitIndexNowForItems(createTestEnv(), [], {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(res.submitted).toBe(false);
    expect(res.skippedReason).toBe('no_items');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('skips without calling fetch when INDEXNOW_ENABLED is false or 0', async () => {
    const fetchMock = vi.fn();
    for (const flag of ['false', '0']) {
      const res = await submitIndexNowForItems(
        createTestEnv({ INDEXNOW_ENABLED: flag }),
        [101, 102],
        { fetchImpl: fetchMock as unknown as typeof fetch }
      );
      expect(res.submitted).toBe(false);
      expect(res.skippedReason).toBe('disabled');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('skips without calling fetch for localhost, 127.0.0.1, or non-HTTPS URLs', async () => {
    const fetchMock = vi.fn();
    for (const baseUrl of [
      'http://localhost:8787',
      'https://localhost:8787',
      'http://127.0.0.1:8787',
      'https://127.0.0.1:8787',
      'http://radar.manbangbang.com',
    ]) {
      const res = await submitIndexNowForItems(
        createTestEnv({ FATHOM_FRONTEND_BASE_URL: baseUrl }),
        [101],
        { fetchImpl: fetchMock as unknown as typeof fetch }
      );
      expect(res.submitted).toBe(false);
      expect(res.skippedReason).toBe('non_production_host');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses to call real api.indexnow.org in test env when no mock fetch is injected', async () => {
    const res = await submitIndexNowForItems(createTestEnv(), [101]);
    expect(res.submitted).toBe(false);
    expect(res.skippedReason).toBe('test_env_without_mock_fetch');
  });

  it('POSTs expected JSON payload to api.indexnow.org and returns submitted: true on 200/202', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('', { status: 202 })
    );

    try {
      const res = await submitIndexNowForItems(
        createTestEnv({ INDEXNOW_KEY: 'custom-prod-key-2026' }),
        [42, 99, 42],
        { fetchImpl: fetchMock as unknown as typeof fetch }
      );

      expect(res.submitted).toBe(true);
      expect(res.status).toBe(202);
      expect(res.host).toBe('radar.manbangbang.com');
      expect(res.urlCount).toBe(4);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const [calledUrl, calledInit] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(calledUrl).toBe(INDEXNOW_ENDPOINT);
      expect(calledInit.method).toBe('POST');
      expect(JSON.parse(String(calledInit.body))).toEqual({
        host: 'radar.manbangbang.com',
        key: 'custom-prod-key-2026',
        keyLocation: 'https://radar.manbangbang.com/custom-prod-key-2026.txt',
        urlList: [
          'https://radar.manbangbang.com/items/42',
          'https://radar.manbangbang.com/items/99',
          'https://radar.manbangbang.com/',
          'https://radar.manbangbang.com/weekly',
        ],
      });
    } finally {
      infoSpy.mockRestore();
    }
  });

  it('handles HTTP 429/500 responses gracefully without throwing', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchMock = vi.fn(
      async () => new Response('Rate limited', { status: 429 })
    );

    try {
      const res = await submitIndexNowForItems(createTestEnv(), [101], {
        fetchImpl: fetchMock as unknown as typeof fetch,
      });

      expect(res.submitted).toBe(false);
      expect(res.status).toBe(429);
      expect(res.error).toContain('429');
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('handles timeouts and network errors gracefully without throwing', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const slowFetch = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason ?? new Error('Aborted'));
          });
        })
    );

    try {
      const timeoutRes = await submitIndexNowForItems(createTestEnv(), [101], {
        fetchImpl: slowFetch as unknown as typeof fetch,
        timeoutMs: 25,
      });
      expect(timeoutRes.submitted).toBe(false);
      expect(timeoutRes.error).toContain('timed out');

      const errorFetch = vi.fn(async () => {
        throw new Error('ECONNRESET');
      });
      const errRes = await submitIndexNowForItems(createTestEnv(), [101], {
        fetchImpl: errorFetch as unknown as typeof fetch,
      });
      expect(errRes.submitted).toBe(false);
      expect(errRes.error).toContain('ECONNRESET');
      expect(warnSpy).toHaveBeenCalledTimes(2);
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe('Pipeline visibility filtering & scheduled cron IndexNow integration', () => {
  it('runFetchCycle only collects newly inserted & analyzed items meeting public visibility criteria', async () => {
    let nextId = 500;
    const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel><title>Test Feed</title>
        <item>
          <title>Deep Engineering Architecture Benchmark Report</title>
          <link>https://blog.example.com/high-score-post</link>
          <description>${'Production LLM evaluation architecture with deterministic replay benchmarks and latency profiling. '.repeat(6)}</description>
          <pubDate>Thu, 17 Dec 2026 08:00:00 GMT</pubDate>
        </item>
        <item>
          <title>Moderate Engineering Notes Post</title>
          <link>https://blog.example.com/mid-score-post</link>
          <description>${'Practical notes on everyday developer workflow tweaks and configuration tips. '.repeat(6)}</description>
          <pubDate>Thu, 17 Dec 2026 07:30:00 GMT</pubDate>
        </item>
        <item>
          <title>Weekly Roundup Noise Post</title>
          <link>https://blog.example.com/skip-post</link>
          <description>${'Generic promotional announcement with no engineering depth or technical details. '.repeat(6)}</description>
          <pubDate>Thu, 17 Dec 2026 07:00:00 GMT</pubDate>
        </item>
      </channel></rss>`;

    const taggedSql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join(' ');
      if (text.includes('SELECT * FROM sources')) {
        return [
          {
            id: 1,
            pack_code: 'ai_engineering',
            source_type: 'rss',
            name: 'Engineering Blog',
            endpoint: 'https://blog.example.com/feed.xml',
            config_json: { maxItems: 5 },
            fetch_interval_min: 60,
            enabled: true,
            last_fetched_at: null,
            last_error: null,
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-01T00:00:00Z',
          },
        ];
      }
      if (text.includes('INSERT INTO items')) {
        const id = ++nextId;
        return [
          {
            id,
            canonical_url: values[1],
            content_type: values[2],
            provenance: values[3],
            title: values[4],
            author: values[5],
            raw_summary: values[6],
            raw_content: values[7],
            metadata_json: JSON.parse(String(values[8] ?? '{}')),
          },
        ];
      }
      return [];
    });

    const query = vi.fn(async () => []);
    const mockSql = Object.assign(taggedSql, { query }) as unknown as SqlClient;

    let llmCallIndex = 0;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://blog.example.com/feed.xml') {
        return new Response(rssXml, {
          status: 200,
          headers: { 'Content-Type': 'application/xml' },
        });
      }
      if (url.includes('llm.example.test')) {
        llmCallIndex++;
        const isFirst = llmCallIndex === 1;
        const isSecond = llmCallIndex === 2;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    title_zh: isFirst ? '高分工程评测架构' : isSecond ? '中等工程笔记' : '低质推广通稿',
                    title_en: isFirst ? 'High Score Eval Architecture' : isSecond ? 'Mid Score Notes' : 'Low Signal Promo',
                    summary_zh: isFirst ? '深入工程评测报告。' : isSecond ? '日常工作流小技巧。' : '无实质技术内容。',
                    summary_en: isFirst ? 'Deep engineering eval report.' : isSecond ? 'Everyday workflow tips.' : 'No technical substance.',
                    highlights_zh: ['基准测试'],
                    highlights_en: ['Benchmarks'],
                    verdict: isFirst ? 'must_read' : isSecond ? 'skim' : 'skip',
                    score: isFirst ? 86 : isSecond ? 68 : 35,
                    fitScenarios: '适合 AI 工程团队。',
                    tags: ['evals'],
                    securitySummary: '低风险。',
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not Found', { status: 404 });
    });

    try {
      const summary = await pipeline.runFetchCycle(
        createTestEnv({
          FATHOM_LLM_API_KEY: 'test-llm-key',
          FATHOM_LLM_BASE_URL: 'https://llm.example.test/v1',
          FATHOM_LLM_MODEL: 'test-model',
        }),
        { sqlOverride: mockSql, maxNewItems: 5 }
      );

      expect(summary.itemsDiscovered).toBe(3);
      expect(summary.itemsAnalyzed).toBe(3);
      // Only item #501 (must_read, score 86) qualifies; #502 (skim, score 68) and #503 (skip, score 35) are excluded!
      expect(summary.newPublicItemIds).toEqual([501]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('scheduled() pushes newly published items once and does NOT block cleanup if IndexNow fails', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const digestSpy = vi
      .spyOn(qaAndDigest, 'ensureDailyDigest')
      .mockResolvedValue({ generated: false, reason: 'already_exists' } as Awaited<
        ReturnType<typeof qaAndDigest.ensureDailyDigest>
      >);
    const fetchCycleSpy = vi.spyOn(pipeline, 'runFetchCycle').mockResolvedValue({
      triggered: true,
      alreadyRunning: false,
      sourcesProcessed: 3,
      itemsDiscovered: 2,
      itemsAnalyzed: 2,
      newPublicItemIds: [701, 702],
      errors: [],
    });
    const healSpy = vi
      .spyOn(pipeline, 'healTopRecentBilingualGaps')
      .mockResolvedValue({ checked: 0, healed: 0 });
    const cleanupSpy = vi
      .spyOn(pipeline, 'cleanupOldSkipNoise')
      .mockResolvedValue({ deletedItems: 3, olderThanDays: 30 });
    const sqlSpy = vi.spyOn(db, 'getSql').mockReturnValue(
      Object.assign(vi.fn(), { query: vi.fn(async () => []) }) as unknown as SqlClient
    );

    const indexNowCalls: Array<{ url: string; body: unknown }> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      indexNowCalls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response('Upstream error', { status: 503 });
    });

    try {
      const pending: Promise<unknown>[] = [];
      const ctx = {
        waitUntil: (p: Promise<unknown>) => pending.push(p),
      } as unknown as ExecutionContext;
      // 03:00 UTC triggers cleanupOldSkipNoise
      const controller = {
        scheduledTime: Date.UTC(2026, 11, 19, 3, 0, 0),
        cron: '*/15 * * * *',
      } as unknown as ScheduledController;

      await workerDefault.scheduled(controller, createTestEnv(), ctx);
      await Promise.all(pending);

      expect(indexNowCalls).toHaveLength(1);
      expect(indexNowCalls[0].url).toBe(INDEXNOW_ENDPOINT);
      expect(indexNowCalls[0].body).toEqual({
        host: 'radar.manbangbang.com',
        key: DEFAULT_INDEXNOW_KEY,
        keyLocation: `https://radar.manbangbang.com/${DEFAULT_INDEXNOW_KEY}.txt`,
        urlList: [
          'https://radar.manbangbang.com/items/701',
          'https://radar.manbangbang.com/items/702',
          'https://radar.manbangbang.com/',
          'https://radar.manbangbang.com/weekly',
        ],
      });
      // Non-blocking: even after IndexNow 503, self-heal and cleanup MUST still run!
      expect(healSpy).toHaveBeenCalledTimes(1);
      expect(cleanupSpy).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
      sqlSpy.mockRestore();
      cleanupSpy.mockRestore();
      healSpy.mockRestore();
      fetchCycleSpy.mockRestore();
      digestSpy.mockRestore();
      warnSpy.mockRestore();
      infoSpy.mockRestore();
    }
  });

  it('scheduled() skips IndexNow completely when runFetchCycle produces 0 new public items', async () => {
    const digestSpy = vi
      .spyOn(qaAndDigest, 'ensureDailyDigest')
      .mockResolvedValue({ generated: false, reason: 'already_exists' } as Awaited<
        ReturnType<typeof qaAndDigest.ensureDailyDigest>
      >);
    const fetchCycleSpy = vi.spyOn(pipeline, 'runFetchCycle').mockResolvedValue({
      triggered: true,
      alreadyRunning: false,
      sourcesProcessed: 3,
      itemsDiscovered: 0,
      itemsAnalyzed: 0,
      newPublicItemIds: [],
      errors: [],
    });
    const healSpy = vi
      .spyOn(pipeline, 'healTopRecentBilingualGaps')
      .mockResolvedValue({ checked: 0, healed: 0 });
    const sqlSpy = vi.spyOn(db, 'getSql').mockReturnValue(
      Object.assign(vi.fn(), { query: vi.fn(async () => []) }) as unknown as SqlClient
    );
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('ok'));

    try {
      const pending: Promise<unknown>[] = [];
      const ctx = {
        waitUntil: (p: Promise<unknown>) => pending.push(p),
      } as unknown as ExecutionContext;
      const controller = {
        scheduledTime: Date.UTC(2026, 11, 19, 4, 15, 0),
        cron: '*/15 * * * *',
      } as unknown as ScheduledController;

      await workerDefault.scheduled(controller, createTestEnv(), ctx);
      await Promise.all(pending);

      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
      sqlSpy.mockRestore();
      healSpy.mockRestore();
      fetchCycleSpy.mockRestore();
      digestSpy.mockRestore();
    }
  });
});

describe('Admin manual trigger POST /api/items/indexnow-push', () => {
  it('enforces requireAdmin (401 anon, 403 USER) and submits top eligible items for ADMIN', async () => {
    const env = createTestEnv();

    const anonRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/items/indexnow-push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 10 }),
      }),
      env
    );
    expect(anonRes.status).toBe(401);
    expect(((await anonRes.json()) as { error: string }).error).toBe('AUTH_REQUIRED');

    const userJwt = await signJwt(
      { id: 7, username: 'reader', displayName: 'Reader', avatarUrl: null, role: 'USER' },
      env.FATHOM_AUTH_JWT_SECRET!
    );
    const userRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/items/indexnow-push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userJwt.token}`,
        },
        body: JSON.stringify({ limit: 10 }),
      }),
      env
    );
    expect(userRes.status).toBe(403);
    expect(((await userRes.json()) as { error: string }).error).toBe('FORBIDDEN');

    const adminJwt = await signJwt(
      { id: 1, username: 'admin', displayName: 'Admin', avatarUrl: null, role: 'ADMIN' },
      env.FATHOM_AUTH_JWT_SECRET!
    );

    const query = vi.fn(async (sqlText: string, params: unknown[]) => {
      if (sqlText.includes('FROM items i')) {
        expect(sqlText).toContain('summary_zh');
        expect(sqlText).toContain('summary_en');
        expect(sqlText).toContain('one_liner');
        return [{ id: 801 }, { id: 802 }];
      }
      return [];
    });
    const sqlSpy = vi
      .spyOn(db, 'getSql')
      .mockReturnValue(Object.assign(vi.fn(), { query }) as unknown as SqlClient);
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('', { status: 200 }));

    try {
      // Default minScore aligns with SITEMAP_MIN_SCORE (75)
      const defaultRes = await app.fetch(
        new Request('https://radar.manbangbang.com/api/items/indexnow-push', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminJwt.token}`,
          },
          body: JSON.stringify({ limit: 5 }),
        }),
        env
      );
      expect(defaultRes.status).toBe(200);
      expect(query).toHaveBeenCalledWith(expect.any(String), [75, 5]);

      query.mockClear();
      const adminRes = await app.fetch(
        new Request('https://radar.manbangbang.com/api/items/indexnow-push', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminJwt.token}`,
          },
          body: JSON.stringify({ limit: 5, minScore: 70 }),
        }),
        env
      );
      expect(adminRes.status).toBe(200);
      expect(query).toHaveBeenCalledWith(expect.any(String), [70, 5]);
      const body = (await adminRes.json()) as {
        submitted: boolean;
        status: number;
        host: string;
        urlCount: number;
        urls: string[];
      };
      expect(body).toEqual({
        submitted: true,
        status: 200,
        host: 'radar.manbangbang.com',
        urlCount: 4,
        urls: [
          'https://radar.manbangbang.com/items/801',
          'https://radar.manbangbang.com/items/802',
          'https://radar.manbangbang.com/',
          'https://radar.manbangbang.com/weekly',
        ],
      });
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    } finally {
      fetchSpy.mockRestore();
      infoSpy.mockRestore();
      sqlSpy.mockRestore();
    }
  });
});
