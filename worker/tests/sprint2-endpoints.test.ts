import { afterEach, describe, expect, it, vi } from 'vitest';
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
import { closeAllTestD1, createTestD1, insertRow } from './helpers/d1Harness';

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

afterEach(() => {
  closeAllTestD1();
});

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
    const recent = createTestD1({ seedSources: false }).db;
    const now = Date.now();
    const recentIso = new Date(now - 24 * 60 * 60 * 1000).toISOString();
    const tagSets = [
      ['article', 'mcp', 'agent', 'harness', 'evals'],
      ['article', 'mcp', 'agent', 'harness'],
      ['article', 'mcp', 'agent'],
      ['article', 'mcp'],
    ];
    for (let index = 0; index < tagSets.length; index++) {
      const itemId = index + 1;
      await insertRow(recent, 'items', {
        id: itemId,
        canonical_url: `https://example.com/tag-${itemId}`,
        title: `Tag item ${itemId}`,
        metadata_json: {},
        status: 'analyzed',
        published_at: recentIso,
        fetched_at: recentIso,
      });
      await insertRow(recent, 'item_analyses', {
        item_id: itemId,
        one_liner: 'Tag item',
        verdict: 'must_read',
        score: 90,
        tags_json: tagSets[index],
        highlights_json: [],
        security_report_json: {},
        model_name: 'test-model',
        analyzed_at: recentIso,
      });
    }

    const richStats = await queryTagStats(recent, { days: 0, limit: 3 });
    expect(richStats).toEqual([
      { tag: 'mcp', count: 4 },
      { tag: 'agent', count: 3 },
      { tag: 'harness', count: 2 },
    ]);

    const sparse = createTestD1({ seedSources: false }).db;
    const oldIso = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
    await insertRow(sparse, 'items', {
      id: 10,
      canonical_url: 'https://example.com/recent-mcp',
      title: 'Recent MCP',
      metadata_json: {},
      status: 'analyzed',
      published_at: recentIso,
      fetched_at: recentIso,
    });
    await insertRow(sparse, 'item_analyses', {
      item_id: 10,
      one_liner: 'Recent',
      verdict: 'must_read',
      score: 90,
      tags_json: ['mcp'],
      highlights_json: [],
      security_report_json: {},
      model_name: 'test-model',
      analyzed_at: recentIso,
    });
    await insertRow(sparse, 'items', {
      id: 11,
      canonical_url: 'https://example.com/old',
      title: 'Old',
      metadata_json: {},
      status: 'analyzed',
      published_at: oldIso,
      fetched_at: oldIso,
    });
    await insertRow(sparse, 'item_analyses', {
      item_id: 11,
      one_liner: 'Old',
      verdict: 'must_read',
      score: 90,
      tags_json: ['article', 'mcp', 'evals', 'agent', 'harness'],
      highlights_json: [],
      security_report_json: {},
      model_name: 'test-model',
      analyzed_at: oldIso,
    });

    const fallbackStats = await queryTagStats(sparse, { days: 7, limit: 10 });
    expect(fallbackStats).toEqual([
      { tag: 'mcp', count: 2 },
      { tag: 'agent', count: 1 },
      { tag: 'evals', count: 1 },
      { tag: 'harness', count: 1 },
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

  it('selects items missing bilingual enrichment, updates via single-call bilingual LLM, and returns full stats', async () => {
    const { db } = createTestD1({ seedSources: false });
    const storedItems = [
      {
        id: 1,
        title: 'Already Bilingual Item',
        canonical_url: 'https://example.com/1',
        published_at: '2026-12-10T10:00:00.000Z',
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
        title: 'MCP Worktree Sandbox',
        canonical_url: 'https://example.com/2',
        published_at: '2026-12-11T10:00:00.000Z',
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
        title: 'FlashMLA Kernel Deep Dive',
        canonical_url: 'https://example.com/3',
        published_at: '2026-12-12T10:00:00.000Z',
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
        title: 'Remaining English Item',
        canonical_url: 'https://example.com/4',
        published_at: '2026-12-09T10:00:00.000Z',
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
        title: 'Low Score English Item',
        canonical_url: 'https://example.com/5',
        published_at: '2026-12-12T11:00:00.000Z',
        verdict: 'skip',
        score: 30,
        one_liner: 'Annual conference recap.',
        title_zh: null,
        title_en: 'Low Score English Item',
        summary_zh: null,
        summary_en: 'Annual conference recap.',
      },
    ];
    for (const item of storedItems) {
      await insertRow(db, 'items', {
        id: item.id,
        canonical_url: item.canonical_url,
        title: item.title,
        author: 'test',
        raw_summary: item.one_liner,
        raw_content: 'Content',
        metadata_json: {},
        status: 'analyzed',
        published_at: item.published_at,
        fetched_at: item.published_at,
      });
      await insertRow(db, 'item_analyses', {
        item_id: item.id,
        one_liner: item.one_liner,
        title_zh: item.title_zh,
        title_en: item.title_en,
        summary_zh: item.summary_zh,
        summary_en: item.summary_en,
        verdict: item.verdict,
        score: item.score,
        highlights_json: [],
        tags_json: [],
        security_report_json: {},
        model_name: 'old-model',
        analyzed_at: item.published_at,
      });
    }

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
        DB: db,
        FATHOM_LLM_API_KEY: 'test-llm-key',
        FATHOM_LLM_BASE_URL: 'https://llm.example.test/v1',
        FATHOM_LLM_MODEL: 'deepseek-chat',
      });

      const res = await reanalyzeBatch(env, { limit: 2, minScore: 50, onlyNonChinese: true }, db);

      expect(res).toEqual({
        requested: 2,
        processed: 2,
        updated: 2,
        failed: 0,
        remaining: 1, // Item 4 (score 70) still missing bilingual; Item 5 is below minScore=50
        remainingMissingBilingual: 1,
        errors: [],
      });
      const item2 = await db
        .prepare('SELECT title_zh, score FROM item_analyses WHERE item_id = 2')
        .first<{ title_zh: string; score: number }>();
      expect(item2?.title_zh).toBe('Worktree 隔离沙箱将并行编码吞吐提升 2.4 倍');
      const item3 = await db
        .prepare('SELECT summary_en FROM item_analyses WHERE item_id = 3')
        .first<{ summary_en: string }>();
      expect(item3?.summary_en).toContain('2.4x parallel throughput');
      const item4 = await db
        .prepare('SELECT title_zh FROM item_analyses WHERE item_id = 4')
        .first<{ title_zh: string | null }>();
      expect(item4?.title_zh).toBeNull();

      const allRes = await reanalyzeBatch(
        env,
        { limit: 2, minScore: 50, onlyMissingBilingual: false },
        db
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
    const { adapter, db } = createTestD1({ seedSources: false });
    for (const [id, score] of [
      [21, 60],
      [22, 55],
    ] as const) {
      await insertRow(db, 'items', {
        id,
        canonical_url: `https://example.com/${id}`,
        title: `Item ${id}`,
        author: 'A',
        raw_summary: 'Concrete technical benchmark for agent sandboxes.',
        raw_content: 'Detailed notes.',
        metadata_json: {},
        status: 'analyzed',
        published_at: '2026-12-12T10:00:00.000Z',
        fetched_at: '2026-12-12T10:00:00.000Z',
      });
      await insertRow(db, 'item_analyses', {
        item_id: id,
        one_liner: 'English only one liner.',
        title_zh: null,
        summary_zh: null,
        summary_en: null,
        verdict: 'must_read',
        score,
        highlights_json: [],
        tags_json: [],
        security_report_json: {},
        model_name: 'old-model',
        analyzed_at: '2026-12-12T10:00:00.000Z',
      });
    }
    adapter.rawDb.exec(`
      CREATE TRIGGER fail_item_22_upsert
      BEFORE UPDATE ON item_analyses
      WHEN NEW.item_id = 22
      BEGIN
        SELECT RAISE(ABORT, 'simulated db write timeout');
      END;
    `);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title_zh: '测试标题',
                  title_en: 'Test Title',
                  summary_zh: '测试摘要内容。',
                  summary_en: 'Test summary content.',
                  highlights_zh: ['测试要点'],
                  highlights_en: ['Test point'],
                  verdict: 'must_read',
                  score: 80,
                  fitScenarios: '测试场景。',
                  tags: ['mcp'],
                  securitySummary: '安全。',
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const env = createTestEnv({
      DB: db,
      FATHOM_LLM_API_KEY: 'test-llm-key',
      FATHOM_LLM_BASE_URL: 'https://llm.example.test/v1',
      FATHOM_LLM_MODEL: 'deepseek-chat',
    });
    const res = await reanalyzeBatch(env, { limit: 2, minScore: 50, onlyNonChinese: true }, db);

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
