import { afterEach, describe, expect, it } from 'vitest';
import {
  buildItemOrderByClause,
  getItemDetailById,
  normalizeFeedLimit,
  normalizeFeedOffset,
  normalizeItemSort,
  parsePositiveInt,
  queryItemCards,
  TRACTION_RANK_SQL,
} from '../src/routes/items';
import { closeAllTestD1, createTestD1, insertRow } from './helpers/d1Harness';

interface SeedRow {
  id: number;
  source_id?: number;
  source_name?: string;
  source_pack_code?: string;
  canonical_url?: string;
  content_type?: string;
  provenance?: string;
  title: string;
  author?: string;
  raw_summary?: string;
  raw_content?: string;
  metadata_json?: Record<string, unknown>;
  status?: string;
  published_at?: string | null;
  fetched_at?: string;
  analysis_id?: number | null;
  one_liner?: string | null;
  title_zh?: string | null;
  title_en?: string | null;
  summary_zh?: string | null;
  summary_en?: string | null;
  highlights_zh_json?: string | string[] | null;
  highlights_en_json?: string | string[] | null;
  verdict?: string | null;
  score?: number | null;
  highlights_json?: string[];
  fit_scenarios?: string | null;
  tags_json?: string[];
  security_report_json?: Record<string, unknown> | null;
  model_name?: string | null;
  analyzed_at?: string | null;
}

function makeRow(overrides: Partial<SeedRow> & { id: number; title: string }): Required<SeedRow> {
  const analysisId = overrides.analysis_id !== undefined
    ? overrides.analysis_id
    : overrides.score === null
      ? null
      : overrides.id * 10;
  const score = overrides.score === undefined ? 50 : overrides.score;
  return {
    source_id: 1,
    source_name: 'AI Engineering Blog',
    source_pack_code: 'ai_engineering',
    canonical_url: `https://example.com/item-${overrides.id}`,
    content_type: 'article',
    provenance: 'engineering_blog',
    author: 'Author',
    raw_summary: 'Summary',
    raw_content: 'Raw content',
    metadata_json: {},
    status: 'analyzed',
    published_at: '2026-04-15T10:00:00.000Z',
    fetched_at: '2026-04-15T10:05:00.000Z',
    analysis_id: analysisId,
    one_liner: analysisId === null ? null : `One liner for ${overrides.title}`,
    title_zh: null,
    title_en: null,
    summary_zh: null,
    summary_en: null,
    highlights_zh_json: null,
    highlights_en_json: null,
    verdict: analysisId === null ? null : (score ?? 50) >= 80 ? 'must_read' : 'skip',
    score: analysisId === null ? null : score,
    highlights_json: [],
    fit_scenarios: '',
    tags_json: [],
    security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
    model_name: 'deepseek-chat',
    analyzed_at: analysisId === null ? null : '2026-04-15T10:06:00.000Z',
    ...overrides,
  } as Required<SeedRow>;
}

async function seedRows(db: D1Database, rows: SeedRow[]): Promise<void> {
  const seededSources = new Set<number>();
  for (const raw of rows) {
    const row = raw as Required<SeedRow>;
    const sourceId = row.source_id ?? 1;
    if (!seededSources.has(sourceId)) {
      seededSources.add(sourceId);
      await insertRow(db, 'sources', {
        id: sourceId,
        pack_code: row.source_pack_code ?? 'ai_engineering',
        source_type: 'rss',
        name: row.source_name ?? 'Test Source',
        endpoint: `https://source-${sourceId}.example/feed`,
        config_json: {},
        fetch_interval_min: 60,
        enabled: 1,
        created_at: '2026-04-01T00:00:00.000Z',
        updated_at: '2026-04-01T00:00:00.000Z',
      });
    }
    await insertRow(db, 'items', {
      id: row.id,
      source_id: sourceId,
      canonical_url: row.canonical_url ?? `https://example.com/item-${row.id}`,
      content_type: row.content_type ?? 'article',
      provenance: row.provenance ?? 'engineering_blog',
      title: row.title,
      author: row.author ?? 'Author',
      raw_summary: row.raw_summary ?? 'Summary',
      raw_content: row.raw_content ?? '',
      metadata_json: row.metadata_json ?? {},
      status: row.status ?? 'analyzed',
      published_at: row.published_at ?? null,
      fetched_at: row.fetched_at ?? '2026-04-15T10:05:00.000Z',
    });
    if (row.analysis_id !== null) {
      await insertRow(db, 'item_analyses', {
        id: row.analysis_id,
        item_id: row.id,
        one_liner: row.one_liner ?? `One liner for ${row.title}`,
        title_zh: row.title_zh ?? null,
        title_en: row.title_en ?? null,
        summary_zh: row.summary_zh ?? null,
        summary_en: row.summary_en ?? null,
        highlights_zh_json: row.highlights_zh_json ?? null,
        highlights_en_json: row.highlights_en_json ?? null,
        verdict: row.verdict ?? 'skim',
        score: row.score ?? 50,
        highlights_json: row.highlights_json ?? [],
        fit_scenarios: row.fit_scenarios ?? '',
        tags_json: row.tags_json ?? [],
        security_report_json: row.security_report_json ?? {},
        model_name: row.model_name ?? 'deepseek-chat',
        analyzed_at: row.analyzed_at ?? '2026-04-15T10:06:00.000Z',
      });
    }
  }
}

afterEach(() => {
  closeAllTestD1();
});

describe('worker feed sorting (score default vs latest)', () => {
  it('normalizes sort modes and builds exact ORDER BY clauses', () => {
    expect(normalizeItemSort(undefined)).toBe('score');
    expect(normalizeItemSort(null)).toBe('score');
    expect(normalizeItemSort('')).toBe('score');
    expect(normalizeItemSort('score')).toBe('score');
    expect(normalizeItemSort('SCORE')).toBe('score');
    expect(normalizeItemSort('unknown')).toBe('score');
    expect(normalizeItemSort('latest')).toBe('latest');
    expect(normalizeItemSort('  LATEST  ')).toBe('latest');

    expect(buildItemOrderByClause(undefined)).toBe(
      `ORDER BY COALESCE(a.score, 0) DESC, ${TRACTION_RANK_SQL} DESC, COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, i.id DESC`
    );
    expect(buildItemOrderByClause('score')).toBe(
      `ORDER BY COALESCE(a.score, 0) DESC, ${TRACTION_RANK_SQL} DESC, COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, i.id DESC`
    );
    expect(buildItemOrderByClause('latest')).toBe(
      'ORDER BY COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, COALESCE(a.score, 0) DESC, i.id DESC'
    );
  });

  it('orders default and sort=score queries by highest AI score first (90 and 80 before 20 and unanalyzed)', async () => {
    const { db } = createTestD1({ seedSources: false });
    await seedRows(db, [
      makeRow({
        id: 1,
        title: 'Low-score newer signal',
        score: 20,
        published_at: '2026-04-16T12:00:00.000Z',
      }),
      makeRow({
        id: 2,
        title: 'High-score 80 older signal',
        score: 80,
        published_at: '2026-04-14T08:00:00.000Z',
      }),
      makeRow({
        id: 3,
        title: 'Unanalyzed newest signal',
        analysis_id: null,
        score: null,
        published_at: null,
        fetched_at: '2026-04-16T15:00:00.000Z',
      }),
      makeRow({
        id: 4,
        title: 'Top-score 90 signal',
        score: 90,
        published_at: '2026-04-13T08:00:00.000Z',
      }),
      makeRow({
        id: 5,
        title: 'High-score 80 newer tie-breaker',
        score: 80,
        published_at: '2026-04-15T09:00:00.000Z',
      }),
    ]);

    const defaultCards = await queryItemCards(db, {}, null);
    expect(defaultCards.map((c) => c.id)).toEqual([4, 5, 2, 1, 3]);
    expect(defaultCards.map((c) => c.analysis?.score ?? 0)).toEqual([90, 80, 80, 20, 0]);

    const explicitScoreCards = await queryItemCards(db, { sort: 'score' }, null);
    expect(explicitScoreCards.map((c) => c.id)).toEqual([4, 5, 2, 1, 3]);
  });

  it('breaks tied scores cleanly by resonanceCount DESC then tractionRank DESC (stars & points*20) before publishedAt', async () => {
    const { db } = createTestD1({ seedSources: false });
    await seedRows(db, [
      makeRow({
        id: 701,
        title: 'gmc (27 stars, newest)',
        canonical_url: 'https://github.com/indie/gmc',
        score: 84,
        metadata_json: { stars: 27 },
        published_at: '2026-12-16T12:00:00.000Z',
      }),
      makeRow({
        id: 702,
        title: 'open-design (112k stars, older)',
        canonical_url: 'https://github.com/open-design/open-design',
        score: 84,
        metadata_json: { stars: 112_000 },
        published_at: '2026-12-16T04:00:00.000Z',
      }),
      makeRow({
        id: 703,
        title: 'Multica (60k stars, older)',
        canonical_url: 'https://github.com/multica/multica',
        score: 84,
        metadata_json: { stars: 60_000 },
        published_at: '2026-12-16T08:00:00.000Z',
      }),
      makeRow({
        id: 704,
        title: 'HN Hot Thread (400 pts -> tractionRank 8000)',
        canonical_url: 'https://example.dev/hn-hot',
        score: 84,
        metadata_json: { hn_points: 400 },
        published_at: '2026-12-16T06:00:00.000Z',
      }),
    ]);

    const clustered = await queryItemCards(db, { sort: 'score' }, null);
    expect(clustered.map((c) => c.id)).toEqual([702, 703, 704, 701]);

    const unclustered = await queryItemCards(db, { sort: 'score', cluster: false }, null);
    expect(unclustered.map((c) => c.id)).toEqual([702, 703, 704, 701]);
  });

  it('orders sort=latest chronologically with score and id tie-breakers', async () => {
    const { db } = createTestD1({ seedSources: false });
    await seedRows(db, [
      makeRow({
        id: 1,
        title: 'Low-score latest signal',
        score: 20,
        published_at: '2026-04-16T12:00:00.000Z',
      }),
      makeRow({
        id: 2,
        title: 'High-score older signal',
        score: 90,
        published_at: '2026-04-14T08:00:00.000Z',
      }),
      makeRow({
        id: 3,
        title: 'Same timestamp lower score',
        score: 60,
        published_at: '2026-04-15T10:00:00.000Z',
      }),
      makeRow({
        id: 4,
        title: 'Same timestamp higher score',
        score: 85,
        published_at: '2026-04-15T10:00:00.000Z',
      }),
      makeRow({
        id: 5,
        title: 'Unanalyzed fetched most recently',
        analysis_id: null,
        score: null,
        published_at: null,
        fetched_at: '2026-04-16T15:00:00.000Z',
      }),
    ]);

    const latestCards = await queryItemCards(db, { sort: 'latest' }, null);
    expect(latestCards.map((c) => c.id)).toEqual([5, 1, 4, 3, 2]);
  });
});

describe('worker feed filtering (days time-window & excludeSkip)', () => {
  it('parses valid positive days and ignores invalid or non-positive values', () => {
    expect(parsePositiveInt('1')).toBe(1);
    expect(parsePositiveInt(' 7 ')).toBe(7);
    expect(parsePositiveInt('30')).toBe(30);
    expect(parsePositiveInt('0')).toBeNull();
    expect(parsePositiveInt('-5')).toBeNull();
    expect(parsePositiveInt('abc')).toBeNull();
    expect(parsePositiveInt('3.5')).toBeNull();
    expect(parsePositiveInt('')).toBeNull();
    expect(parsePositiveInt(undefined)).toBeNull();
  });

  it('filters by days window and excludeSkip while preserving unanalyzed items and backward compatibility', async () => {
    const { db } = createTestD1({ seedSources: false });
    const now = Date.now();
    const isoAgo = (hours: number) => new Date(now - hours * 3_600_000).toISOString();

    await seedRows(db, [
      makeRow({
        id: 10,
        title: 'Recent must-read',
        verdict: 'must_read',
        score: 92,
        published_at: isoAgo(12),
        fetched_at: isoAgo(11),
      }),
      makeRow({
        id: 11,
        title: 'Recent skip PR noise',
        verdict: 'skip',
        score: 25,
        published_at: isoAgo(24),
        fetched_at: isoAgo(24),
      }),
      makeRow({
        id: 12,
        title: 'Recent unanalyzed fallback to fetched_at',
        analysis_id: null,
        verdict: null,
        score: null,
        published_at: null,
        fetched_at: isoAgo(36),
      }),
      makeRow({
        id: 13,
        title: 'Old must-read outside 3d window',
        verdict: 'must_read',
        score: 96,
        published_at: isoAgo(10 * 24),
        fetched_at: isoAgo(10 * 24),
      }),
    ]);

    const allCards = await queryItemCards(db, {}, null);
    expect(allCards.map((c) => c.id)).toEqual([13, 10, 11, 12]);

    const recentCards = await queryItemCards(db, { days: 3 }, null);
    expect(recentCards.map((c) => c.id)).toEqual([10, 11, 12]);

    const invalidDaysCards = await queryItemCards(db, { days: 0 }, null);
    expect(invalidDaysCards).toHaveLength(4);

    const negativeDaysCards = await queryItemCards(db, { days: -7 }, null);
    expect(negativeDaysCards).toHaveLength(4);

    const noSkipCards = await queryItemCards(db, { excludeSkip: true }, null);
    expect(noSkipCards.map((c) => c.id)).toEqual([13, 10, 12]);

    const combinedCards = await queryItemCards(
      db,
      { pack: 'ai_engineering', days: 3, excludeSkip: true, sort: 'latest' },
      null
    );
    expect(combinedCards.map((c) => c.id)).toEqual([10, 12]);
  });

  it('supports exact case-insensitive tag filtering and offset/limit pagination with clamping', async () => {
    expect(normalizeFeedLimit(undefined)).toBe(40);
    expect(normalizeFeedLimit('')).toBe(40);
    expect(normalizeFeedLimit('abc')).toBe(40);
    expect(normalizeFeedLimit(0)).toBe(1);
    expect(normalizeFeedLimit(-5)).toBe(1);
    expect(normalizeFeedLimit(100)).toBe(100);
    expect(normalizeFeedLimit(250)).toBe(100);

    expect(normalizeFeedOffset(undefined)).toBe(0);
    expect(normalizeFeedOffset('')).toBe(0);
    expect(normalizeFeedOffset(-10)).toBe(0);
    expect(normalizeFeedOffset('25')).toBe(25);

    const { db } = createTestD1({ seedSources: false });
    await seedRows(db, [
      makeRow({ id: 301, title: 'MCP Harness 1', score: 95, tags_json: ['MCP', 'harness'] }),
      makeRow({ id: 302, title: 'MCP Server 2', score: 88, tags_json: ['mcp', 'agent'] }),
      makeRow({ id: 303, title: 'MCP Tool 3', score: 72, tags_json: ['mcp'] }),
      makeRow({ id: 304, title: 'Substring Tag Item', score: 99, tags_json: ['mcp-server', 'evals'] }),
    ]);

    const page1 = await queryItemCards(db, { tag: 'Mcp', limit: 2, offset: 0 }, null);
    expect(page1.map((c) => c.id)).toEqual([301, 302]);

    const page2 = await queryItemCards(db, { tag: 'mcp', limit: 2, offset: 2 }, null);
    expect(page2.map((c) => c.id)).toEqual([303]);

    const outOfRange = await queryItemCards(db, { tag: 'mcp', limit: 2, offset: 10 }, null);
    expect(outOfRange).toEqual([]);

    const clamped = await queryItemCards(db, { limit: 500, offset: -5 }, null);
    expect(clamped).toHaveLength(4);

    const unclusteredClamped = await queryItemCards(
      db,
      { limit: 500, offset: -5, cluster: false },
      null
    );
    expect(unclusteredClamped).toHaveLength(4);
  });

  it('maps bilingual fields onto ItemCard & ItemDetail DTOs and searches lean metadata + bilingual columns + notes without scanning raw_content', async () => {
    const { db } = createTestD1({ seedSources: false });
    const bilingualRow = makeRow({
      id: 501,
      title: 'deer-flow: Multi-Agent Deep Research Framework',
      author: 'bytedance-research',
      canonical_url: 'https://github.com/bytedance/deer-flow',
      raw_summary: 'Open research agent harness.',
      tags_json: ['multi-agent', 'sandbox', 'mcp'],
      score: 94,
      verdict: 'must_read',
      one_liner: '字节开源 deer-flow，用多智能体和隔离沙箱自动化完成深度技术调研。',
      title_zh: '字节开源 deer-flow 多智能体深度研究框架',
      title_en: 'ByteDance Open-Sources deer-flow Multi-Agent Research Framework',
      summary_zh: '字节开源 deer-flow，用多智能体和隔离沙箱自动化完成深度技术调研。',
      summary_en: 'ByteDance open-sources deer-flow for sandboxed multi-agent deep research.',
      highlights_zh_json: JSON.stringify(['支持 MCP 工具接入', '内置沙箱代码执行']),
      highlights_en_json: JSON.stringify(['Native MCP tool integration', 'Sandboxed code execution']),
    });
    const legacyRow = makeRow({
      id: 502,
      title: 'Legacy English Row',
      author: 'legacy-dev',
      canonical_url: 'https://example.com/legacy-tool',
      raw_summary: 'Legacy summary text',
      raw_content: 'Buried stray keyword quantum_banana_blob inside huge README body.',
      score: 68,
      verdict: 'skim',
      one_liner: 'Legacy summary text',
      title_zh: null,
      title_en: null,
      summary_zh: null,
      summary_en: null,
      highlights_zh_json: null,
      highlights_en_json: null,
    });
    await seedRows(db, [bilingualRow, legacyRow]);
    await insertRow(db, 'users', {
      id: 7,
      username: 'reader',
      display_name: 'Reader',
      role: 'USER',
    });

    const cards = await queryItemCards(db, { q: '多智能体' }, 7);
    expect(cards.map((c) => c.id)).toEqual([501]);

    const enTitleHit = await queryItemCards(db, { q: 'Multi-Agent Research Framework', limit: 5 }, null);
    expect(enTitleHit.map((c) => c.id)).toEqual([501]);
    const enSummaryHit = await queryItemCards(db, { q: 'sandboxed multi-agent', limit: 5 }, null);
    expect(enSummaryHit.map((c) => c.id)).toEqual([501]);
    const authorHit = await queryItemCards(db, { q: 'bytedance-research', limit: 5 }, null);
    expect(authorHit.map((c) => c.id)).toEqual([501]);
    const tagHit = await queryItemCards(db, { q: 'sandbox', limit: 5 }, null);
    expect(tagHit.map((c) => c.id)).toEqual([501]);
    const urlHit = await queryItemCards(db, { q: 'bytedance/deer-flow', limit: 5 }, null);
    expect(urlHit.map((c) => c.id)).toEqual([501]);
    const rawContentOnlyMiss = await queryItemCards(db, { q: 'quantum_banana_blob', limit: 5 }, null);
    expect(rawContentOnlyMiss).toEqual([]);

    const mapped = cards.find((c) => c.id === 501)!;
    expect(mapped.titleZh).toBe('字节开源 deer-flow 多智能体深度研究框架');
    expect(mapped.titleEn).toBe('ByteDance Open-Sources deer-flow Multi-Agent Research Framework');
    expect(mapped.summaryZh).toContain('多智能体');
    expect(mapped.summaryEn).toContain('sandboxed multi-agent deep research');
    expect(mapped.highlightsZh).toEqual(['支持 MCP 工具接入', '内置沙箱代码执行']);
    expect(mapped.highlightsEn).toEqual(['Native MCP tool integration', 'Sandboxed code execution']);
    expect(mapped.analysis?.titleZh).toBe(mapped.titleZh);
    expect(mapped.analysis?.highlightsEn).toEqual(mapped.highlightsEn);

    const allCards = await queryItemCards(db, {}, null);
    const legacy = allCards.find((c) => c.id === 502)!;
    expect(legacy.titleZh).toBeNull();
    expect(legacy.titleEn).toBeNull();
    expect(legacy.summaryZh).toBeNull();
    expect(legacy.summaryEn).toBeNull();
    expect(legacy.highlightsZh).toEqual([]);
    expect(legacy.highlightsEn).toEqual([]);

    const detail = await getItemDetailById(db, 501, null);
    expect(detail).not.toBeNull();
    expect(detail!.titleZh).toBe('字节开源 deer-flow 多智能体深度研究框架');
    expect(detail!.analysis?.summaryEn).toContain('sandboxed multi-agent deep research');
    expect(detail!.analysis?.highlightsZh).toEqual(['支持 MCP 工具接入', '内置沙箱代码执行']);
  });
});
