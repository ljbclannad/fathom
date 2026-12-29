import { describe, expect, it, vi } from 'vitest';
import * as qaAndDigest from '../src/analyzer/qaAndDigest';
import * as db from '../src/db';
import type { SqlClient } from '../src/db';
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
import type { WorkerEnv } from '../src/types';

function createTestEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ASSETS: { fetch: async () => new Response('ok') } as unknown as Fetcher,
    DATABASE_URL: 'postgresql://user:pass@localhost/neondb',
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
    last_fetched_at: '2026-12-14T12:00:01.000Z',
    last_error: 'GitHub API HTTP 403: API rate limit exceeded',
    created_at: '2026-12-11T08:00:00.000Z',
    updated_at: '2026-12-14T12:00:01.000Z',
    ...overrides,
  };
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

describe('Cron source rotation, batch SQL deduplication, and subrequest budget', () => {
  it('advances last_fetched_at UP FRONT in one batch SQL query BEFORE any external fetches, even if source #1 throws', async () => {
    const events: string[] = [];
    const claimedIds: number[] = [];
    const clearedIds: number[] = [];
    const erroredSources: Array<{ id: number; error: string }> = [];

    const sourceRows = [
      makeSourceRow({ id: 10, name: 'Failing GitHub Source', endpoint: 'topic:broken' }),
      makeSourceRow({ id: 20, name: 'Healthy GitHub Source', endpoint: 'topic:healthy' }),
    ];

    const taggedSql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join(' ');
      if (text.includes('SELECT * FROM sources')) {
        events.push('sql:select_sources');
        return sourceRows;
      }
      if (text.includes('UPDATE sources') && text.includes('last_error =')) {
        events.push(`sql:set_source_error:${values[1]}`);
        erroredSources.push({ id: Number(values[1]), error: String(values[0]) });
        return [];
      }
      return [];
    });

    const query = vi.fn(async (queryText: string, params: unknown[] = []) => {
      if (
        queryText.includes('UPDATE sources SET last_fetched_at = NOW(), updated_at = NOW() WHERE id = ANY')
      ) {
        events.push('sql:claim_batch_upfront');
        claimedIds.push(...((params[0] as number[]) ?? []));
        return [];
      }
      if (
        queryText.includes(
          'UPDATE sources SET last_fetched_at = NOW(), last_error = NULL, updated_at = NOW() WHERE id = ANY'
        )
      ) {
        events.push('sql:clear_last_error_batch');
        clearedIds.push(...((params[0] as number[]) ?? []));
        return [];
      }
      if (queryText.includes('SELECT canonical_url FROM items WHERE canonical_url = ANY')) {
        events.push('sql:batch_dedup');
        return [];
      }
      return [];
    });

    const mockSql = Object.assign(taggedSql, { query }) as unknown as SqlClient;

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      events.push(`fetch:${url}`);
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
        sqlOverride: mockSql,
      });

      expect(summary.sourcesProcessed).toBe(2);
      expect(summary.errors).toHaveLength(1);
      expect(summary.errors[0]).toContain('Failing GitHub Source');

      // Up-front claim MUST happen BEFORE any external fetch!
      const claimIdx = events.indexOf('sql:claim_batch_upfront');
      const firstFetchIdx = events.findIndex((e) => e.startsWith('fetch:'));
      expect(claimIdx).toBeGreaterThan(-1);
      expect(firstFetchIdx).toBeGreaterThan(claimIdx);

      // Both sources (including the failing one!) had their rotation pointer advanced up front.
      expect(claimedIds).toEqual([10, 20]);
      // Healthy source cleared stale last_error = NULL even with 0 items returned.
      expect(clearedIds).toEqual([20]);
      // Failing source recorded its error message.
      expect(erroredSources).toEqual([
        { id: 10, error: 'simulated worker network abort' },
      ]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('deduplicates GitHub Search candidates in ONE batch SQL ANY query BEFORE README/SKILL.md or DeepSeek LLM calls', async () => {
    const fetchedUrls: string[] = [];
    const dedupQueries: string[][] = [];
    let perItemSelectCount = 0;
    let insertedId = 100;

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

    const newRepos = [
      {
        // Short description + skill-relevant => fetches README + SKILL.md (2 fetches max, NO /repos/ or /contents listing!)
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
        // Long description (>= 220 chars) + non-skill oss_design repo => 0 enrichment fetches!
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

    const existingUrlSet = new Set(existingRepos.map((r) => r.html_url));

    const sourceRows = [
      makeSourceRow({
        id: 1,
        pack_code: 'oss_design',
        name: 'GitHub Topic: developer-tools',
        endpoint: 'topic:developer-tools stars:>=50',
        config_json: { sort: 'updated', perPage: 10, defaultContentType: 'repo' },
      }),
    ];

    const taggedSql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join(' ');
      if (text.includes('SELECT * FROM sources')) {
        return sourceRows;
      }
      if (text.includes('SELECT id FROM items WHERE canonical_url =')) {
        perItemSelectCount++;
        return [];
      }
      if (text.includes('INSERT INTO items')) {
        insertedId++;
        return [
          {
            id: insertedId,
            canonical_url: String(values[1]),
            content_type: String(values[2]),
            provenance: String(values[3]),
            title: String(values[4]),
            author: String(values[5]),
            raw_summary: String(values[6]),
            raw_content: String(values[7]),
            metadata_json: JSON.parse(String(values[8])),
          },
        ];
      }
      if (text.includes('INSERT INTO item_analyses')) {
        return [];
      }
      return [];
    });

    const query = vi.fn(async (queryText: string, params: unknown[] = []) => {
      if (queryText.includes('SELECT canonical_url FROM items WHERE canonical_url = ANY')) {
        const urls = (params[0] as string[]) ?? [];
        dedupQueries.push(urls);
        return urls.filter((u) => existingUrlSet.has(u)).map((u) => ({ canonical_url: u }));
      }
      return [];
    });

    const mockSql = Object.assign(taggedSql, { query }) as unknown as SqlClient;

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
        sqlOverride: mockSql,
      });

      expect(summary.itemsDiscovered).toBe(2);
      expect(summary.itemsAnalyzed).toBe(2);

      // Exactly ONE batch SQL dedup query across all 10 candidate URLs, ZERO per-item SELECTs!
      expect(perItemSelectCount).toBe(0);
      expect(dedupQueries).toHaveLength(1);
      expect(dedupQueries[0]).toHaveLength(10);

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
    const clearedSourceIds: number[] = [];
    const llmCalls: string[] = [];
    let insertedId = 200;

    const sourceRows = [
      makeSourceRow({
        id: 101,
        name: 'Zero-New Errored Source',
        endpoint: 'topic:zero-new',
        last_error: 'GitHub API HTTP 403: stale rate limit error',
      }),
      makeSourceRow({
        id: 102,
        name: 'Busy Source A',
        endpoint: 'topic:busy-a',
        last_error: 'GitHub API HTTP 403: stale rate limit error',
      }),
      makeSourceRow({
        id: 103,
        name: 'Busy Source B',
        endpoint: 'topic:busy-b',
        last_error: 'GitHub API HTTP 403: stale rate limit error',
      }),
    ];

    const taggedSql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join(' ');
      if (text.includes('SELECT * FROM sources')) {
        return sourceRows;
      }
      if (text.includes('INSERT INTO items')) {
        insertedId++;
        return [
          {
            id: insertedId,
            canonical_url: String(values[1]),
            content_type: String(values[2]),
            provenance: String(values[3]),
            title: String(values[4]),
            author: String(values[5]),
            raw_summary: String(values[6]),
            raw_content: String(values[7]),
            metadata_json: JSON.parse(String(values[8])),
          },
        ];
      }
      return [];
    });

    const query = vi.fn(async (queryText: string, params: unknown[] = []) => {
      if (queryText.includes('last_error = NULL')) {
        clearedSourceIds.push(...((params[0] as number[]) ?? []));
        return [];
      }
      if (queryText.includes('SELECT canonical_url FROM items WHERE canonical_url = ANY')) {
        // Source 101's only item already exists -> 0 new items!
        return [{ canonical_url: 'https://github.com/acme/already-ingested' }];
      }
      return [];
    });

    const mockSql = Object.assign(taggedSql, { query }) as unknown as SqlClient;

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
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('topic%3Abusy-b')) {
        return new Response(JSON.stringify({ items: makeLongDescRepos('busy-b', 5) }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/chat/completions')) {
        llmCalls.push(url);
        return makeLlmJsonResponse();
      }
      return new Response('Not Found', { status: 404 });
    });

    try {
      // Cap total new items per tick to 4 (maxNewPerSource default = 3 => 3 from busy-a + 1 from busy-b)
      const summary = await runFetchCycle(
        createTestEnv({ FATHOM_CRON_MAX_NEW_ITEMS: '4' }),
        {
          batchSize: 6,
          sqlOverride: mockSql,
        }
      );

      expect(summary.sourcesProcessed).toBe(3);
      expect(summary.itemsDiscovered).toBe(4);
      expect(summary.itemsAnalyzed).toBe(4);
      expect(llmCalls).toHaveLength(4);
      // All 3 succeeded sources (including the zero-new-item source 101!) cleared last_error = NULL.
      expect(clearedSourceIds.sort((a, b) => a - b)).toEqual([101, 102, 103]);

      // Now test hard subrequest budget guard: with subrequestLimit = 10, after select(1) + claim(1) +
      // 3 source fetches(3) + clear_error(1) + batch_dedup(1) = 7 used, only 3 remaining => at most 1 new item!
      llmCalls.length = 0;
      clearedSourceIds.length = 0;

      const budgetCappedSummary = await runFetchCycle(
        createTestEnv({ FATHOM_CRON_MAX_NEW_ITEMS: '5' }),
        {
          batchSize: 6,
          subrequestLimit: 10,
          sqlOverride: mockSql,
        }
      );

      expect(budgetCappedSummary.sourcesProcessed).toBe(3);
      expect(budgetCappedSummary.itemsDiscovered).toBe(1);
      expect(budgetCappedSummary.itemsAnalyzed).toBe(1);
      expect(llmCalls).toHaveLength(1);
      expect(clearedSourceIds.sort((a, b) => a - b)).toEqual([101, 102, 103]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('skips short-RSS HTML enrichment for already-ingested articles and enriches only genuinely new RSS items', async () => {
    const fetchedUrls: string[] = [];
    let insertedId = 300;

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

    const sourceRows = [
      makeSourceRow({
        id: 55,
        pack_code: 'ai_engineering',
        source_type: 'rss',
        name: 'Test AI Blog',
        endpoint: 'https://blog.example.dev/rss.xml',
        config_json: { maxItems: 8, defaultContentType: 'article' },
      }),
    ];

    const taggedSql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join(' ');
      if (text.includes('SELECT * FROM sources')) return sourceRows;
      if (text.includes('INSERT INTO items')) {
        insertedId++;
        return [
          {
            id: insertedId,
            canonical_url: String(values[1]),
            content_type: String(values[2]),
            provenance: String(values[3]),
            title: String(values[4]),
            author: String(values[5]),
            raw_summary: String(values[6]),
            raw_content: String(values[7]),
            metadata_json: JSON.parse(String(values[8])),
          },
        ];
      }
      return [];
    });

    const query = vi.fn(async (queryText: string) => {
      if (queryText.includes('SELECT canonical_url FROM items WHERE canonical_url = ANY')) {
        return [
          { canonical_url: 'https://blog.example.dev/old-1' },
          { canonical_url: 'https://blog.example.dev/old-2' },
        ];
      }
      return [];
    });

    const mockSql = Object.assign(taggedSql, { query }) as unknown as SqlClient;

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
        sqlOverride: mockSql,
      });

      expect(summary.itemsDiscovered).toBe(1);
      expect(summary.itemsAnalyzed).toBe(1);
      // Old posts MUST NOT be fetched for HTML enrichment!
      expect(fetchedUrls).not.toContain('https://blog.example.dev/old-1');
      expect(fetchedUrls).not.toContain('https://blog.example.dev/old-2');
      // Only the genuinely new short RSS post gets enriched!
      expect(fetchedUrls).toContain('https://blog.example.dev/new-1');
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
      // Even when caller asks for maxFetches=10 without repo metadata, hard cap is <= 3!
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

function makeRecentTopItemRow(
  id: number,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    id,
    canonical_url: `https://example.dev/posts/${id}`,
    content_type: 'article',
    provenance: 'engineering_blog',
    title: `Engineering Deep Dive #${id}`,
    author: 'staff-eng',
    raw_summary: `Detailed engineering summary for item #${id}.`,
    raw_content: `Long technical article body for item #${id} covering architecture, latency benchmarks, and evaluation results.`,
    metadata_json: { pack_code: 'ai_engineering', points: 180 },
    title_zh: `工程深度剖析 #${id}`,
    summary_en: `Concise English summary for item #${id}.`,
    ...overrides,
  };
}

describe('healTopRecentBilingualGaps 7-day top-100 high-score self-heal guard', () => {
  it('makes 0 LLM calls and only 1 tiny SQL query when all top-100 7d score>=80 items already have title_zh and summary_en', async () => {
    const upsertCalls: number[] = [];

    const taggedSql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      if (strings.join(' ').includes('INSERT INTO item_analyses')) {
        upsertCalls.push(Number(values[0]));
      }
      return [];
    });
    const query = vi.fn(async (sqlText: string, params: unknown[] = []) => {
      expect(sqlText).toContain("INTERVAL '7 days'");
      expect(sqlText).toContain('INNER JOIN item_analyses');
      expect(sqlText).toContain("LOWER(COALESCE(a.verdict, '')) <> 'skip'");
      expect(sqlText).toContain('COALESCE(a.score, 0) >= $2');
      expect(sqlText).toContain('COALESCE(a.score, 0) DESC');
      expect(sqlText).toContain('NULLIF(BTRIM(COALESCE(rt.title_zh');
      expect(sqlText).toContain('NULLIF(BTRIM(COALESCE(rt.summary_en');
      expect(params).toEqual([100, 80, 1]);
      // Clean pool: SQL CTE filters missing rows and returns []
      return [];
    });
    const mockSql = Object.assign(taggedSql, { query }) as unknown as SqlClient;
    const budget = new SubrequestBudget(DEFAULT_CRON_SUBREQUEST_LIMIT, 10);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('Unexpected fetch when all top-100 7d items are already bilingual');
    });

    try {
      const result = await healTopRecentBilingualGaps(mockSql, createTestEnv(), budget, 1);
      expect(result).toEqual({ checked: 0, healed: 0 });
      expect(query).toHaveBeenCalledTimes(1);
      expect(upsertCalls).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(budget.consumed).toBe(11);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('repairs at most maxHeal (1) item per tick when 3 top-100 7d score>=80 items are missing title_zh or summary_en', async () => {
    const topRows = Array.from({ length: 15 }, (_, idx) => {
      const id = 500 + idx;
      if (idx === 1) {
        return makeRecentTopItemRow(id, { title_zh: null });
      }
      if (idx === 4) {
        return makeRecentTopItemRow(id, { summary_en: '   ' });
      }
      if (idx === 9) {
        return makeRecentTopItemRow(id, { title_zh: '', summary_en: null });
      }
      return makeRecentTopItemRow(id);
    });

    const upsertedItems: Array<{
      itemId: number;
      titleZh: unknown;
      summaryEn: unknown;
      score: unknown;
    }> = [];
    const llmRequests: string[] = [];

    const taggedSql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      if (strings.join(' ').includes('INSERT INTO item_analyses')) {
        upsertedItems.push({
          itemId: Number(values[0]),
          titleZh: values[2],
          summaryEn: values[5],
          score: values[9],
        });
      }
      return [];
    });
    const query = vi.fn(async (_sqlText: string, params: unknown[] = []) => {
      // Even when caller passes maxHeal=5, SQL LIMIT $3 is clamped to 1 and score >= 80!
      expect(params).toEqual([100, 80, 1]);
      return topRows;
    });
    const mockSql = Object.assign(taggedSql, { query }) as unknown as SqlClient;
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
      // Pass maxHeal = 5 to also prove hard cap Math.min(maxHeal, 1) holds in both SQL params and JS loop!
      const result = await healTopRecentBilingualGaps(mockSql, createTestEnv(), budget, 5);
      expect(result).toEqual({ checked: 15, healed: 1 });
      expect(llmRequests).toHaveLength(1);
      expect(upsertedItems).toHaveLength(1);
      expect(upsertedItems.map((entry) => entry.itemId)).toEqual([501]);
      expect(upsertedItems[0].titleZh).toBe('修复后的第一条中文标题');
      expect(upsertedItems[0].summaryEn).toBe('Healed concise English engineering summary #1.');
      // 4-subscore synthesis: 9*3 + 8*2.5 + 8*2.5 + 8*1 + tractionBonus(points=180 => round(log10(901)*2.5)=7) = 82
      expect(upsertedItems[0].score).toBe(82);
      // 1 SELECT + 1 * (1 LLM + 1 SQL upsert) = 3 subrequests spent on top of 10
      expect(budget.consumed).toBe(13);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('safely skips with 0 SQL queries and 0 fetches when SubrequestBudget has < 6 remaining', async () => {
    const taggedSql = vi.fn(async () => []);
    const query = vi.fn(async () => {
      throw new Error('SQL should not be called when budget.remaining() < 6');
    });
    const mockSql = Object.assign(taggedSql, { query }) as unknown as SqlClient;
    const lowBudget = new SubrequestBudget(DEFAULT_CRON_SUBREQUEST_LIMIT, DEFAULT_CRON_SUBREQUEST_LIMIT - 5);
    expect(lowBudget.remaining()).toBe(5);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('Fetch should not be called when budget.remaining() < 6');
    });

    try {
      const result = await healTopRecentBilingualGaps(mockSql, createTestEnv(), lowBudget, 2);
      expect(result).toEqual({ checked: 0, healed: 0 });
      expect(query).not.toHaveBeenCalled();
      expect(taggedSql).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(lowBudget.remaining()).toBe(5);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe('Hourly cron schedule (0 * * * *), batch defaults, cleanup & daily digest compatibility', () => {
  it('uses updated defaults (batchSize=10, maxNewItems=6) and safely fits inside DEFAULT_CRON_SUBREQUEST_LIMIT', async () => {
    expect(MAIN_FETCH_CRON).toBe('0 * * * *');
    expect(DEFAULT_CRON_BATCH_SIZE).toBe(10);
    expect(DEFAULT_CRON_MAX_NEW_ITEMS).toBe(6);
    expect(resolveCronBatchSize({})).toBe(10);
    expect(resolveCronMaxNewItems({})).toBe(6);

    const sourceRows = Array.from({ length: 10 }, (_, idx) =>
      makeSourceRow({
        id: 1000 + idx,
        pack_code: 'oss_design',
        name: `GitHub Batch Source ${idx + 1}`,
        endpoint: `topic:hourly-${idx + 1}`,
        config_json: { sort: 'updated', perPage: 10, defaultContentType: 'repo' },
        last_error: null,
      })
    );
    let insertedId = 9000;
    const llmCalls: string[] = [];

    const taggedSql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join(' ');
      if (text.includes('SELECT * FROM sources')) {
        return sourceRows;
      }
      if (text.includes('INSERT INTO items')) {
        insertedId++;
        return [
          {
            id: insertedId,
            canonical_url: String(values[1]),
            content_type: String(values[2]),
            provenance: String(values[3]),
            title: String(values[4]),
            author: String(values[5]),
            raw_summary: String(values[6]),
            raw_content: String(values[7]),
            metadata_json: JSON.parse(String(values[8])),
          },
        ];
      }
      return [];
    });
    const mockSql = Object.assign(taggedSql, {
      query: vi.fn(async () => []),
    }) as unknown as SqlClient;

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
      // Fixed: 1 + 1 (select) + 1 (claim) + 10 (fetches) + 1 (clear err) + 1 (dedup) = 15
      // 6 new items * 3 = 18 => total 33 <= 36
      const normalBudget = new SubrequestBudget(DEFAULT_CRON_SUBREQUEST_LIMIT, 1);
      const normalSummary = await runFetchCycle(
        createTestEnv({
          FATHOM_CRON_BATCH_SIZE: undefined,
          FATHOM_CRON_MAX_NEW_ITEMS: undefined,
        }),
        { budget: normalBudget, sqlOverride: mockSql }
      );
      expect(normalSummary.sourcesProcessed).toBe(10);
      expect(normalSummary.itemsDiscovered).toBe(6);
      expect(normalSummary.itemsAnalyzed).toBe(6);
      expect(llmCalls).toHaveLength(6);
      expect(normalBudget.consumed).toBe(33);
      expect(normalBudget.consumed).toBeLessThanOrEqual(DEFAULT_CRON_SUBREQUEST_LIMIT);

      // 2. Daily digest generation tick: initialSubrequests = 5
      // Fixed: 5 + 14 = 19; remaining = 17 => safely caps at 5 new items (used 34 <= 36)
      llmCalls.length = 0;
      const digestBudget = new SubrequestBudget(DEFAULT_CRON_SUBREQUEST_LIMIT, 5);
      const digestSummary = await runFetchCycle(
        createTestEnv({
          FATHOM_CRON_BATCH_SIZE: undefined,
          FATHOM_CRON_MAX_NEW_ITEMS: undefined,
        }),
        { budget: digestBudget, sqlOverride: mockSql }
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
    const storedDigests: Array<Record<string, unknown>> = [];
    const candidateRows = [
      {
        id: 201,
        title: 'Hourly Signal',
        canonical_url: 'https://example.dev/hourly-signal',
        raw_summary: 'Signal summary',
        metadata_json: { pack_code: 'ai_engineering' },
        published_at: '2026-12-28T22:00:00Z',
        fetched_at: '2026-12-28T22:05:00Z',
        source_name: 'AI Blog',
        source_pack_code: 'ai_engineering',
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
        security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
      },
    ];
    const digestSql = Object.assign(
      vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join(' ');
        if (text.includes('SELECT id') && text.includes('FROM daily_digests')) {
          const dateParam = String(values[0]);
          return storedDigests.filter((d) => d.digest_date === dateParam).map((d) => ({ id: d.id }));
        }
        if (text.includes('COUNT(*)::int AS cnt')) {
          return [{ cnt: 3 }];
        }
        if (text.includes('FROM items i') && text.includes('LEFT JOIN item_analyses a')) {
          return candidateRows;
        }
        if (text.includes('INSERT INTO daily_digests')) {
          const row = {
            id: storedDigests.length + 1,
            digest_date: String(values[0]),
            title: String(values[1]),
            summary_markdown: String(values[2]),
            item_count: Number(values[3]),
            must_read_count: Number(values[4]),
            top_items_json: JSON.parse(String(values[5])),
            pushed_at: null,
            created_at: '2026-12-29T00:00:00.000Z',
          };
          storedDigests.push(row);
          return [row];
        }
        return [];
      }),
      { query: vi.fn(async () => []) }
    ) as unknown as SqlClient;

    const envNoLlm = createTestEnv({ FATHOM_LLM_API_KEY: '' });
    const res23 = await qaAndDigest.ensureDailyDigest(
      envNoLlm,
      { nowMs: Date.UTC(2026, 11, 28, 23, 0, 0) },
      digestSql
    );
    const res00 = await qaAndDigest.ensureDailyDigest(
      envNoLlm,
      { nowMs: Date.UTC(2026, 11, 29, 0, 0, 0) },
      digestSql
    );
    const res01 = await qaAndDigest.ensureDailyDigest(
      envNoLlm,
      { nowMs: Date.UTC(2026, 11, 29, 1, 0, 0) },
      digestSql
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
    expect(storedDigests).toHaveLength(2);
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
    const sqlSpy = vi.spyOn(db, 'getSql').mockReturnValue(
      Object.assign(vi.fn(), { query: vi.fn(async () => []) }) as unknown as SqlClient
    );

    try {
      const env = createTestEnv({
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
      sqlSpy.mockRestore();
      cleanupSpy.mockRestore();
      healSpy.mockRestore();
      fetchCycleSpy.mockRestore();
      digestSpy.mockRestore();
    }
  });
});
