import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as qaAndDigest from '../src/analyzer/qaAndDigest';
import * as pipeline from '../src/collectors/pipeline';
import {
  DEFAULT_CRON_BATCH_SIZE,
  DEFAULT_CRON_MAX_NEW_ITEMS,
  DEFAULT_CRON_SUBREQUEST_LIMIT,
  healTopRecentBilingualGaps,
  resolveCronBatchSize,
  resolveCronMaxNewItems,
  runFetchCycle,
  SubrequestBudget,
} from '../src/collectors/pipeline';
import { enrichGitHubRepoLean } from '../src/collectors/github';
import workerEntry, { MAIN_FETCH_CRON, shouldRunScheduledCleanup } from '../src/index';
import type { HealthStatus, WorkerEnv } from '../src/types';
import { closeAllTestD1, createFailingD1, createTestD1, insertRow } from './helpers/d1Harness';

function createTestEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ASSETS: { fetch: async () => new Response('ok') } as unknown as Fetcher,
    FATHOM_ADMIN_PASSWORD: 'test-password',
    FATHOM_AUTH_JWT_SECRET: 'test-jwt-secret-with-at-least-32-chars',
    FATHOM_ANALYSIS_LANGUAGE: 'zh-CN',
    FATHOM_GITHUB_TOKEN: 'github_pat_test_cron_token',
    FATHOM_LLM_API_KEY: 'test-deepseek-key',
    FATHOM_LLM_BASE_URL: 'https://llm.example.test/v1',
    FATHOM_LLM_MODEL: 'deepseek-chat',
    FATHOM_CRON_BATCH_SIZE: '6',
    FATHOM_CRON_MAX_NEW_ITEMS: '5',
    ...overrides,
  };
}

function makeSourceRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 1,
    pack_code: 'ai_agent',
    source_type: 'github_search',
    name: 'GitHub Topic: agent-skills',
    endpoint: 'topic:agent-skills stars:>=10',
    config_json: { sort: 'updated', perPage: 10, defaultContentType: 'skill' },
    fetch_interval_min: 120,
    enabled: true,
    last_fetched_at: null,
    last_error: null,
    created_at: '2026-12-11T08:00:00.000Z',
    updated_at: '2026-12-14T12:00:01.000Z',
    ...overrides,
  };
}

async function seedSource(db: D1Database, row: Record<string, unknown>): Promise<void> {
  await insertRow(db, 'sources', {
    id: row.id,
    pack_code: row.pack_code,
    source_type: row.source_type,
    name: row.name,
    endpoint: row.endpoint,
    config_json: row.config_json,
    fetch_interval_min: row.fetch_interval_min,
    enabled: row.enabled,
    last_fetched_at: row.last_fetched_at ?? null,
    last_error: row.last_error ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  });
}

function makeLlmJsonResponse(titleZh = '测试项目发布'): Response {
  return new Response(
    JSON.stringify({
      choices: [
        {
          message: {
            content: JSON.stringify({
              title_zh: titleZh,
              title_en: 'Test Project Release',
              summary_zh: '用于自动化测试的高质量工程项目摘要。',
              summary_en: 'High-signal engineering summary for unit tests.',
              highlights_zh: ['支持隔离运行'],
              highlights_en: ['Supports isolated execution'],
              verdict: 'skim',
              score: 76,
              fitScenarios: '适合 Agent 工程研发团队。',
              tags: ['agent-skills'],
              securitySummary: '未发现高危风险。',
            }),
          },
        },
      ],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

afterEach(() => {
  closeAllTestD1();
});

describe('Cron source rotation, batch SQL deduplication, and subrequest budget', () => {
  it('只在抓取成功后更新成功时间，失败信源保留上次成功时间并参与轮转', async () => {
    const { adapter, db } = createTestD1({ seedSources: false });
    await seedSource(db, makeSourceRow({
      id: 10,
      name: 'Failing GitHub Source',
      endpoint: 'topic:broken',
      last_fetched_at: '2026-12-14T12:00:01.000Z',
      last_error: 'GitHub API HTTP 403: API rate limit exceeded',
    }));
    await seedSource(db, makeSourceRow({
      id: 20,
      name: 'Healthy GitHub Source',
      endpoint: 'topic:healthy',
      last_fetched_at: '2026-12-14T12:00:01.000Z',
      last_error: 'GitHub API HTTP 403: API rate limit exceeded',
    }));

    const claimedAtFetch: Array<{ id: number; lastFetchedAt: string | null }> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (claimedAtFetch.length === 0) {
        const rows = adapter.rawDb
          .prepare('SELECT id, last_fetched_at FROM sources ORDER BY id')
          .all() as Array<{ id: number; last_fetched_at: string | null }>;
        for (const row of rows) {
          claimedAtFetch.push({ id: Number(row.id), lastFetchedAt: row.last_fetched_at });
        }
      }
      if (url.includes('topic%3Abroken')) {
        throw new Error('simulated worker network abort');
      }
      if (url.includes('topic%3Ahealthy')) {
        return new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not Found', { status: 404 });
    });

    try {
      const summary = await runFetchCycle(createTestEnv(), {
        batchSize: 6,
        dbOverride: db,
      });

      expect(summary.sourcesProcessed).toBe(2);
      expect(summary.errors).toHaveLength(1);
      expect(summary.errors[0]).toContain('Failing GitHub Source');

      // 开始请求时，两个源都还没有成功。
      expect(claimedAtFetch).toHaveLength(2);
      for (const row of claimedAtFetch) {
        expect(row.lastFetchedAt).toBe('2026-12-14T12:00:01.000Z');
        expect(row.lastFetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      }

      const source10 = adapter.rawDb
        .prepare('SELECT last_error FROM sources WHERE id = 10')
        .get() as { last_error: string | null };
      const source20 = adapter.rawDb
        .prepare('SELECT last_error FROM sources WHERE id = 20')
        .get() as { last_error: string | null };
      expect(source10.last_error).toBe('抓取失败');
      expect(summary.status).toBe('partial');
      expect(await db.prepare('SELECT COUNT(*) FROM source_attempts').first('COUNT(*)')).toBe(2);
      expect(await db.prepare('SELECT last_fetched_at FROM sources WHERE id = 10')
        .first('last_fetched_at')).toBe('2026-12-14T12:00:01.000Z');
      expect(await db.prepare('SELECT last_fetched_at FROM sources WHERE id = 20')
        .first('last_fetched_at')).not.toBe('2026-12-14T12:00:01.000Z');
      expect(source20.last_error).toBeNull();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('deduplicates GitHub Search candidates before README/SKILL.md enrichment or LLM calls', async () => {
    const { db } = createTestD1({ seedSources: false });
    const fetchedUrls: string[] = [];

    const existingRepos = Array.from({ length: 8 }, (_, idx) => ({
      html_url: `https://github.com/acme/existing-repo-${idx + 1}`,
      full_name: `acme/existing-repo-${idx + 1}`,
      description: 'Short desc',
      stargazers_count: 200 + idx,
      forks_count: 10,
      language: 'TypeScript',
      topics: ['agent-skills'],
      owner: { login: 'acme' },
      pushed_at: '2026-12-15T01:00:00Z',
    }));
    for (const repo of existingRepos) {
      await insertRow(db, 'items', {
        canonical_url: repo.html_url,
        title: repo.full_name,
        metadata_json: { repo_full_name: repo.full_name },
        status: 'analyzed',
        published_at: '2026-12-15T01:00:00.000Z',
        fetched_at: '2026-12-15T01:00:00.000Z',
      });
    }

    const newRepos = [
      {
        html_url: 'https://github.com/acme/brand-new-skill',
        full_name: 'acme/brand-new-skill',
        description: 'Compact agent skill.',
        stargazers_count: 95,
        forks_count: 8,
        language: 'TypeScript',
        topics: ['agent-skills'],
        owner: { login: 'acme' },
        pushed_at: '2026-12-15T02:00:00Z',
      },
      {
        html_url: 'https://github.com/acme/rich-desc-cli',
        full_name: 'acme/rich-desc-cli',
        description:
          'A comprehensive developer CLI for inspecting distributed build graphs, profiling incremental compilation latency across monorepos, comparing artifact hashes deterministically, and exporting interactive flamegraphs with zero configuration overhead.',
        stargazers_count: 420,
        forks_count: 35,
        language: 'Rust',
        topics: ['developer-tools', 'cli'],
        owner: { login: 'acme' },
        pushed_at: '2026-12-15T02:30:00Z',
      },
    ];

    await seedSource(db, makeSourceRow({
      id: 1,
      pack_code: 'oss_design',
      name: 'GitHub Topic: developer-tools',
      endpoint: 'topic:developer-tools stars:>=50',
      config_json: { sort: 'updated', perPage: 10, defaultContentType: 'repo' },
    }));

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      fetchedUrls.push(url);

      if (url.includes('/search/repositories')) {
        return new Response(JSON.stringify({ items: [...existingRepos, ...newRepos] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/repos/acme/brand-new-skill/readme')) {
        return new Response(
          JSON.stringify({ content: btoa('# Brand New Skill\nDetailed README body for agents.') }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/repos/acme/brand-new-skill/contents/SKILL.md')) {
        return new Response(
          JSON.stringify({ content: btoa('# Skill Spec\nRead-only workspace tools.') }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/chat/completions')) {
        return makeLlmJsonResponse();
      }
      return new Response('Not Found', { status: 404 });
    });

    try {
      const summary = await runFetchCycle(createTestEnv(), {
        batchSize: 6,
        dbOverride: db,
      });

      expect(summary.itemsDiscovered).toBe(2);
      expect(summary.itemsAnalyzed).toBe(2);

      // 8 existing + 2 new items persisted
      const counts = await db
        .prepare('SELECT COUNT(*) AS items, (SELECT COUNT(*) FROM item_analyses) AS analyses FROM items')
        .first<{ items: number; analyses: number }>();
      expect(counts?.items).toBe(10);
      expect(counts?.analyses).toBe(2);

      // ZERO GitHub enrichment fetches for any of the 8 existing repos!
      expect(fetchedUrls.filter((u) => u.includes('existing-repo-'))).toHaveLength(0);

      // Only 2 lean GitHub fetches for brand-new-skill (readme + SKILL.md), 0 for rich-desc-cli!
      expect(fetchedUrls.filter((u) => u.includes('/repos/acme/brand-new-skill'))).toEqual([
        'https://api.github.com/repos/acme/brand-new-skill/readme',
        'https://api.github.com/repos/acme/brand-new-skill/contents/SKILL.md',
      ]);
      expect(fetchedUrls.filter((u) => u.includes('/repos/acme/rich-desc-cli'))).toHaveLength(0);

      // Exactly 2 DeepSeek LLM calls (only for the 2 genuinely new repos, 0 for existing 8)!
      expect(fetchedUrls.filter((u) => u.includes('/chat/completions'))).toHaveLength(2);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('caps new items via FATHOM_CRON_MAX_NEW_ITEMS & subrequestBudget while clearing last_error on zero-new-item sources', async () => {
    const makeLongDescRepos = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, idx) => ({
        html_url: `https://github.com/acme/${prefix}-${idx + 1}`,
        full_name: `acme/${prefix}-${idx + 1}`,
        description:
          'Long detailed architecture description that exceeds the short description threshold so no README fetch is needed during this scheduled cron test run and keeps subrequests completely predictable.',
        stargazers_count: 100 + idx,
        forks_count: 10,
        language: 'Go',
        topics: ['tools'],
        owner: { login: 'acme' },
        pushed_at: '2026-12-15T03:00:00Z',
      }));

    const seedScenario = async (): Promise<D1Database> => {
      const { db } = createTestD1({ seedSources: false });
      await seedSource(db, makeSourceRow({
        id: 101,
        name: 'Zero-New Errored Source',
        endpoint: 'topic:zero-new',
        last_error: 'GitHub API HTTP 403: stale rate limit error',
      }));
      await seedSource(db, makeSourceRow({
        id: 102,
        name: 'Busy Source A',
        endpoint: 'topic:busy-a',
        last_error: 'GitHub API HTTP 403: stale rate limit error',
      }));
      await seedSource(db, makeSourceRow({
        id: 103,
        name: 'Busy Source B',
        endpoint: 'topic:busy-b',
        last_error: 'GitHub API HTTP 403: stale rate limit error',
      }));
      await insertRow(db, 'items', {
        canonical_url: 'https://github.com/acme/already-ingested',
        title: 'acme/already-ingested',
        metadata_json: {},
        status: 'analyzed',
        published_at: '2026-12-15T01:00:00.000Z',
        fetched_at: '2026-12-15T01:00:00.000Z',
      });
      return db;
    };

    const llmCalls: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('topic%3Azero-new')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                html_url: 'https://github.com/acme/already-ingested',
                full_name: 'acme/already-ingested',
                description: 'Already in DB.',
                stargazers_count: 50,
                owner: { login: 'acme' },
                pushed_at: '2026-12-15T01:00:00Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('topic%3Abusy-a')) {
        return new Response(JSON.stringify({ items: makeLongDescRepos('busy-a', 5) }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('topic%3Abusy-b')) {
        return new Response(JSON.stringify({ items: makeLongDescRepos('busy-b', 5) }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/chat/completions')) {
        llmCalls.push(url);
        return makeLlmJsonResponse();
      }
      return new Response('Not Found', { status: 404 });
    });

    try {
      const db1 = await seedScenario();
      // 总额四条，两个繁忙信源各取两条。
      const summary = await runFetchCycle(
        createTestEnv({ FATHOM_CRON_MAX_NEW_ITEMS: '4' }),
        { batchSize: 6, dbOverride: db1 }
      );

      expect(summary.sourcesProcessed).toBe(3);
      expect(summary.itemsDiscovered).toBe(4);
      expect(summary.itemsAnalyzed).toBe(4);
      expect(llmCalls).toHaveLength(4);
      const sources1 = await db1
        .prepare('SELECT id, last_error FROM sources ORDER BY id')
        .all<{ id: number; last_error: string | null }>();
      expect(sources1.results.map((row) => row.id)).toEqual([101, 102, 103]);
      expect(sources1.results.every((row) => row.last_error === null)).toBe(true);

      // Now test hard subrequest budget guard on a fresh DB:
      // 四次数据库往返和三次抓取后，剩余三次额度只够处理一条。
      llmCalls.length = 0;
      const db2 = await seedScenario();
      const budgetCappedSummary = await runFetchCycle(
        createTestEnv({ FATHOM_CRON_MAX_NEW_ITEMS: '5' }),
        { batchSize: 6, subrequestLimit: 10, dbOverride: db2 }
      );

      expect(budgetCappedSummary.sourcesProcessed).toBe(3);
      expect(budgetCappedSummary.itemsDiscovered).toBe(1);
      expect(budgetCappedSummary.itemsAnalyzed).toBe(1);
      expect(llmCalls).toHaveLength(1);
      const sources2 = await db2
        .prepare('SELECT last_error FROM sources WHERE id IN (101, 102, 103)')
        .all<{ last_error: string | null }>();
      expect(sources2.results.every((row) => row.last_error === null)).toBe(true);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('skips short-RSS HTML enrichment for already-ingested articles and enriches only genuinely new RSS items', async () => {
    const { db } = createTestD1({ seedSources: false });
    const fetchedUrls: string[] = [];

    const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Test AI Blog</title>
    <item>
      <title>Old Post 1</title>
      <link>https://blog.example.dev/old-1</link>
      <description>Short old teaser 1.</description>
    </item>
    <item>
      <title>Old Post 2</title>
      <link>https://blog.example.dev/old-2</link>
      <description>Short old teaser 2.</description>
    </item>
    <item>
      <title>Brand New Post</title>
      <link>https://blog.example.dev/new-1</link>
      <description>Short new teaser.</description>
    </item>
  </channel>
</rss>`;

    await seedSource(db, makeSourceRow({
      id: 55,
      pack_code: 'ai_engineering',
      source_type: 'rss',
      name: 'Test AI Blog',
      endpoint: 'https://blog.example.dev/rss.xml',
      config_json: { maxItems: 8, defaultContentType: 'article' },
    }));
    for (const oldUrl of ['https://blog.example.dev/old-1', 'https://blog.example.dev/old-2']) {
      await insertRow(db, 'items', {
        canonical_url: oldUrl,
        title: 'Old post',
        metadata_json: {},
        status: 'analyzed',
        published_at: '2026-12-10T00:00:00.000Z',
        fetched_at: '2026-12-10T00:00:00.000Z',
      });
    }

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      fetchedUrls.push(url);
      if (url === 'https://blog.example.dev/rss.xml') {
        return new Response(rssXml, { status: 200, headers: { 'Content-Type': 'application/xml' } });
      }
      if (url === 'https://blog.example.dev/new-1') {
        return new Response(
          '<html><body><article><p>Full detailed engineering article body with benchmarks and architectural takeaways for production systems.</p></article></body></html>',
          { status: 200, headers: { 'Content-Type': 'text/html' } }
        );
      }
      if (url.includes('/chat/completions')) {
        return makeLlmJsonResponse('全新工程文章');
      }
      return new Response('Not Found', { status: 404 });
    });

    try {
      const summary = await runFetchCycle(createTestEnv(), {
        batchSize: 6,
        dbOverride: db,
      });

      expect(summary.itemsDiscovered).toBe(1);
      expect(summary.itemsAnalyzed).toBe(1);
      expect(fetchedUrls).not.toContain('https://blog.example.dev/old-1');
      expect(fetchedUrls).not.toContain('https://blog.example.dev/old-2');
      expect(fetchedUrls).toContain('https://blog.example.dev/new-1');
      const newRow = await db
        .prepare("SELECT raw_content FROM items WHERE canonical_url = 'https://blog.example.dev/new-1'")
        .first<{ raw_content: string }>();
      expect(newRow?.raw_content).toContain('Full detailed engineering article body');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('enforces SubrequestBudget accounting and <= 3 fetches cap in enrichGitHubRepoLean', async () => {
    const budget = new SubrequestBudget(DEFAULT_CRON_SUBREQUEST_LIMIT, 34);
    expect(budget.remaining()).toBe(2);
    expect(budget.trySpend(1)).toBe(true);
    expect(budget.trySpend(2)).toBe(false);
    expect(budget.trySpend(1)).toBe(true);
    expect(budget.remaining()).toBe(0);

    const calls: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push(url);
      return new Response(JSON.stringify({ content: btoa('# Doc') }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    try {
      const result = await enrichGitHubRepoLean(
        'https://github.com/acme/agent-skill-pack',
        { FATHOM_GITHUB_TOKEN: 'ghp_test' },
        {
          description: 'Short',
          contentType: 'skill',
          packCode: 'ai_agent',
          hasRepoMetadata: false,
          maxFetches: 10,
        }
      );
      expect(result).not.toBeNull();
      expect(result!.fetchesUsed).toBeLessThanOrEqual(3);
      expect(calls.length).toBeLessThanOrEqual(3);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

async function seedPublishedItem(
  db: D1Database,
  item: {
    id: number;
    publishedAt: string;
    score: number;
    verdict?: string;
    titleZh?: string | null;
    summaryEn?: string | null;
    points?: number;
  }
): Promise<void> {
  await insertRow(db, 'items', {
    id: item.id,
    canonical_url: `https://example.dev/posts/${item.id}`,
    content_type: 'article',
    provenance: 'engineering_blog',
    title: `Engineering Deep Dive #${item.id}`,
    author: 'staff-eng',
    raw_summary: `Detailed engineering summary for item #${item.id}.`,
    raw_content: `Long technical article body for item #${item.id} covering architecture, latency benchmarks, and evaluation results.`,
    metadata_json: { pack_code: 'ai_engineering', points: item.points ?? 180 },
    status: 'analyzed',
    published_at: item.publishedAt,
    fetched_at: item.publishedAt,
  });
  await insertRow(db, 'item_analyses', {
    item_id: item.id,
    one_liner: `工程摘要 #${item.id}`,
    title_zh: item.titleZh === undefined ? `工程深度剖析 #${item.id}` : item.titleZh,
    title_en: `Engineering Deep Dive #${item.id}`,
    summary_zh: `中文工程摘要 #${item.id}`,
    summary_en: item.summaryEn === undefined ? `Concise English summary for item #${item.id}.` : item.summaryEn,
    verdict: item.verdict ?? 'must_read',
    score: item.score,
    highlights_json: [],
    tags_json: [],
    security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
    model_name: 'test-model',
    analyzed_at: item.publishedAt,
  });
}

describe('healTopRecentBilingualGaps 7-day top-100 high-score self-heal guard', () => {
  it('makes 0 LLM calls when all top-100 7d score>=80 items already have title_zh and summary_en', async () => {
    const { db } = createTestD1({ seedSources: false });
    const recentIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    for (const id of [600, 601, 602]) {
      await seedPublishedItem(db, { id, publishedAt: recentIso, score: 85 });
    }
    const budget = new SubrequestBudget(DEFAULT_CRON_SUBREQUEST_LIMIT, 10);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('Unexpected fetch when all top-100 7d items are already bilingual');
    });

    try {
      const result = await healTopRecentBilingualGaps(db, createTestEnv(), budget, 1);
      expect(result).toEqual({ checked: 0, healed: 0 });
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(budget.consumed).toBe(11);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('repairs at most maxHeal (1) item per tick when top score>=80 items are missing title_zh or summary_en', async () => {
    const { db } = createTestD1({ seedSources: false });
    const recentIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const items: Array<[number, number, string | null | undefined, string | null | undefined]> = [
      [500, 80, undefined, undefined],
      [501, 90, null, undefined],
      [504, 88, undefined, '   '],
      [509, 86, '', null],
    ];
    for (let idx = 0; idx < 15; idx++) {
      const id = 500 + idx;
      const candidate = items.find((entry) => entry[0] === id);
      await seedPublishedItem(db, {
        id,
        publishedAt: recentIso,
        score: candidate ? candidate[1] : 80,
        titleZh: candidate ? candidate[2] : undefined,
        summaryEn: candidate ? candidate[3] : undefined,
      });
    }

    const llmRequests: string[] = [];
    const budget = new SubrequestBudget(DEFAULT_CRON_SUBREQUEST_LIMIT, 10);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      llmRequests.push(url);
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title_zh: '修复后的第一条中文标题',
                  title_en: 'Healed First Title',
                  summary_zh: '完整双语中文工程摘要。',
                  summary_en: 'Healed concise English engineering summary #1.',
                  highlights_zh: ['亮点一', '亮点二'],
                  highlights_en: ['Highlight 1', 'Highlight 2'],
                  verdict: 'must_read',
                  subscores: {
                    technical_depth: 9,
                    practical_utility: 8,
                    audience_breadth: 8,
                    source_authority: 8,
                  },
                  score: 84,
                  fitScenarios: '适合 AI 工程团队。',
                  tags: ['ai-engineering'],
                  securitySummary: '低风险。',
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    try {
      const result = await healTopRecentBilingualGaps(db, createTestEnv(), budget, 5);
      expect(result).toEqual({ checked: 1, healed: 1 });
      expect(llmRequests).toHaveLength(1);
      expect(llmRequests[0]).toContain('/chat/completions');
      const healedRow = await db
        .prepare('SELECT title_zh, summary_en, score FROM item_analyses WHERE item_id = 501')
        .first<{ title_zh: string; summary_en: string; score: number }>();
      expect(healedRow?.title_zh).toBe('修复后的第一条中文标题');
      expect(healedRow?.summary_en).toBe('Healed concise English engineering summary #1.');
      // 4-subscore synthesis: 9*3 + 8*2.5 + 8*2.5 + 8*1 + tractionBonus(points=180 => round(log10(901)*2.5)=7) = 82
      expect(healedRow?.score).toBe(82);
      const stillMissing = await db
        .prepare('SELECT summary_en FROM item_analyses WHERE item_id = 504')
        .first<{ summary_en: string | null }>();
      expect(stillMissing?.summary_en?.trim()).toBe('');
      expect(budget.consumed).toBe(13);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('safely skips with 0 SQL queries and 0 fetches when SubrequestBudget has < 6 remaining', async () => {
    const failingDb = createFailingD1('SQL should not be called when budget.remaining() < 6');
    const lowBudget = new SubrequestBudget(DEFAULT_CRON_SUBREQUEST_LIMIT, DEFAULT_CRON_SUBREQUEST_LIMIT - 5);
    expect(lowBudget.remaining()).toBe(5);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('Fetch should not be called when budget.remaining() < 6');
    });

    try {
      const result = await healTopRecentBilingualGaps(failingDb, createTestEnv(), lowBudget, 2);
      expect(result).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(lowBudget.remaining()).toBe(5);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe('双语自愈调度告警', () => {
  const start = Date.UTC(2026, 11, 29, 5);
  const next = start + 3_600_000;
  let db: D1Database;
  let env: WorkerEnv;
  let queryFails: boolean;
  let queries: number;

  async function runHourlyCheck(): Promise<HealthStatus> {
    const pending: Promise<unknown>[] = [];
    await workerEntry.scheduled(
      { cron: MAIN_FETCH_CRON, scheduledTime: Date.now() } as ScheduledController,
      env,
      { waitUntil: (p: Promise<unknown>) => pending.push(p) } as unknown as ExecutionContext
    );
    await Promise.all(pending);
    const response = await workerEntry.fetch(new Request('https://example.test/api/health?live=1'), env);
    return response.json();
  }

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(start);
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('模拟模型请求失败'));
    db = createTestD1({ seedSources: false }).db;
    env = createTestEnv({ DB: db });
    queries = 0;
    queryFails = true;
    const prepare = db.prepare.bind(db);
    vi.spyOn(db, 'prepare').mockImplementation(sql => {
      if (sql.includes('WITH recent_top AS')) {
        queries++;
        if (queryFails) throw new Error('模拟自愈查询失败');
      }
      return prepare(sql);
    });
    const health = await runHourlyCheck();
    expect(health.status).toBe('DEGRADED');
    expect(health.tasks?.find(row => row.task === 'selfHeal')).toMatchObject({
      status: 'partial', failures: 1, lastSuccessAt: null,
    });
    queryFails = false;
    vi.setSystemTime(next);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('查询恢复且无待补齐项时解除告警并记录成功时间', async () => {
    const health = await runHourlyCheck();
    expect(queries).toBe(2);
    expect(fetch).not.toHaveBeenCalled();
    expect(health.tasks?.find(row => row.task === 'selfHeal')).toMatchObject({
      status: 'ok', failures: 0, lastSuccessAt: new Date(next).toISOString(),
    });
    expect(health.status).toBe('UP');
  });

  it('空检查恢复只解除自愈告警，其他任务异常仍使健康状态降级', async () => {
    await insertRow(db, 'task_status', { task: 'models', status: 'error', updated_at: new Date(start) });
    const health = await runHourlyCheck();
    expect(health.tasks?.find(row => row.task === 'selfHeal')?.status).toBe('ok');
    expect(health.tasks?.find(row => row.task === 'models')?.status).toBe('error');
    expect(health.status).toBe('DEGRADED');
  });

  it.each([
    ['未配置模型', { FATHOM_LLM_API_KEY: '' }],
    ['分析名额为零', { FATHOM_CRON_MAX_NEW_ITEMS: '0' }],
  ] as const)('%s时跳过检查，保留原告警时间', async (_, overrides) => {
    env = { ...env, ...overrides };
    const health = await runHourlyCheck();
    expect(queries).toBe(1);
    expect(fetch).not.toHaveBeenCalled();
    expect(health.tasks?.find(row => row.task === 'selfHeal')).toMatchObject({
      status: 'partial', updatedAt: new Date(start).toISOString(), lastSuccessAt: null,
    });
    expect(health.status).toBe('DEGRADED');
  });

  it.each([
    ['自愈查询持续失败', true],
    ['查询恢复但模型补全失败', false],
  ] as const)('%s时更新告警且不写入成功时间', async (_, failedQuery) => {
    queryFails = failedQuery;
    if (!failedQuery) {
      await seedPublishedItem(db, {
        id: 1, score: 85, titleZh: null, publishedAt: new Date(start - 48 * 3_600_000).toISOString(),
      });
    }
    const health = await runHourlyCheck();
    expect(queries).toBe(2);
    expect(fetch).toHaveBeenCalledTimes(failedQuery ? 0 : 1);
    expect(health.tasks?.find(row => row.task === 'selfHeal')).toMatchObject({
      status: 'partial', updatedAt: new Date(next).toISOString(), lastSuccessAt: null,
    });
    expect(health.status).toBe('DEGRADED');
  });
});

describe('Hourly cron schedule (0 * * * *), batch defaults, cleanup & daily digest compatibility', () => {
  it('uses updated defaults (batchSize=10, maxNewItems=6) and safely fits inside DEFAULT_CRON_SUBREQUEST_LIMIT', async () => {
    expect(MAIN_FETCH_CRON).toBe('0 * * * *');
    expect(DEFAULT_CRON_BATCH_SIZE).toBe(10);
    expect(DEFAULT_CRON_MAX_NEW_ITEMS).toBe(6);
    expect(resolveCronBatchSize({})).toBe(10);
    expect(resolveCronMaxNewItems({})).toBe(6);

    const seedHourlyDb = async (): Promise<D1Database> => {
      const { db } = createTestD1({ seedSources: false });
      for (let idx = 0; idx < 10; idx++) {
        await seedSource(db, makeSourceRow({
          id: 1000 + idx,
          pack_code: 'oss_design',
          name: `GitHub Batch Source ${idx + 1}`,
          endpoint: `topic:hourly-${idx + 1}`,
          config_json: { sort: 'updated', perPage: 10, defaultContentType: 'repo' },
          last_error: null,
        }));
      }
      return db;
    };

    const llmCalls: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/search/repositories')) {
        const idxMatch = url.match(/hourly-(\d+)/);
        const idx = idxMatch ? idxMatch[1] : '0';
        return new Response(
          JSON.stringify({
            items: [
              {
                html_url: `https://github.com/acme/hourly-repo-${idx}`,
                full_name: `acme/hourly-repo-${idx}`,
                description:
                  'A comprehensive developer CLI for inspecting distributed build graphs, profiling incremental compilation latency across monorepos, comparing artifact hashes deterministically, and exporting interactive flamegraphs with zero configuration overhead.',
                stargazers_count: 150,
                forks_count: 12,
                language: 'TypeScript',
                topics: ['tools'],
                owner: { login: 'acme' },
                pushed_at: '2026-12-29T10:00:00Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/chat/completions')) {
        llmCalls.push(url);
        return makeLlmJsonResponse();
      }
      return new Response('Not Found', { status: 404 });
    });

    try {
      // 1. Normal hourly tick: initialSubrequests = 1 (digest already_exists check)
      const budgetDb1 = await seedHourlyDb();
      const normalBudget = new SubrequestBudget(DEFAULT_CRON_SUBREQUEST_LIMIT, 1);
      const normalSummary = await runFetchCycle(
        createTestEnv({
          FATHOM_CRON_BATCH_SIZE: undefined,
          FATHOM_CRON_MAX_NEW_ITEMS: undefined,
        }),
        { budget: normalBudget, dbOverride: budgetDb1 }
      );
      expect(normalSummary.sourcesProcessed).toBe(10);
      expect(normalSummary.itemsDiscovered).toBe(6);
      expect(normalSummary.itemsAnalyzed).toBe(6);
      expect(llmCalls).toHaveLength(6);
      expect(normalBudget.consumed).toBe(33);
      expect(normalBudget.consumed).toBeLessThanOrEqual(DEFAULT_CRON_SUBREQUEST_LIMIT);

      // 2. Daily digest generation tick: initialSubrequests = 5
      llmCalls.length = 0;
      const budgetDb2 = await seedHourlyDb();
      const digestBudget = new SubrequestBudget(DEFAULT_CRON_SUBREQUEST_LIMIT, 5);
      const digestSummary = await runFetchCycle(
        createTestEnv({
          FATHOM_CRON_BATCH_SIZE: undefined,
          FATHOM_CRON_MAX_NEW_ITEMS: undefined,
        }),
        { budget: digestBudget, dbOverride: budgetDb2 }
      );
      expect(digestSummary.sourcesProcessed).toBe(10);
      expect(digestSummary.itemsDiscovered).toBe(5);
      expect(digestSummary.itemsAnalyzed).toBe(5);
      expect(llmCalls).toHaveLength(5);
      expect(digestBudget.consumed).toBe(34);
      expect(digestBudget.consumed).toBeLessThanOrEqual(DEFAULT_CRON_SUBREQUEST_LIMIT);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('triggers cleanup exactly once per day (03:00Z) and daily digest once per UTC day across hourly ticks', async () => {
    const cleanupHours: number[] = [];
    for (let hour = 0; hour < 24; hour++) {
      const ts = Date.UTC(2026, 11, 29, hour, 0, 0);
      if (shouldRunScheduledCleanup(ts)) {
        cleanupHours.push(hour);
      }
    }
    expect(cleanupHours).toEqual([3]);

    // ensureDailyDigest across hourly ticks spanning UTC midnight (23:00Z -> 00:00Z -> 01:00Z)
    const { db } = createTestD1({ seedSources: false });
    await insertRow(db, 'items', {
      id: 201,
      canonical_url: 'https://example.dev/hourly-signal',
      title: 'Hourly Signal',
      author: 'tester',
      raw_summary: 'Signal summary',
      raw_content: '',
      metadata_json: { pack_code: 'ai_engineering' },
      status: 'analyzed',
      published_at: '2026-12-28T22:00:00.000Z',
      fetched_at: '2026-12-28T22:05:00.000Z',
    });
    await insertRow(db, 'item_analyses', {
      item_id: 201,
      one_liner: '小时级信号摘要',
      title_zh: '小时级信号',
      title_en: 'Hourly Signal',
      summary_zh: '小时级信号摘要',
      summary_en: 'Hourly signal summary',
      highlights_zh_json: ['要点一'],
      highlights_en_json: ['Highlight 1'],
      verdict: 'must_read',
      score: 89,
      highlights_json: ['Highlight 1'],
      fit_scenarios: 'AI 工程团队',
      tags_json: ['signal'],
      security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
      model_name: 'test-model',
      analyzed_at: '2026-12-28T22:10:00.000Z',
    });

    const envNoLlm = createTestEnv({ DB: db, FATHOM_LLM_API_KEY: '' });
    const res23 = await qaAndDigest.ensureDailyDigest(
      envNoLlm,
      { nowMs: Date.UTC(2026, 11, 28, 23, 0, 0) },
      db
    );
    const res00 = await qaAndDigest.ensureDailyDigest(
      envNoLlm,
      { nowMs: Date.UTC(2026, 11, 29, 0, 0, 0) },
      db
    );
    const res01 = await qaAndDigest.ensureDailyDigest(
      envNoLlm,
      { nowMs: Date.UTC(2026, 11, 29, 1, 0, 0) },
      db
    );

    expect(res23.generated).toBe(true);
    expect(res23.digestDate).toBe('2026-12-28');
    expect(res00.generated).toBe(true);
    expect(res00.digestDate).toBe('2026-12-29');
    expect(res01).toEqual({
      generated: false,
      reason: 'already_exists',
      digestDate: '2026-12-29',
      digest: null,
    });
    expect(
      Number((await db.prepare('SELECT COUNT(*) AS cnt FROM daily_digests').first<{ cnt: number }>())?.cnt ?? 0)
    ).toBe(2);
  });

  it('dispatches scheduled() at 02:00Z, 03:00Z, and 04:00Z running cleanup only at 03:00Z', async () => {
    const digestSpy = vi
      .spyOn(qaAndDigest, 'ensureDailyDigest')
      .mockResolvedValue({ generated: false, reason: 'already_exists' } as Awaited<
        ReturnType<typeof qaAndDigest.ensureDailyDigest>
      >);
    const fetchCycleSpy = vi.spyOn(pipeline, 'runFetchCycle').mockResolvedValue({
      triggered: true,
      alreadyRunning: false,
      sourcesProcessed: 10,
      itemsDiscovered: 0,
      itemsAnalyzed: 0,
      newPublicItemIds: [],
      errors: [],
    });
    const healSpy = vi
      .spyOn(pipeline, 'healTopRecentBilingualGaps')
      .mockResolvedValue({ checked: 0, healed: 0 });
    const cleanupSpy = vi
      .spyOn(pipeline, 'cleanupOldSkipNoise')
      .mockResolvedValue({ deletedItems: 2, olderThanDays: 30 });
    const { db } = createTestD1({ seedSources: false });

    try {
      const env = createTestEnv({
        DB: db,
        FATHOM_CRON_BATCH_SIZE: undefined,
        FATHOM_CRON_MAX_NEW_ITEMS: undefined,
      });

      for (const hour of [2, 3, 4]) {
        const pending: Promise<unknown>[] = [];
        const ctx = {
          waitUntil: (p: Promise<unknown>) => pending.push(p),
        } as unknown as ExecutionContext;
        await workerEntry.scheduled(
          {
            cron: MAIN_FETCH_CRON,
            scheduledTime: Date.UTC(2026, 11, 29, hour, 0, 0),
          } as unknown as ScheduledController,
          env,
          ctx
        );
        await Promise.all(pending);
      }

      expect(digestSpy).toHaveBeenCalledTimes(3);
      expect(fetchCycleSpy).toHaveBeenCalledTimes(3);
      expect(fetchCycleSpy).toHaveBeenCalledWith(
        env,
        expect.objectContaining({
          batchSize: 10,
          maxNewItems: 6,
          subrequestLimit: DEFAULT_CRON_SUBREQUEST_LIMIT,
        })
      );
      expect(healSpy).toHaveBeenCalledTimes(3);
      expect(cleanupSpy).toHaveBeenCalledTimes(1);
    } finally {
      cleanupSpy.mockRestore();
      healSpy.mockRestore();
      fetchCycleSpy.mockRestore();
      digestSpy.mockRestore();
    }
  });
});
