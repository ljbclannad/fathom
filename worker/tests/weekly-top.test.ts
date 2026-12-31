import { afterEach, describe, expect, it } from 'vitest';
import { signJwt } from '../src/auth';
import { app } from '../src/index';
import {
  deduplicateWeeklyItems,
  normalizeWeeklyDays,
  normalizeWeeklyLimit,
  normalizeWeeklyPack,
  resolveWeeklyDedupKey,
} from '../src/routes/digests';
import type { ItemCard, WeeklyTopResponse, WorkerEnv } from '../src/types';
import { closeAllTestD1, createTestD1, insertRow } from './helpers/d1Harness';

function createTestEnv(db: D1Database, overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ASSETS: { fetch: async () => new Response('ok') } as unknown as Fetcher,
    FATHOM_ADMIN_PASSWORD: 'test-password',
    FATHOM_AUTH_JWT_SECRET: 'test-jwt-secret-with-at-least-32-chars',
    DB: db,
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

afterEach(() => {
  closeAllTestD1();
});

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
    const { db } = createTestD1({ seedSources: false });
    const now = Date.now();
    const isoAgo = (days: number) => new Date(now - days * 24 * 60 * 60 * 1000).toISOString();

    await insertRow(db, 'users', {
      id: 7,
      username: 'reader',
      display_name: 'Reader',
      role: 'USER',
    });
    await insertRow(db, 'sources', {
      id: 10,
      pack_code: 'ai_agent',
      source_type: 'github_release',
      name: 'Releases: anthropics/claude-code',
      endpoint: 'anthropics/claude-code',
      config_json: {},
      fetch_interval_min: 60,
      enabled: 1,
    });
    await insertRow(db, 'sources', {
      id: 20,
      pack_code: 'ai_engineering',
      source_type: 'rss',
      name: 'Anthropic Engineering',
      endpoint: 'https://www.anthropic.com/engineering',
      config_json: {},
      fetch_interval_min: 180,
      enabled: 1,
    });

    const items = [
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
        published_at: isoAgo(1),
        fetched_at: isoAgo(1),
        analysisId: 901,
        oneLiner: 'Claude Code v1.0.12 引入原生 Worktree 与 MCP 权限审计。',
        titleZh: 'Claude Code v1.0.12 发布：原生 Worktree 隔离与 MCP 沙箱',
        titleEn: 'Claude Code v1.0.12 Adds Native Worktree & MCP Sandbox',
        summaryZh: '支持多 Agent 并行 Worktree 执行与更严格的 MCP 权限审计。',
        summaryEn: 'Adds parallel Worktree execution and stricter MCP permission auditing.',
        highlightsZh: ['原生 Worktree 隔离', 'MCP 权限审计'],
        highlightsEn: ['Native Worktree isolation', 'MCP permission auditing'],
        verdict: 'must_read',
        score: 96,
        tags: ['claude-code', 'mcp'],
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
        published_at: isoAgo(3),
        fetched_at: isoAgo(3),
        analysisId: 900,
        oneLiner: 'Older claude-code patch.',
        titleZh: 'Claude Code v1.0.10 补丁发布',
        titleEn: 'Claude Code v1.0.10 Patch',
        summaryZh: '修复若干 CLI 问题。',
        summaryEn: 'Fixes minor CLI bugs.',
        highlightsZh: ['修复 CLI 问题'],
        highlightsEn: ['Minor CLI fixes'],
        verdict: 'must_read',
        score: 88,
        tags: ['claude-code'],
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
        published_at: isoAgo(2),
        fetched_at: isoAgo(2),
        analysisId: 902,
        oneLiner: '生产级 Agent 上下文编排方法论。',
        titleZh: '构建高效 Agent 上下文编排 Harness',
        titleEn: 'Building Effective Context Harnesses',
        summaryZh: '总结上下文预算控制与确定性评测方法。',
        summaryEn: 'Covers context budgeting and deterministic evaluations.',
        highlightsZh: ['确定性评测'],
        highlightsEn: ['Deterministic evals'],
        verdict: 'must_read',
        score: 92,
        tags: ['evals', 'harness'],
      },
    ];

    for (const item of items) {
      await insertRow(db, 'items', {
        id: item.id,
        source_id: item.source_id,
        canonical_url: item.canonical_url,
        content_type: item.content_type,
        provenance: item.provenance,
        title: item.title,
        author: item.author,
        raw_summary: item.raw_summary,
        raw_content: '',
        metadata_json: item.metadata_json,
        status: item.status,
        published_at: item.published_at,
        fetched_at: item.fetched_at,
      });
      await insertRow(db, 'item_analyses', {
        id: item.analysisId,
        item_id: item.id,
        one_liner: item.oneLiner,
        title_zh: item.titleZh,
        title_en: item.titleEn,
        summary_zh: item.summaryZh,
        summary_en: item.summaryEn,
        highlights_zh_json: item.highlightsZh,
        highlights_en_json: item.highlightsEn,
        verdict: item.verdict,
        score: item.score,
        highlights_json: item.highlightsZh,
        fit_scenarios: 'AI coding teams',
        tags_json: item.tags,
        security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
        model_name: 'gpt-4o-mini',
        analyzed_at: item.published_at,
      });
    }
    await insertRow(db, 'user_notes', {
      user_id: 7,
      item_id: 501,
      is_bookmarked: 1,
      is_read: 1,
      note_markdown: 'Private user takeaway',
      updated_at: nowIsoDate(now),
    });

    const env = createTestEnv(db);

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
    expect(body.totalSignals).toBe(3);
    expect(body.mustReadCount).toBe(3);
    expect(body.analyzedCount).toBe(3);
    expect(body.packBreakdown).toEqual([
      { packCode: 'ai_agent', count: 2 },
      { packCode: 'ai_engineering', count: 1 },
    ]);

    // Repo deduplication collapsed 501 + 500 -> keeps 501 (score 96), plus 502 (score 92)
    expect(body.items.map((item) => item.id)).toEqual([501, 502]);
    expect(body.items[0].titleZh).toBe('Claude Code v1.0.12 发布：原生 Worktree 隔离与 MCP 沙箱');
    expect(body.items[0].titleEn).toBe('Claude Code v1.0.12 Adds Native Worktree & MCP Sandbox');
    expect(body.items[0].highlightsZh).toEqual(['原生 Worktree 隔离', 'MCP 权限审计']);
    expect(body.items[0].highlightsEn).toEqual(['Native Worktree isolation', 'MCP permission auditing']);

    // Unauthenticated response MUST NOT leak private notes even if user_notes row exists
    expect(body.items[0].note).toEqual({
      isBookmarked: false,
      isRead: false,
      noteMarkdown: null,
      updatedAt: null,
    });
    expect(body.items[1].note).toEqual({
      isBookmarked: false,
      isRead: false,
      noteMarkdown: null,
      updatedAt: null,
    });

    // 2. Authenticated GET /api/digests/weekly?days=99&limit=50&pack=ai_agent
    await env.DB!.prepare("UPDATE users SET github_id = '7' WHERE id = 7").run();
    const userJwt = await signJwt(
      { subject: 'github:7', id: 7, username: 'reader', displayName: 'Reader', avatarUrl: null, role: 'USER' },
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
    expect(authBody.items.map((item) => item.id)).toEqual([501]);
    expect(authBody.items[0].note.isBookmarked).toBe(true);
    expect(authBody.items[0].note.isRead).toBe(true);
    expect(authBody.items[0].note.noteMarkdown).toBe('Private user takeaway');
  });
});

function nowIsoDate(ms: number): string {
  return new Date(ms).toISOString();
}
