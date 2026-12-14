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
    expect(normalizeBatchLimit(99)).toBe(20);
    expect(normalizeMinScore(undefined)).toBe(50);
    expect(normalizeMinScore(-5)).toBe(0);
    expect(normalizeMinScore(150)).toBe(100);
  });

  it('selects items missing bilingual enrichment via PostgreSQL filter, updates via single-call bilingual LLM, and returns full stats', async () => {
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
      published_at: string;
      verdict: string;
      score: number;
      one_liner: string;
      title_zh: string | null;
      title_en: string | null;
      summary_zh: string | null;
      summary_en: string | null;
    }

    const dbItems: StoredItem[] = [
      {
        id: 1,
        canonical_url: 'https://example.com/1',
        content_type: 'article',
        provenance: 'official',
        title: 'Already Bilingual Item',
        author: 'Lab',
        raw_summary: 'Summary',
        raw_content: 'Content',
        metadata_json: {},
        published_at: '2026-12-10T10:00:00Z',
        verdict: 'must_read',
        score: 98,
        one_liner: '面向生产环境的 Agent 评测框架，支持自动回放与延迟剖析。',
        title_zh: '生产级 Agent 评测框架支持自动回放',
        title_en: 'Production Agent Evaluation Framework with Replay',
        summary_zh: '面向生产环境的 Agent 评测框架，支持自动回放与延迟剖析。',
        summary_en: 'Production agent evaluation framework with deterministic replay and latency profiling.',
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
        published_at: '2026-12-11T10:00:00Z',
        verdict: 'must_read',
        score: 92,
        one_liner: 'Isolated worktree sandbox for parallel coding agents.',
        title_zh: null,
        title_en: 'MCP Worktree Sandbox',
        summary_zh: null,
        summary_en: 'Isolated worktree sandbox for parallel coding agents.',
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
        published_at: '2026-12-12T10:00:00Z',
        verdict: 'must_read',
        score: 84,
        one_liner: '已有旧版中文摘要但缺少双语字段。',
        title_zh: null,
        title_en: null,
        summary_zh: null,
        summary_en: null,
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
        published_at: '2026-12-09T10:00:00Z',
        verdict: 'skim',
        score: 70,
        one_liner: 'Context budget engineering patterns for LLM agents.',
        title_zh: null,
        title_en: 'Remaining English Item',
        summary_zh: null,
        summary_en: 'Context budget engineering patterns for LLM agents.',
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
        published_at: '2026-12-12T11:00:00Z',
        verdict: 'skip',
        score: 30,
        one_liner: 'Annual conference recap.',
        title_zh: null,
        title_en: 'Low Score English Item',
        summary_zh: null,
        summary_en: 'Annual conference recap.',
      },
    ];

    const isMissingBilingualRow = (item: StoredItem) =>
      !containsChinese(item.one_liner) || !item.title_zh || !item.summary_zh || !item.summary_en;

    const capturedQueries: string[] = [];

    const taggedSql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join(' ');
      if (text.includes('INSERT INTO item_analyses')) {
        const itemId = Number(values[0]);
        const oneLiner = String(values[1]);
        const titleZh = values[2] == null ? null : String(values[2]);
        const titleEn = values[3] == null ? null : String(values[3]);
        const summaryZh = values[4] == null ? null : String(values[4]);
        const summaryEn = values[5] == null ? null : String(values[5]);
        const score = Number(values[9]);
        const target = dbItems.find((item) => item.id === itemId);
        if (target) {
          target.one_liner = oneLiner;
          target.title_zh = titleZh;
          target.title_en = titleEn;
          target.summary_zh = summaryZh;
          target.summary_en = summaryEn;
          target.score = score;
        }
      }
      return [];
    });

    const query = vi.fn(async (queryText: string, params: unknown[] = []) => {
      capturedQueries.push(queryText);
      const minScore = Number(params[0] ?? 0);
      const filterMissingBilingual = queryText.includes('a.title_zh');
      let matches = dbItems.filter(
        (item) => item.score >= minScore && (!filterMissingBilingual || isMissingBilingualRow(item))
      );

      if (queryText.includes('COUNT(*)::int AS remaining')) {
        if (queryText.includes('NOT (i.id = ANY($2::bigint[]))')) {
          const excluded = new Set((params[1] as number[]) ?? []);
          matches = matches.filter((item) => !excluded.has(item.id));
        }
        return [{ remaining: matches.length }];
      }

      matches.sort(
        (a, b) =>
          (a.verdict === 'skip' ? 1 : 0) - (b.verdict === 'skip' ? 1 : 0) ||
          b.score - a.score ||
          new Date(b.published_at).getTime() - new Date(a.published_at).getTime() ||
          b.id - a.id
      );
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
                  title_zh: 'Worktree 隔离沙箱将并行编码吞吐提升 2.4 倍',
                  title_en: 'Worktree Sandbox Boosts Parallel Agent Throughput 2.4x',
                  summary_zh: '基于 Worktree 隔离的 MCP 执行框架，将并行编码吞吐提升 2.4 倍。',
                  summary_en: 'MCP execution framework using git worktree isolation for 2.4x parallel throughput.',
                  highlights_zh: ['原生隔离 Worktree 执行环境', 'FlashMLA 解码吞吐提升 2.4 倍'],
                  highlights_en: ['Native git worktree isolation', '2.4x decode throughput with FlashMLA'],
                  verdict: 'must_read',
                  score: 90,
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
        requested: 2,
        processed: 2,
        updated: 2,
        failed: 0,
        remaining: 1, // Item 4 (score 70) still missing bilingual; Item 5 is below minScore=50
        remainingMissingBilingual: 1,
        errors: [],
      });
      expect(capturedQueries[0]).toContain("COALESCE(a.one_liner, '') !~ '[\\u4e00-\\u9fff]'");
      expect(capturedQueries[0]).toContain("NULLIF(BTRIM(COALESCE(a.title_zh, '')), '') IS NULL");
      expect(capturedQueries[0]).toContain("NULLIF(BTRIM(COALESCE(a.summary_en, '')), '') IS NULL");
      expect(capturedQueries[0]).toContain("CASE WHEN LOWER(COALESCE(a.verdict, '')) = 'skip' THEN 1 ELSE 0 END ASC");
      expect(capturedQueries[0]).toContain('COALESCE(a.score, 0) DESC');
      expect(capturedQueries[0]).toContain('COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST');
      expect(dbItems.find((i) => i.id === 2)!.title_zh).toBe('Worktree 隔离沙箱将并行编码吞吐提升 2.4 倍');
      expect(dbItems.find((i) => i.id === 3)!.summary_en).toContain('2.4x parallel throughput');
      expect(dbItems.find((i) => i.id === 4)!.title_zh).toBeNull();

      // Now test onlyMissingBilingual: false -> processes top 2 regardless of bilingual status
      const allRes = await reanalyzeBatch(
        env,
        { limit: 2, minScore: 50, onlyMissingBilingual: false },
        mockSql
      );
      expect(allRes.requested).toBe(2);
      expect(allRes.processed).toBe(2);
      expect(allRes.updated).toBe(2);
      expect(allRes.failed).toBe(0);
      expect(allRes.remaining).toBe(2); // 4 items >= 50 minus 2 processed
      expect(allRes.remainingMissingBilingual).toBe(1); // Item 4 still missing bilingual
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

    expect(res.requested).toBe(2);
    expect(res.processed).toBe(2);
    expect(res.updated).toBe(1);
    expect(res.failed).toBe(1);
    expect(res.remaining).toBe(1);
    expect(res.remainingMissingBilingual).toBe(1);
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0]).toContain('Item 22');
    expect(res.errors[0]).toContain('simulated db write timeout');
  });
});
