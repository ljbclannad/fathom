import { describe, expect, it, vi } from 'vitest';
import type { SqlClient } from '../src/db';
import {
  normalizeTagStatsDays,
  normalizeTagStatsLimit,
  queryTagStats,
  selectTopTags,
} from '../src/routes/stats';
import {
  containsChinese,
  normalizeBatchLimit,
  normalizeMinScore,
  reanalyzeBatch,
} from '../src/collectors/pipeline';
import type { WorkerEnv } from '../src/types';

function createTestEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ASSETS: { fetch: async () => new Response('ok') } as unknown as Fetcher,
    DATABASE_URL: 'postgresql://user:pass@localhost/neondb',
    FATHOM_ADMIN_PASSWORD: 'test-password',
    FATHOM_AUTH_JWT_SECRET: 'test-jwt-secret-with-at-least-32-chars',
    FATHOM_ANALYSIS_LANGUAGE: 'zh-CN',
    ...overrides,
  };
}

describe('GET /api/stats/tags aggregation & fallback', () => {
  it('normalizes days and limit params with proper defaults and bounds', () => {
    expect(normalizeTagStatsDays(undefined)).toBe(7);
    expect(normalizeTagStatsDays('')).toBe(7);
    expect(normalizeTagStatsDays(0)).toBe(7);
    expect(normalizeTagStatsDays('0')).toBe(7);
    expect(normalizeTagStatsDays(-5)).toBe(7);
    expect(normalizeTagStatsDays('30')).toBe(30);

    expect(normalizeTagStatsLimit(undefined)).toBe(10);
    expect(normalizeTagStatsLimit('')).toBe(10);
    expect(normalizeTagStatsLimit(0)).toBe(1);
    expect(normalizeTagStatsLimit(15)).toBe(15);
    expect(normalizeTagStatsLimit(99)).toBe(30);
  });

  it('normalizes tags to lowercase, excludes generic fillers when technical tags exist, and keeps fillers if none exist', () => {
    const mixed = selectTopTags(
      [
        { tag: 'article', count: 50 },
        { tag: 'repo', count: 40 },
        { tag: 'github', count: 35 },
        { tag: 'release', count: 25 },
        { tag: 'news', count: 20 },
        { tag: 'MCP', count: 12 },
        { tag: 'mcp', count: 6 },
        { tag: 'Agent', count: 15 },
        { tag: 'evals', count: 15 },
      ],
      10
    );
    expect(mixed).toEqual([
      { tag: 'mcp', count: 18 },
      { tag: 'agent', count: 15 },
      { tag: 'evals', count: 15 },
    ]);

    const onlyFillers = selectTopTags(
      [
        { tag: 'article', count: 5 },
        { tag: 'repo', count: 3 },
      ],
      10
    );
    expect(onlyFillers).toEqual([
      { tag: 'article', count: 5 },
      { tag: 'repo', count: 3 },
    ]);
  });

  it('uses windowed results when >= 3 technical tags exist, and falls back to all-time when window is sparse', async () => {
    // Case 1: Window has >= 3 technical tags -> single query only
    const richQuery = vi.fn(async (_q: string, _params?: unknown[]) => [
      { tag: 'article', count: 20 },
      { tag: 'mcp', count: 18 },
      { tag: 'agent', count: 15 },
      { tag: 'harness', count: 9 },
      { tag: 'evals', count: 5 },
    ]);
    const richSql = Object.assign(vi.fn(), { query: richQuery }) as unknown as SqlClient;

    const richStats = await queryTagStats(richSql, { days: 0, limit: 3 });
    expect(richQuery).toHaveBeenCalledTimes(1);
    expect(richQuery.mock.calls[0][1]).toEqual([7]); // 0 -> default 7 days
    expect(richStats).toEqual([
      { tag: 'mcp', count: 18 },
      { tag: 'agent', count: 15 },
      { tag: 'harness', count: 9 },
    ]);

    // Case 2: Window has only 2 technical tags (+ fillers) -> falls back to all-time query
    const sparseQuery = vi
      .fn()
      .mockResolvedValueOnce([
        { tag: 'article', count: 10 },
        { tag: 'repo', count: 8 },
        { tag: 'mcp', count: 2 },
        { tag: 'agent', count: 1 },
      ])
      .mockResolvedValueOnce([
        { tag: 'article', count: 100 },
        { tag: 'mcp', count: 22 },
        { tag: 'evals', count: 14 },
        { tag: 'agent', count: 12 },
        { tag: 'harness', count: 8 },
      ]);
    const sparseSql = Object.assign(vi.fn(), { query: sparseQuery }) as unknown as SqlClient;

    const fallbackStats = await queryTagStats(sparseSql, { days: 7, limit: 10 });
    expect(sparseQuery).toHaveBeenCalledTimes(2);
    expect(fallbackStats).toEqual([
      { tag: 'mcp', count: 22 },
      { tag: 'evals', count: 14 },
      { tag: 'agent', count: 12 },
      { tag: 'harness', count: 8 },
    ]);
  });
});

describe('POST /api/items/reanalyze-batch CJK filtering & batch execution', () => {
  it('detects CJK characters and clamps batch parameters', () => {
    expect(containsChinese('用于 Worktree 并行编码的 MCP 框架。')).toBe(true);
    expect(containsChinese('中文')).toBe(true);
    expect(containsChinese('Sandboxed MCP execution harness in Rust')).toBe(false);
    expect(containsChinese('')).toBe(false);
    expect(containsChinese(null)).toBe(false);

    expect(normalizeBatchLimit(undefined)).toBe(8);
    expect(normalizeBatchLimit(0)).toBe(1);
    expect(normalizeBatchLimit(99)).toBe(25);
    expect(normalizeMinScore(undefined)).toBe(50);
    expect(normalizeMinScore(-5)).toBe(0);
    expect(normalizeMinScore(150)).toBe(100);
  });

  it('selects non-Chinese high-score items via PostgreSQL CJK regex, updates via zh-CN LLM, and computes remaining', async () => {
    interface StoredItem {
      id: number;
      canonical_url: string;
      content_type: string;
      provenance: string;
      title: string;
      author: string;
      raw_summary: string;
      raw_content: string;
      metadata_json: Record<string, unknown>;
      score: number;
      one_liner: string;
    }

    const dbItems: StoredItem[] = [
      {
        id: 1,
        canonical_url: 'https://example.com/1',
        content_type: 'article',
        provenance: 'official',
        title: 'Already Chinese Item',
        author: 'Lab',
        raw_summary: 'Summary',
        raw_content: 'Content',
        metadata_json: {},
        score: 98,
        one_liner: '面向生产环境的 Agent 评测框架，支持自动回放与延迟剖析。',
      },
      {
        id: 2,
        canonical_url: 'https://example.com/2',
        content_type: 'harness',
        provenance: 'official',
        title: 'MCP Worktree Sandbox',
        author: 'Acme',
        raw_summary: 'Isolated worktree sandbox for parallel agents.',
        raw_content: 'Detailed architecture benchmarks.',
        metadata_json: {},
        score: 92,
        one_liner: 'Isolated worktree sandbox for parallel coding agents.',
      },
      {
        id: 3,
        canonical_url: 'https://example.com/3',
        content_type: 'article',
        provenance: 'engineering_blog',
        title: 'FlashMLA Kernel Deep Dive',
        author: 'DeepSeek',
        raw_summary: 'Low-latency MLA decoding kernel.',
        raw_content: 'Achieves 2.4x decode throughput on H800.',
        metadata_json: {},
        score: 84,
        one_liner: 'Low-latency MLA decoding kernel with 2.4x throughput.',
      },
      {
        id: 4,
        canonical_url: 'https://example.com/4',
        content_type: 'article',
        provenance: 'community',
        title: 'Remaining English Item',
        author: 'Dev',
        raw_summary: 'Context budget design notes.',
        raw_content: 'Notes on context engineering.',
        metadata_json: {},
        score: 70,
        one_liner: 'Context budget engineering patterns for LLM agents.',
      },
      {
        id: 5,
        canonical_url: 'https://example.com/5',
        content_type: 'article',
        provenance: 'community',
        title: 'Low Score English Item',
        author: 'PR',
        raw_summary: 'Event recap.',
        raw_content: 'Summit recap.',
        metadata_json: {},
        score: 30,
        one_liner: 'Annual conference recap.',
      },
    ];

    const capturedQueries: string[] = [];

    const taggedSql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join(' ');
      if (text.includes('INSERT INTO item_analyses')) {
        const itemId = Number(values[0]);
        const oneLiner = String(values[1]);
        const score = Number(values[3]);
        const target = dbItems.find((item) => item.id === itemId);
        if (target) {
          target.one_liner = oneLiner;
          target.score = score;
        }
      }
      return [];
    });

    const query = vi.fn(async (queryText: string, params: unknown[] = []) => {
      capturedQueries.push(queryText);
      const minScore = Number(params[0] ?? 0);
      const filterNonChinese = queryText.includes("!~ '[\\u4e00-\\u9fff]'");
      let matches = dbItems.filter(
        (item) => item.score >= minScore && (!filterNonChinese || !containsChinese(item.one_liner))
      );

      if (queryText.includes('COUNT(*)::int AS remaining')) {
        if (queryText.includes('NOT (i.id = ANY($2::bigint[]))')) {
          const excluded = new Set((params[1] as number[]) ?? []);
          matches = matches.filter((item) => !excluded.has(item.id));
        }
        return [{ remaining: matches.length }];
      }

      matches.sort((a, b) => b.score - a.score || b.id - a.id);
      const limit = Number(params[1] ?? 8);
      return matches.slice(0, limit);
    });

    const mockSql = Object.assign(taggedSql, { query }) as unknown as SqlClient;

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  oneLiner: '基于 Worktree 隔离的 MCP 执行框架，将并行编码吞吐提升 2.4 倍。',
                  verdict: 'must_read',
                  score: 90,
                  highlights: ['原生隔离 Worktree 执行环境', 'FlashMLA 解码吞吐提升 2.4 倍'],
                  fitScenarios: '适合构建高并发 Agent 工具链的工程团队。',
                  tags: ['mcp', 'harness', 'worktree'],
                  securitySummary: '未发现高危命令规则命中。',
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    try {
      const env = createTestEnv({
        FATHOM_LLM_API_KEY: 'test-llm-key',
        FATHOM_LLM_BASE_URL: 'https://llm.example.test/v1',
        FATHOM_LLM_MODEL: 'deepseek-chat',
      });

      const res = await reanalyzeBatch(env, { limit: 2, minScore: 50, onlyNonChinese: true }, mockSql);

      expect(res).toEqual({
        processed: 2,
        updated: 2,
        remaining: 1, // Item 4 (score 70) still non-Chinese; Item 5 is below minScore=50
        errors: [],
      });
      expect(capturedQueries[0]).toContain("COALESCE(a.one_liner, '') !~ '[\\u4e00-\\u9fff]'");
      expect(capturedQueries[0]).toContain('ORDER BY COALESCE(a.score, 0) DESC, i.id DESC');
      expect(containsChinese(dbItems.find((i) => i.id === 2)!.one_liner)).toBe(true);
      expect(containsChinese(dbItems.find((i) => i.id === 3)!.one_liner)).toBe(true);
      expect(containsChinese(dbItems.find((i) => i.id === 4)!.one_liner)).toBe(false);

      // Now test onlyNonChinese: false -> processes top 2 regardless of Chinese, remaining = 2
      const allRes = await reanalyzeBatch(
        env,
        { limit: 2, minScore: 50, onlyNonChinese: false },
        mockSql
      );
      expect(allRes.processed).toBe(2);
      expect(allRes.updated).toBe(2);
      expect(allRes.remaining).toBe(2); // 4 items >= 50 minus 2 processed
      expect(allRes.errors).toEqual([]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('captures per-item persistence errors in errors[] without aborting the batch', async () => {
    const rows = [
      {
        id: 21,
        canonical_url: 'https://example.com/21',
        content_type: 'article',
        provenance: 'official',
        title: 'Good Item',
        author: 'A',
        raw_summary: 'Concrete technical benchmark for agent sandboxes.',
        raw_content: 'Detailed notes.',
        metadata_json: {},
      },
      {
        id: 22,
        canonical_url: 'https://example.com/22',
        content_type: 'article',
        provenance: 'official',
        title: 'Failing DB Item',
        author: 'B',
        raw_summary: 'Triggers simulated DB write failure.',
        raw_content: 'Detailed notes.',
        metadata_json: {},
      },
    ];

    const taggedSql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join(' ');
      if (text.includes('INSERT INTO item_analyses') && Number(values[0]) === 22) {
        throw new Error('simulated db write timeout');
      }
      return [];
    });

    const query = vi.fn(async (queryText: string) => {
      if (queryText.includes('COUNT(*)::int AS remaining')) {
        return [{ remaining: 1 }];
      }
      return rows;
    });

    const mockSql = Object.assign(taggedSql, { query }) as unknown as SqlClient;
    const res = await reanalyzeBatch(createTestEnv(), { limit: 2, minScore: 50, onlyNonChinese: true }, mockSql);

    expect(res.processed).toBe(2);
    expect(res.updated).toBe(1);
    expect(res.remaining).toBe(1);
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0]).toContain('Item 22');
    expect(res.errors[0]).toContain('simulated db write timeout');
  });
});
