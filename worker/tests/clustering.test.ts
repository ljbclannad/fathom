import { describe, expect, it, vi } from 'vitest';
import * as db from '../src/db';
import type { SqlClient } from '../src/db';
import { app } from '../src/index';
import {
  clusterItems,
  extractEventKey,
  extractSearchToken,
  toSqlLikePattern,
} from '../src/lib/clustering';
import type { ItemCard, ItemDetail, WeeklyTopResponse, WorkerEnv } from '../src/types';

function createTestEnv(): WorkerEnv {
  return {
    ASSETS: { fetch: async () => new Response('ok') } as unknown as Fetcher,
    DATABASE_URL: 'postgresql://user:pass@localhost/neondb',
    FATHOM_ADMIN_PASSWORD: 'test-password',
    FATHOM_AUTH_JWT_SECRET: 'test-jwt-secret-with-at-least-32-chars',
  };
}

function makeCard(overrides: Partial<ItemCard> & { id: number }): ItemCard {
  const publishedAt = overrides.publishedAt ?? '2026-12-14T12:00:00.000Z';
  const canonicalUrl = overrides.canonicalUrl ?? `https://example.com/item-${overrides.id}`;
  const metadata = overrides.metadata ?? {};
  const title = overrides.title ?? `Item ${overrides.id}`;
  const rawSummary = overrides.rawSummary ?? 'Summary';
  return {
    sourceId: 1,
    sourceName: 'Agent Radar',
    packCode: 'ai_agent',
    canonicalUrl,
    contentType: 'repo',
    provenance: 'github_radar',
    title,
    titleZh: null,
    titleEn: title,
    summaryZh: null,
    summaryEn: 'English summary',
    highlightsZh: [],
    highlightsEn: [],
    author: 'author',
    rawSummary,
    metadata,
    status: 'analyzed',
    publishedAt,
    fetchedAt: publishedAt,
    analysis: {
      oneLiner: 'One liner',
      titleZh: overrides.titleZh ?? null,
      titleEn: title,
      summaryZh: overrides.summaryZh ?? null,
      summaryEn: 'English summary',
      highlightsZh: [],
      highlightsEn: [],
      verdict: 'must_read',
      score: 90,
      highlights: [],
      fitScenarios: '',
      tags: [],
      securityReport: { risk_level: 'low', has_skill_md: false, findings: [] },
      modelName: 'gpt-4o-mini',
      analyzedAt: publishedAt,
    },
    note: {
      isBookmarked: false,
      isRead: false,
      noteMarkdown: null,
      updatedAt: null,
    },
    eventKey: extractEventKey(canonicalUrl, metadata, title, rawSummary),
    resonanceCount: 1,
    resonanceBoost: 0,
    relatedSignals: [],
    ...overrides,
  };
}

function makeDbRow(overrides: Record<string, unknown> & { id: number }): Record<string, unknown> {
  const now = '2026-12-14T10:00:00.000Z';
  return {
    source_id: 10,
    source_name: 'GitHub Radar',
    source_pack_code: 'ai_agent',
    canonical_url: `https://example.com/item-${overrides.id}`,
    content_type: 'repo',
    provenance: 'github_radar',
    title: `Item ${overrides.id}`,
    author: 'author',
    raw_summary: 'Summary',
    raw_content: 'Full markdown body',
    metadata_json: {},
    status: 'analyzed',
    published_at: now,
    fetched_at: now,
    analysis_id: overrides.id * 10,
    one_liner: 'One liner',
    title_zh: null,
    title_en: null,
    summary_zh: null,
    summary_en: null,
    highlights_zh_json: [],
    highlights_en_json: [],
    verdict: 'must_read',
    score: 88,
    highlights_json: [],
    fit_scenarios: '',
    tags_json: [],
    security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
    model_name: 'gpt-4o-mini',
    analyzed_at: now,
    note_id: null,
    note_is_bookmarked: false,
    note_is_read: false,
    note_markdown: null,
    note_updated_at: null,
    ...overrides,
  };
}

describe('Cross-source eventKey extraction (parity with Java EventClustering)', () => {
  it('extracts ArXiv/HF paper IDs, GitHub repo identities, and normalized canonical URLs', () => {
    // Priority 1: ArXiv / HF Papers (strips v1/v2)
    expect(extractEventKey('https://arxiv.org/abs/2501.12345v1')).toBe('arxiv:2501.12345');
    expect(extractEventKey('https://arxiv.org/pdf/2501.12345v2.pdf')).toBe('arxiv:2501.12345');
    expect(extractEventKey('https://arxiv.org/html/2501.12345')).toBe('arxiv:2501.12345');
    expect(extractEventKey('https://huggingface.co/papers/2501.12345')).toBe('arxiv:2501.12345');
    expect(
      extractEventKey('https://news.ycombinator.com/item?id=44001', {
        external_url: 'https://arxiv.org/abs/2501.12345v3',
      })
    ).toBe('arxiv:2501.12345');
    expect(
      extractEventKey('https://example.com/paper-review', { arxiv_id: '2501.12345v1' })
    ).toBe('arxiv:2501.12345');
    expect(
      extractEventKey('https://huggingface.co/papers/2501.12345', {
        arxivId: '2501.12345',
        githubRepo: 'https://github.com/org/repo',
      })
    ).toBe('arxiv:2501.12345');

    // Priority 2: GitHub repo identity
    expect(extractEventKey('https://github.com/StablyAI/Orca')).toBe('repo:stablyai/orca');
    expect(extractEventKey('https://www.github.com/stablyai/orca.git')).toBe('repo:stablyai/orca');
    expect(extractEventKey('https://github.com/stablyai/orca/releases/tag/v1.4.0')).toBe(
      'repo:stablyai/orca'
    );
    expect(
      extractEventKey('https://news.ycombinator.com/item?id=44002', {
        external_url: 'https://github.com/StablyAI/Orca/',
      })
    ).toBe('repo:stablyai/orca');
    expect(
      extractEventKey('https://lobste.rs/s/xyz123/orca', {
        story_url: 'https://github.com/stablyai/orca/tree/main',
      })
    ).toBe('repo:stablyai/orca');
    expect(
      extractEventKey('https://example.com/launch', { repo_full_name: 'StablyAI/Orca' })
    ).toBe('repo:stablyai/orca');

    // Non-repo GitHub paths fall through to normalized URL
    expect(extractEventKey('https://github.com/topics/mcp-server')).toBe(
      'url:github.com/topics/mcp-server'
    );
    expect(extractEventKey('https://github.com/trending/rust')).toBe(
      'url:github.com/trending/rust'
    );
    expect(extractEventKey('https://github.com/search?q=mcp&utm_source=hn')).toBe(
      'url:github.com/search?q=mcp'
    );
    expect(extractEventKey('https://github.com/orgs/anthropics/repositories')).toBe(
      'url:github.com/orgs/anthropics/repositories'
    );
    expect(extractEventKey('https://github.com/settings/tokens')).toBe(
      'url:github.com/settings/tokens'
    );

    // Priority 3: Normalized canonical URL
    expect(
      extractEventKey(
        'https://www.OpenAI.com/index/introducing-codex/?utm_source=hn&utm_medium=social&ref=featured&source=rss&fbclid=aaa&gclid=bbb&s=09#top'
      )
    ).toBe('url:openai.com/index/introducing-codex');
    expect(extractEventKey('http://openai.com/index/introducing-codex')).toBe(
      'url:openai.com/index/introducing-codex'
    );
    expect(extractEventKey('https://example.com/post?b=2&utm_campaign=launch&a=1')).toBe(
      'url:example.com/post?a=1&b=2'
    );

    // Discussion-only HN URLs without external_url remain distinct; with external_url cluster cleanly
    expect(extractEventKey('https://news.ycombinator.com/item?id=1001')).toBe(
      'url:news.ycombinator.com/item?id=1001'
    );
    expect(extractEventKey('https://news.ycombinator.com/item?id=1002')).toBe(
      'url:news.ycombinator.com/item?id=1002'
    );
    expect(
      extractEventKey('https://news.ycombinator.com/item?id=1003', {
        external_url: 'https://www.openai.com/index/introducing-codex/?ref=hn',
      })
    ).toBe('url:openai.com/index/introducing-codex');

    // Search token & LIKE pattern escaping
    expect(extractSearchToken('arxiv:2501.12345')).toBe('2501.12345');
    expect(extractSearchToken('repo:stablyai/orca')).toBe('stablyai/orca');
    expect(extractSearchToken('url:example.com/post?a=1')).toBe('example.com/post');
    expect(toSqlLikePattern('org/my_repo%1')).toBe('%org/my\\_repo\\%1%');
  });
});

describe('clusterItems resonance, tie-breaking, proximity, and skip protection', () => {
  it('merges 3 distinct sources with resonanceCount=3, resonanceBoost=6 (capped at 98), and 2 relatedSignals', () => {
    const githubRadar = makeCard({
      id: 101,
      sourceId: 10,
      sourceName: 'GitHub Radar: Worktree Coding Agents',
      provenance: 'github_radar',
      canonicalUrl: 'https://github.com/stablyai/orca',
      title: 'stablyai/orca',
      titleZh: 'Orca 多智能体 Worktree IDE',
      summaryZh: '面向多 Agent 并行的工作区',
      metadata: { repo_full_name: 'stablyai/orca', stars: 2400 },
      publishedAt: '2026-12-14T10:00:00.000Z',
      analysis: { ...makeCard({ id: 101 }).analysis!, verdict: 'must_read', score: 95 },
    });
    const showHn = makeCard({
      id: 102,
      sourceId: 35,
      sourceName: 'Show HN: Git Worktree & Agent Workspaces',
      provenance: 'show_hn',
      canonicalUrl: 'https://news.ycombinator.com/item?id=42999',
      title: 'Show HN: Orca – Parallel Agent Worktrees',
      titleZh: 'Show HN：Orca 并行 Agent 工作区',
      summaryZh: 'HN 热议',
      metadata: { external_url: 'https://github.com/stablyai/orca' },
      publishedAt: '2026-12-14T11:00:00.000Z',
      analysis: { ...makeCard({ id: 102 }).analysis!, verdict: 'must_read', score: 84 },
    });
    const lobsters = makeCard({
      id: 103,
      sourceId: 42,
      sourceName: 'Lobsters: Show (Indie DevTools & Projects)',
      provenance: 'community',
      canonicalUrl: 'https://github.com/StablyAI/Orca/releases/tag/v0.9.0',
      title: 'Orca v0.9.0',
      publishedAt: '2026-12-14T09:00:00.000Z',
      analysis: { ...makeCard({ id: 103 }).analysis!, verdict: 'skim', score: 76 },
    });

    const clustered = clusterItems([lobsters, showHn, githubRadar]);
    expect(clustered).toHaveLength(1);

    const primary = clustered[0];
    expect(primary.id).toBe(101);
    expect(primary.eventKey).toBe('repo:stablyai/orca');
    expect(primary.resonanceCount).toBe(3);
    expect(primary.resonanceBoost).toBe(6);
    expect(primary.analysis?.score).toBe(98); // 95 + 6 capped at 98
    expect(primary.analysis?.verdict).toBe('must_read');
    expect(primary.relatedSignals).toHaveLength(2);
    expect(primary.relatedSignals.map((s) => s.id)).toEqual([102, 103]);
    expect(primary.relatedSignals[0]).toMatchObject({
      id: 102,
      sourceId: 35,
      sourceName: 'Show HN: Git Worktree & Agent Workspaces',
      provenance: 'show_hn',
      titleZh: 'Show HN：Orca 并行 Agent 工作区',
      score: 84,
    });
  });

  it('deduplicates same-source releases without resonance boost and separates releases >14 days apart', () => {
    const relNew = makeCard({
      id: 201,
      sourceId: 11,
      sourceName: 'Releases: anthropics/claude-code',
      provenance: 'official',
      canonicalUrl: 'https://github.com/anthropics/claude-code/releases/tag/v1.2.0',
      metadata: { repo_full_name: 'anthropics/claude-code', stars: 35000 },
      publishedAt: '2026-12-13T10:00:00.000Z',
      analysis: { ...makeCard({ id: 201 }).analysis!, score: 91 },
    });
    const relPrev = makeCard({
      id: 202,
      sourceId: 11,
      sourceName: 'Releases: anthropics/claude-code',
      provenance: 'official',
      canonicalUrl: 'https://github.com/anthropics/claude-code/releases/tag/v1.1.9',
      metadata: { repo_full_name: 'anthropics/claude-code', stars: 34900 },
      publishedAt: '2026-12-10T10:00:00.000Z',
      analysis: { ...makeCard({ id: 202 }).analysis!, score: 84 },
    });
    const relOld = makeCard({
      id: 203,
      sourceId: 11,
      sourceName: 'Releases: anthropics/claude-code',
      provenance: 'official',
      canonicalUrl: 'https://github.com/anthropics/claude-code/releases/tag/v0.5.0',
      metadata: { repo_full_name: 'anthropics/claude-code', stars: 12000 },
      publishedAt: '2026-06-15T10:00:00.000Z',
      analysis: { ...makeCard({ id: 203 }).analysis!, score: 88 },
    });

    const clustered = clusterItems([relPrev, relOld, relNew], 14);
    expect(clustered).toHaveLength(2);

    const recent = clustered.find((c) => c.id === 201)!;
    expect(recent.resonanceCount).toBe(1);
    expect(recent.resonanceBoost).toBe(0);
    expect(recent.analysis?.score).toBe(91);
    expect(recent.relatedSignals.map((s) => s.id)).toEqual([202]);

    const old = clustered.find((c) => c.id === 203)!;
    expect(old.resonanceCount).toBe(1);
    expect(old.resonanceBoost).toBe(0);
    expect(old.relatedSignals).toEqual([]);
  });

  it('never boosts skip items and upgrades non-skip skim to must_read when boosted >= 80', () => {
    const skip1 = makeCard({
      id: 301,
      sourceId: 1,
      canonicalUrl: 'https://example.com/pr-fluff',
      analysis: { ...makeCard({ id: 301 }).analysis!, verdict: 'skip', score: 30 },
    });
    const skip2 = makeCard({
      id: 302,
      sourceId: 2,
      canonicalUrl: 'https://www.example.com/pr-fluff/?utm_source=x',
      analysis: { ...makeCard({ id: 302 }).analysis!, verdict: 'skip', score: 28 },
    });
    const skip3 = makeCard({
      id: 303,
      sourceId: 3,
      canonicalUrl: 'https://example.com/pr-fluff/',
      analysis: { ...makeCard({ id: 303 }).analysis!, verdict: 'skip', score: 25 },
    });

    const skipClustered = clusterItems([skip1, skip2, skip3]);
    expect(skipClustered).toHaveLength(1);
    expect(skipClustered[0].resonanceCount).toBe(3);
    expect(skipClustered[0].resonanceBoost).toBe(0);
    expect(skipClustered[0].analysis?.score).toBe(30);
    expect(skipClustered[0].analysis?.verdict).toBe('skip');

    const labBlog = makeCard({
      id: 310,
      sourceId: 10,
      provenance: 'lab_blog',
      canonicalUrl: 'https://openai.com/index/new-evals',
      titleZh: 'OpenAI 新评测框架',
      summaryZh: '评测框架中文总结',
      analysis: { ...makeCard({ id: 310 }).analysis!, verdict: 'skim', score: 78 },
    });
    const hn = makeCard({
      id: 311,
      sourceId: 20,
      provenance: 'show_hn',
      canonicalUrl: 'https://www.openai.com/index/new-evals?utm_source=hn',
      analysis: { ...makeCard({ id: 311 }).analysis!, verdict: 'skim', score: 78 },
    });

    const boosted = clusterItems([hn, labBlog]);
    expect(boosted).toHaveLength(1);
    expect(boosted[0].id).toBe(310);
    expect(boosted[0].resonanceCount).toBe(2);
    expect(boosted[0].resonanceBoost).toBe(3);
    expect(boosted[0].analysis?.score).toBe(81);
    expect(boosted[0].analysis?.verdict).toBe('must_read');
  });
});

describe('Route parity: GET /api/items, GET /api/digests/weekly, and GET /api/items/:id', () => {
  it('clusters /api/items by default, bypasses on sourceId or cluster=false, and enriches /api/digests/weekly and /api/items/:id', async () => {
    const env = createTestEnv();

    const rowRadar = makeDbRow({
      id: 501,
      source_id: 10,
      source_name: 'GitHub Radar: Agent Orchestrators',
      source_pack_code: 'ai_agent',
      canonical_url: 'https://github.com/stablyai/orca',
      provenance: 'github_radar',
      title: 'stablyai/orca',
      title_zh: 'Orca 多智能体工作区',
      summary_zh: '并行 Worktree IDE',
      metadata_json: { repo_full_name: 'stablyai/orca', stars: 1800 },
      score: 88,
      verdict: 'must_read',
      published_at: '2026-12-14T09:00:00.000Z',
    });
    const rowHn = makeDbRow({
      id: 502,
      source_id: 20,
      source_name: 'Show HN: Agent Workspaces',
      source_pack_code: 'oss_design',
      canonical_url: 'https://news.ycombinator.com/item?id=55501',
      provenance: 'show_hn',
      title: 'Show HN: Orca',
      title_zh: 'Show HN：Orca',
      summary_zh: '社区讨论',
      metadata_json: { external_url: 'https://github.com/stablyai/orca' },
      score: 83,
      verdict: 'must_read',
      published_at: '2026-12-14T10:00:00.000Z',
    });
    const rowLobsters = makeDbRow({
      id: 503,
      source_id: 30,
      source_name: 'Lobsters: Show',
      source_pack_code: 'oss_design',
      canonical_url: 'https://github.com/StablyAI/Orca/releases/tag/v1.0.0',
      provenance: 'community',
      title: 'Orca v1.0.0 on Lobsters',
      score: 75,
      verdict: 'skim',
      published_at: '2026-12-14T11:00:00.000Z',
    });
    const rowSolo = makeDbRow({
      id: 504,
      source_id: 10,
      source_name: 'GitHub Radar: Agent Orchestrators',
      source_pack_code: 'ai_agent',
      canonical_url: 'https://github.com/other/solo-tool',
      provenance: 'github_radar',
      title: 'other/solo-tool',
      metadata_json: { repo_full_name: 'other/solo-tool', stars: 900 },
      score: 91,
      verdict: 'must_read',
      published_at: '2026-12-14T08:00:00.000Z',
    });

    const allRows = [rowSolo, rowRadar, rowHn, rowLobsters];

    const sqlTag = vi.fn(async () => [rowRadar]);
    const query = vi.fn(async (sqlText: string, params: unknown[] = []) => {
      if (sqlText.includes('total_signals')) {
        return [{ total_signals: 4, analyzed_count: 4, must_read_count: 3 }];
      }
      if (sqlText.includes('GROUP BY')) {
        return [
          { pack_code: 'ai_agent', count: 2 },
          { pack_code: 'oss_design', count: 2 },
        ];
      }
      if (sqlText.includes('WHERE i.id <> $1')) {
        // Bounded sibling lookup for GET /api/items/:id
        expect(params[0]).toBe(501);
        expect(params[1]).toBe('%stablyai/orca%');
        return [rowHn, rowLobsters, rowSolo]; // rowSolo must be rejected by exact eventKey match
      }
      if (sqlText.includes('i.source_id = $1')) {
        return allRows.filter((r) => r.source_id === params[0]);
      }
      return allRows;
    });

    const mockSql = Object.assign(sqlTag, { query }) as unknown as SqlClient;
    const sqlSpy = vi.spyOn(db, 'getSql').mockReturnValue(mockSql);

    try {
      // 1. GET /api/items (default cluster=true) -> 501 boosted 88+6=94 outranks 504 (91)
      const feedRes = await app.fetch(
        new Request('https://fathom.example.workers.dev/api/items?sort=score'),
        env
      );
      expect(feedRes.status).toBe(200);
      const feed = (await feedRes.json()) as ItemCard[];
      expect(feed.map((c) => c.id)).toEqual([501, 504]);
      expect(feed[0].eventKey).toBe('repo:stablyai/orca');
      expect(feed[0].resonanceCount).toBe(3);
      expect(feed[0].resonanceBoost).toBe(6);
      expect(feed[0].analysis?.score).toBe(94);
      expect(feed[0].relatedSignals.map((s) => s.id)).toEqual([502, 503]);

      // 2. GET /api/items?cluster=false -> unclustered
      const rawRes = await app.fetch(
        new Request('https://fathom.example.workers.dev/api/items?cluster=false'),
        env
      );
      expect(rawRes.status).toBe(200);
      const rawFeed = (await rawRes.json()) as ItemCard[];
      expect(rawFeed.map((c) => c.id)).toEqual([504, 501, 502, 503]);
      expect(rawFeed.every((c) => c.resonanceCount === 1 && c.resonanceBoost === 0)).toBe(true);

      // 3. GET /api/items?sourceId=10 -> automatically bypasses cross-source clustering
      const srcRes = await app.fetch(
        new Request('https://fathom.example.workers.dev/api/items?sourceId=10'),
        env
      );
      expect(srcRes.status).toBe(200);
      const srcFeed = (await srcRes.json()) as ItemCard[];
      expect(srcFeed.map((c) => c.id)).toEqual([504, 501]);
      expect(srcFeed[1].resonanceCount).toBe(1);
      expect(srcFeed[1].resonanceBoost).toBe(0);
      expect(srcFeed[1].analysis?.score).toBe(88);

      // 4. GET /api/digests/weekly -> clusters & boosts top items identically
      const weeklyRes = await app.fetch(
        new Request('https://fathom.example.workers.dev/api/digests/weekly?days=7&limit=10'),
        env
      );
      expect(weeklyRes.status).toBe(200);
      const weekly = (await weeklyRes.json()) as WeeklyTopResponse;
      expect(weekly.items.map((c) => c.id)).toEqual([501, 504]);
      expect(weekly.items[0].resonanceCount).toBe(3);
      expect(weekly.items[0].resonanceBoost).toBe(6);
      expect(weekly.items[0].analysis?.score).toBe(94);
      expect(weekly.items[0].relatedSignals.map((s) => s.id)).toEqual([502, 503]);

      // 5. GET /api/items/501 -> bounded ±14d sibling query + exact eventKey match
      const detailRes = await app.fetch(
        new Request('https://fathom.example.workers.dev/api/items/501'),
        env
      );
      expect(detailRes.status).toBe(200);
      const detail = (await detailRes.json()) as ItemDetail;
      expect(detail.id).toBe(501);
      expect(detail.eventKey).toBe('repo:stablyai/orca');
      expect(detail.resonanceCount).toBe(3);
      expect(detail.resonanceBoost).toBe(6);
      expect(detail.analysis?.score).toBe(94);
      expect(detail.relatedSignals.map((s) => s.id)).toEqual([502, 503]);
    } finally {
      sqlSpy.mockRestore();
    }
  });

  it('enriches /api/digests/weekly with lower-scored 14-day sibling outside top-N slice and /api/items?days=1 with 3-day-old sibling without resurrecting old/skip items', async () => {
    const env = createTestEnv();
    const now = Date.now();
    const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();
    const daysAgo = (d: number) => new Date(now - d * 24 * 3_600_000).toISOString();

    // Primary high-score Claude Code release (score 88) inside weekly & 24h windows
    const claudePrimary = makeDbRow({
      id: 3,
      source_id: 5,
      source_name: 'Releases: anthropics/claude-code',
      source_pack_code: 'ai_agent',
      canonical_url: 'https://github.com/anthropics/claude-code/releases/tag/v1.0.42',
      provenance: 'official',
      title: 'anthropics/claude-code v1.0.42',
      title_zh: 'Claude Code v1.0.42 发布',
      summary_zh: '沙箱与子 Agent 预算',
      metadata_json: { repo_full_name: 'anthropics/claude-code', stars: 42000 },
      score: 88,
      verdict: 'must_read',
      published_at: hoursAgo(4),
      fetched_at: hoursAgo(4),
    });

    // Competing solo item (score 90) inside weekly & 24h windows -> #3 boosted 88+3=91 outranks it!
    const soloHigh = makeDbRow({
      id: 736,
      source_id: 10,
      source_name: 'GitHub Agent Radar',
      source_pack_code: 'ai_agent',
      canonical_url: 'https://github.com/bytedance/deer-flow',
      provenance: 'github_radar',
      title: 'bytedance/deer-flow',
      metadata_json: { repo_full_name: 'bytedance/deer-flow', stars: 30000 },
      score: 90,
      verdict: 'must_read',
      published_at: hoursAgo(6),
      fetched_at: hoursAgo(6),
    });

    // Lower-scored sibling #324 (score 62, 3 days old) from a second source ->
    // NOT returned in weekly top-N slice AND NOT returned in days=1 query, ONLY in 14-day sibling batch query!
    const claudeSibling = {
      id: 324,
      source_id: 32,
      source_name: 'Anthropic Official Repos & Cookbooks',
      provenance: 'official',
      title: 'anthropics/claude-code',
      canonical_url: 'https://github.com/anthropics/claude-code',
      published_at: daysAgo(3),
      fetched_at: daysAgo(3),
      metadata_json: { repo_full_name: 'anthropics/claude-code' },
      analysis_id: 3240,
      title_zh: null,
      title_en: null,
      score: 62,
      verdict: 'skim',
    };

    // Fresh 24h skip item + 2-day-old sibling from second source -> skip MUST NEVER be boosted
    const freshSkip = makeDbRow({
      id: 801,
      source_id: 50,
      source_name: 'Community Feed A',
      canonical_url: 'https://example.com/pr-launch',
      provenance: 'community',
      title: 'PR Launch',
      score: 25,
      verdict: 'skip',
      published_at: hoursAgo(2),
      fetched_at: hoursAgo(2),
    });
    const skipSibling = {
      id: 802,
      source_id: 51,
      source_name: 'Community Feed B',
      provenance: 'community',
      title: 'PR Launch Discussion',
      canonical_url: 'https://www.example.com/pr-launch?utm_source=hn',
      published_at: daysAgo(2),
      fetched_at: daysAgo(2),
      metadata_json: {},
      analysis_id: 8020,
      title_zh: null,
      title_en: null,
      score: 70,
      verdict: 'skim',
    };

    const capturedSiblingSqls: Array<{ sqlText: string; params: unknown[] }> = [];

    const query = vi.fn(async (sqlText: string, params: unknown[] = []) => {
      if (sqlText.includes('total_signals')) {
        return [{ total_signals: 120, analyzed_count: 110, must_read_count: 15 }];
      }
      if (sqlText.includes('GROUP BY')) {
        return [{ pack_code: 'ai_agent', count: 100 }];
      }
      if (sqlText.includes('ILIKE ANY($2::text[])')) {
        capturedSiblingSqls.push({ sqlText, params });
        // Lean 14-day sibling lookback returns lower-scored & older siblings
        return [claudeSibling, skipSibling];
      }
      if (sqlText.includes('i.source_id = $1')) {
        return [claudePrimary];
      }
      if (sqlText.includes("LOWER(a.verdict) <> 'skip'")) {
        // Primary query excludes skip and drops score-62 / 3-day-old sibling
        return [soloHigh, claudePrimary];
      }
      // Primary query without excludeSkip
      return [soloHigh, claudePrimary, freshSkip];
    });

    const mockSql = Object.assign(vi.fn(), { query }) as unknown as SqlClient;
    const sqlSpy = vi.spyOn(db, 'getSql').mockReturnValue(mockSql);

    try {
      // 1. GET /api/digests/weekly picks up score-62 sibling #324 -> #3 boosts 88+3=91 & outranks #736 (90)
      const weeklyRes = await app.fetch(
        new Request('https://fathom.example.workers.dev/api/digests/weekly?days=7&limit=10'),
        env
      );
      expect(weeklyRes.status).toBe(200);
      const weekly = (await weeklyRes.json()) as WeeklyTopResponse;
      expect(weekly.items.map((c) => c.id)).toEqual([3, 736]);
      expect(weekly.items[0].resonanceCount).toBe(2);
      expect(weekly.items[0].resonanceBoost).toBe(3);
      expect(weekly.items[0].analysis?.score).toBe(91);
      expect(weekly.items[0].relatedSignals.map((s) => s.id)).toEqual([324]);
      // Sibling SQL is lean: strips skill_md_content, never selects raw_content, bounded LIMIT 600
      expect(capturedSiblingSqls).toHaveLength(1);
      expect(capturedSiblingSqls[0].sqlText).toContain("- 'skill_md_content'");
      expect(capturedSiblingSqls[0].sqlText).not.toContain('raw_content');
      expect(capturedSiblingSqls[0].sqlText).toContain('LIMIT 600');
      expect(capturedSiblingSqls[0].params[1]).toContain('%anthropics/claude-code%');

      // 2. GET /api/items?days=1&excludeSkip=true -> ONLY 24h items returned (#324 NOT resurrected), #3 enriched
      capturedSiblingSqls.length = 0;
      const day1Res = await app.fetch(
        new Request('https://fathom.example.workers.dev/api/items?days=1&excludeSkip=true&limit=20'),
        env
      );
      expect(day1Res.status).toBe(200);
      const day1 = (await day1Res.json()) as ItemCard[];
      expect(day1.map((c) => c.id)).toEqual([3, 736]);
      expect(day1[0].resonanceCount).toBe(2);
      expect(day1[0].resonanceBoost).toBe(3);
      expect(day1[0].analysis?.score).toBe(91);
      expect(day1[0].relatedSignals.map((s) => s.id)).toEqual([324]);
      expect(capturedSiblingSqls).toHaveLength(1);

      // 3. GET /api/items?days=1 (with skip included) -> skip item #801 is NEVER resonance-boosted
      const day1WithSkipRes = await app.fetch(
        new Request('https://fathom.example.workers.dev/api/items?days=1&limit=20'),
        env
      );
      expect(day1WithSkipRes.status).toBe(200);
      const day1WithSkip = (await day1WithSkipRes.json()) as ItemCard[];
      expect(day1WithSkip.map((c) => c.id)).toEqual([3, 736, 801]);
      const skipCard = day1WithSkip[2];
      expect(skipCard.resonanceCount).toBe(2);
      expect(skipCard.resonanceBoost).toBe(0);
      expect(skipCard.analysis?.score).toBe(25);
      expect(skipCard.analysis?.verdict).toBe('skip');

      // 4. GET /api/items?sourceId=5 -> bypasses clustering & runs ZERO sibling lookback queries
      capturedSiblingSqls.length = 0;
      const srcRes = await app.fetch(
        new Request('https://fathom.example.workers.dev/api/items?sourceId=5&days=1'),
        env
      );
      expect(srcRes.status).toBe(200);
      const srcItems = (await srcRes.json()) as ItemCard[];
      expect(srcItems.map((c) => c.id)).toEqual([3]);
      expect(srcItems[0].resonanceCount).toBe(1);
      expect(srcItems[0].resonanceBoost).toBe(0);
      expect(srcItems[0].analysis?.score).toBe(88);
      expect(srcItems[0].relatedSignals).toEqual([]);
      expect(capturedSiblingSqls).toHaveLength(0);
    } finally {
      sqlSpy.mockRestore();
    }
  });
});
