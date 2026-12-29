import { describe, expect, it, vi } from 'vitest';
import { signJwt } from '../src/auth';
import * as db from '../src/db';
import type { SqlClient } from '../src/db';
import { app } from '../src/index';
import {
  deduplicateWeeklyItems,
  normalizeWeeklyDays,
  normalizeWeeklyLimit,
  normalizeWeeklyPack,
  resolveWeeklyDedupKey,
} from '../src/routes/digests';
import type { ItemCard, WeeklyTopResponse, WorkerEnv } from '../src/types';

function createTestEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ASSETS: { fetch: async () => new Response('ok') } as unknown as Fetcher,
    DATABASE_URL: 'postgresql://user:pass@localhost/neondb',
    FATHOM_ADMIN_PASSWORD: 'test-password',
    FATHOM_AUTH_JWT_SECRET: 'test-jwt-secret-with-at-least-32-chars',
    ...overrides,
  };
}

function makeCard(overrides: Partial<ItemCard> = {}): ItemCard {
  const now = '2026-12-14T10:00:00.000Z';
  return {
    id: 1,
    sourceId: 1,
    sourceName: 'Agent Radar',
    packCode: 'ai_agent',
    canonicalUrl: 'https://example.com/item-1',
    contentType: 'article',
    provenance: 'community',
    title: 'Sample Item',
    titleZh: null,
    titleEn: null,
    summaryZh: null,
    summaryEn: null,
    highlightsZh: [],
    highlightsEn: [],
    author: 'alice',
    rawSummary: 'Summary',
    metadata: {},
    status: 'analyzed',
    publishedAt: now,
    fetchedAt: now,
    analysis: {
      oneLiner: 'One liner',
      titleZh: null,
      titleEn: null,
      summaryZh: null,
      summaryEn: null,
      highlightsZh: [],
      highlightsEn: [],
      verdict: 'must_read',
      score: 90,
      highlights: ['Key point'],
      fitScenarios: 'Engineering teams',
      tags: ['mcp'],
      securityReport: { risk_level: 'low', has_skill_md: false, findings: [] },
      modelName: 'gpt-4o-mini',
      analyzedAt: now,
    },
    note: {
      isBookmarked: false,
      isRead: false,
      noteMarkdown: null,
      updatedAt: null,
    },
    eventKey: null,
    resonanceCount: 1,
    resonanceBoost: 0,
    relatedSignals: [],
    ...overrides,
  };
}

describe('Weekly Top 10 helpers (clamping & deduplication)', () => {
  it('clamps days (1..30, default 7), limit (1..20, default 10), and normalizes pack', () => {
    expect(normalizeWeeklyDays(undefined)).toBe(7);
    expect(normalizeWeeklyDays('')).toBe(7);
    expect(normalizeWeeklyDays('not-a-num')).toBe(7);
    expect(normalizeWeeklyDays('0')).toBe(1);
    expect(normalizeWeeklyDays(-3)).toBe(1);
    expect(normalizeWeeklyDays('45')).toBe(30);
    expect(normalizeWeeklyDays('14')).toBe(14);

    expect(normalizeWeeklyLimit(undefined)).toBe(10);
    expect(normalizeWeeklyLimit('abc')).toBe(10);
    expect(normalizeWeeklyLimit(0)).toBe(1);
    expect(normalizeWeeklyLimit(99)).toBe(20);
    expect(normalizeWeeklyLimit('5')).toBe(5);

    expect(normalizeWeeklyPack(undefined)).toBeNull();
    expect(normalizeWeeklyPack('   ')).toBeNull();
    expect(normalizeWeeklyPack('ALL')).toBeNull();
    expect(normalizeWeeklyPack(' ai_agent ')).toBe('ai_agent');
  });

  it('deduplicates multiple releases from the same GitHub repo and normalized canonical URLs', () => {
    const baseAnalysis = makeCard().analysis!;
    const claudeV12 = makeCard({
      id: 102,
      sourceId: 1,
      title: 'claude-code v1.0.12',
      canonicalUrl: 'https://github.com/anthropics/claude-code/releases/tag/v1.0.12',
      metadata: { repo_full_name: 'anthropics/claude-code' },
      analysis: { ...baseAnalysis, score: 96 },
    });
    const claudeV10 = makeCard({
      id: 101,
      sourceId: 1,
      title: 'claude-code v1.0.10',
      canonicalUrl: 'https://github.com/Anthropics/Claude-Code/releases/tag/v1.0.10',
      metadata: {},
      analysis: { ...baseAnalysis, score: 88 },
    });
    const articlePrimary = makeCard({
      id: 103,
      sourceId: 2,
      title: 'Context Harness',
      canonicalUrl: 'https://www.anthropic.com/engineering/context-harnesses?utm_source=hn',
      analysis: { ...baseAnalysis, score: 92 },
    });
    const articleMirror = makeCard({
      id: 104,
      sourceId: 2,
      title: 'Context Harness (Trailing Slash)',
      canonicalUrl: 'https://www.anthropic.com/engineering/context-harnesses/',
      analysis: { ...baseAnalysis, score: 74 },
    });
    const thirdDistinct = makeCard({
      id: 105,
      sourceId: 3,
      title: 'MCP Server Toolkit',
      canonicalUrl: 'https://github.com/modelcontextprotocol/servers',
      analysis: { ...baseAnalysis, score: 85 },
    });

    expect(resolveWeeklyDedupKey(claudeV12)).toBe('repo:anthropics/claude-code');
    expect(resolveWeeklyDedupKey(claudeV10)).toBe('repo:anthropics/claude-code');
    expect(resolveWeeklyDedupKey(articlePrimary)).toBe(resolveWeeklyDedupKey(articleMirror));

    const deduped = deduplicateWeeklyItems(
      [claudeV12, claudeV10, articlePrimary, articleMirror, thirdDistinct],
      10
    );
    expect(deduped.map((item) => item.id)).toEqual([102, 103, 105]);
    expect(deduped[0].resonanceCount).toBe(1);
    expect(deduped[0].resonanceBoost).toBe(0);
    expect(deduped[0].relatedSignals.map((s) => s.id)).toEqual([101]);

    const limited = deduplicateWeeklyItems(
      [claudeV12, claudeV10, articlePrimary, articleMirror, thirdDistinct],
      2
    );
    expect(limited.map((item) => item.id)).toEqual([102, 103]);
  });
});

describe('GET /api/digests/weekly route parity & caching', () => {
  it('routes cleanly without shadowing, deduplicates repos, excludes skip, populates bilingual ItemCard & sets Cache-Control', async () => {
    const env = createTestEnv();
    const capturedQueries: Array<{ sqlText: string; params: unknown[] }> = [];

    const candidateRows = [
      {
        id: 501,
        source_id: 10,
        canonical_url: 'https://github.com/anthropics/claude-code/releases/tag/v1.0.12',
        content_type: 'release',
        provenance: 'official',
        title: 'claude-code v1.0.12',
        author: 'anthropics',
        raw_summary: 'Worktree & MCP sandbox release',
        metadata_json: { repo_full_name: 'anthropics/claude-code', stars: 32500 },
        status: 'analyzed',
        published_at: '2026-12-14T08:00:00.000Z',
        fetched_at: '2026-12-14T08:05:00.000Z',
        source_name: 'Releases: anthropics/claude-code',
        source_pack_code: 'ai_agent',
        analysis_id: 901,
        one_liner: 'Claude Code v1.0.12 引入原生 Worktree 与 MCP 权限审计。',
        title_zh: 'Claude Code v1.0.12 发布：原生 Worktree 隔离与 MCP 沙箱',
        title_en: 'Claude Code v1.0.12 Adds Native Worktree & MCP Sandbox',
        summary_zh: '支持多 Agent 并行 Worktree 执行与更严格的 MCP 权限审计。',
        summary_en: 'Adds parallel Worktree execution and stricter MCP permission auditing.',
        highlights_zh_json: ['原生 Worktree 隔离', 'MCP 权限审计'],
        highlights_en_json: ['Native Worktree isolation', 'MCP permission auditing'],
        verdict: 'must_read',
        score: 96,
        highlights_json: ['原生 Worktree 隔离', 'MCP 权限审计'],
        fit_scenarios: 'AI coding teams',
        tags_json: ['claude-code', 'mcp'],
        security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
        model_name: 'gpt-4o-mini',
        analyzed_at: '2026-12-14T08:06:00.000Z',
        note_id: null,
        note_is_bookmarked: false,
        note_is_read: false,
        note_markdown: null,
        note_updated_at: null,
      },
      {
        id: 500,
        source_id: 10,
        canonical_url: 'https://github.com/anthropics/claude-code/releases/tag/v1.0.10',
        content_type: 'release',
        provenance: 'official',
        title: 'claude-code v1.0.10',
        author: 'anthropics',
        raw_summary: 'Earlier release from same repo',
        metadata_json: { repo_full_name: 'anthropics/claude-code', stars: 32000 },
        status: 'analyzed',
        published_at: '2026-12-12T08:00:00.000Z',
        fetched_at: '2026-12-12T08:05:00.000Z',
        source_name: 'Releases: anthropics/claude-code',
        source_pack_code: 'ai_agent',
        analysis_id: 900,
        one_liner: 'Older claude-code patch.',
        title_zh: 'Claude Code v1.0.10 补丁发布',
        title_en: 'Claude Code v1.0.10 Patch',
        summary_zh: '修复若干 CLI 问题。',
        summary_en: 'Fixes minor CLI bugs.',
        highlights_zh_json: ['修复 CLI 问题'],
        highlights_en_json: ['Minor CLI fixes'],
        verdict: 'must_read',
        score: 88,
        highlights_json: ['修复 CLI 问题'],
        fit_scenarios: 'AI coding teams',
        tags_json: ['claude-code'],
        security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
        model_name: 'gpt-4o-mini',
        analyzed_at: '2026-12-12T08:06:00.000Z',
        note_id: null,
        note_is_bookmarked: false,
        note_is_read: false,
        note_markdown: null,
        note_updated_at: null,
      },
      {
        id: 502,
        source_id: 20,
        canonical_url: 'https://www.anthropic.com/engineering/context-harnesses',
        content_type: 'article',
        provenance: 'engineering_blog',
        title: 'Building Effective Context Harnesses',
        author: 'Anthropic',
        raw_summary: 'Context harness patterns',
        metadata_json: {},
        status: 'analyzed',
        published_at: '2026-12-13T12:00:00.000Z',
        fetched_at: '2026-12-13T12:05:00.000Z',
        source_name: 'Anthropic Engineering',
        source_pack_code: 'ai_engineering',
        analysis_id: 902,
        one_liner: '生产级 Agent 上下文编排方法论。',
        title_zh: '构建高效 Agent 上下文编排 Harness',
        title_en: 'Building Effective Context Harnesses',
        summary_zh: '总结上下文预算控制与确定性评测方法。',
        summary_en: 'Covers context budgeting and deterministic evaluations.',
        highlights_zh_json: ['确定性评测'],
        highlights_en_json: ['Deterministic evals'],
        verdict: 'must_read',
        score: 92,
        highlights_json: ['确定性评测'],
        fit_scenarios: 'Staff engineers',
        tags_json: ['evals', 'harness'],
        security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
        model_name: 'gpt-4o-mini',
        analyzed_at: '2026-12-13T12:06:00.000Z',
        note_id: 77,
        note_is_bookmarked: true,
        note_is_read: true,
        note_markdown: 'Private user takeaway',
        note_updated_at: '2026-12-14T09:00:00.000Z',
      },
    ];

    const query = vi.fn(async (sqlText: string, params: unknown[] = []) => {
      capturedQueries.push({ sqlText, params });
      if (sqlText.includes('total_signals')) {
        return [{ total_signals: 412, analyzed_count: 400, must_read_count: 95 }];
      }
      if (sqlText.includes('GROUP BY')) {
        return [
          { pack_code: 'ai_agent', count: 180 },
          { pack_code: 'ai_engineering', count: 92 },
        ];
      }
      if (sqlText.includes('ORDER BY COALESCE(a.score, 0) DESC')) {
        return candidateRows;
      }
      return [];
    });

    const mockSql = Object.assign(vi.fn(), { query }) as unknown as SqlClient;
    const sqlSpy = vi.spyOn(db, 'getSql').mockReturnValue(mockSql);

    try {
      // 1. Public unauthenticated GET /api/digests/weekly
      const res = await app.fetch(
        new Request('https://fathom.example.workers.dev/api/digests/weekly?days=7&limit=10'),
        env
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe(
        'public, max-age=60, s-maxage=3600, stale-while-revalidate=7200'
      );

      const body = (await res.json()) as WeeklyTopResponse;
      expect(body.days).toBe(7);
      expect(body.limit).toBe(10);
      expect(body.pack).toBeNull();
      expect(body.weekEnd).toBe(body.generatedAt);
      expect(Date.parse(body.weekEnd) - Date.parse(body.weekStart)).toBe(7 * 24 * 60 * 60 * 1000);
      expect(body.totalSignals).toBe(412);
      expect(body.mustReadCount).toBe(95);
      expect(body.analyzedCount).toBe(400);
      expect(body.packBreakdown).toEqual([
        { packCode: 'ai_agent', count: 180 },
        { packCode: 'ai_engineering', count: 92 },
      ]);

      // Repo deduplication collapsed 501 + 500 -> keeps 501 (score 96), plus 502 (score 92)
      expect(body.items.map((item) => item.id)).toEqual([501, 502]);
      expect(body.items[0].titleZh).toBe('Claude Code v1.0.12 发布：原生 Worktree 隔离与 MCP 沙箱');
      expect(body.items[0].titleEn).toBe('Claude Code v1.0.12 Adds Native Worktree & MCP Sandbox');
      expect(body.items[0].highlightsZh).toEqual(['原生 Worktree 隔离', 'MCP 权限审计']);
      expect(body.items[0].highlightsEn).toEqual(['Native Worktree isolation', 'MCP permission auditing']);

      // Unauthenticated response MUST NOT leak private notes even if row had note fields
      expect(body.items[1].note).toEqual({
        isBookmarked: false,
        isRead: false,
        noteMarkdown: null,
        updatedAt: null,
      });

      // Verify SQL enforces skip exclusion and does not join user_notes for anonymous traffic
      const candidateQuery = capturedQueries.find((q) =>
        q.sqlText.includes('ORDER BY COALESCE(a.score, 0) DESC')
      );
      expect(candidateQuery?.sqlText).toContain("LOWER(a.verdict) <> 'skip'");
      expect(candidateQuery?.sqlText).toContain('COALESCE(i.published_at, i.fetched_at)');
      expect(candidateQuery?.sqlText).not.toContain('LEFT JOIN user_notes');

      // 2. Authenticated GET /api/digests/weekly?days=99&limit=50&pack=ai_agent
      capturedQueries.length = 0;
      const userJwt = await signJwt(
        { id: 7, username: 'reader', displayName: 'Reader', avatarUrl: null, role: 'USER' },
        env.FATHOM_AUTH_JWT_SECRET!
      );
      const authRes = await app.fetch(
        new Request('https://fathom.example.workers.dev/api/digests/weekly?days=99&limit=50&pack=ai_agent', {
          headers: { Authorization: `Bearer ${userJwt.token}` },
        }),
        env
      );
      expect(authRes.status).toBe(200);
      expect(authRes.headers.get('Cache-Control')).toBe('private, no-store');

      const authBody = (await authRes.json()) as WeeklyTopResponse;
      expect(authBody.days).toBe(30);
      expect(authBody.limit).toBe(20);
      expect(authBody.pack).toBe('ai_agent');
      expect(authBody.items[1].note.isBookmarked).toBe(true);
      expect(authBody.items[1].note.noteMarkdown).toBe('Private user takeaway');

      const authCandidateQuery = capturedQueries.find((q) =>
        q.sqlText.includes('ORDER BY COALESCE(a.score, 0) DESC')
      );
      expect(authCandidateQuery?.sqlText).toContain('LEFT JOIN user_notes n ON n.item_id = i.id AND n.user_id = $2');
      expect(authCandidateQuery?.params).toContain(7);
      expect(authCandidateQuery?.params).toContain('ai_agent');
      expect(authCandidateQuery?.params).toContain(80);
    } finally {
      sqlSpy.mockRestore();
    }
  });
});
