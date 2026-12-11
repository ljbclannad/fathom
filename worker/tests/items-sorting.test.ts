import { describe, expect, it, vi } from 'vitest';
import type { SqlClient } from '../src/db';
import {
  buildItemOrderByClause,
  normalizeFeedLimit,
  normalizeFeedOffset,
  normalizeItemSort,
  parsePositiveInt,
  queryItemCards,
} from '../src/routes/items';

interface MockRow extends Record<string, unknown> {
  id: number;
  source_id: number;
  source_name: string;
  source_pack_code: string;
  canonical_url: string;
  content_type: string;
  provenance: string;
  title: string;
  author: string;
  raw_summary: string;
  metadata_json: Record<string, unknown>;
  status: string;
  published_at: string | null;
  fetched_at: string;
  analysis_id: number | null;
  one_liner: string | null;
  verdict: string | null;
  score: number | null;
  highlights_json: string[];
  fit_scenarios: string | null;
  tags_json: string[];
  security_report_json: Record<string, unknown> | null;
  model_name: string | null;
  analyzed_at: string | null;
  note_id: number | null;
  note_is_bookmarked: boolean;
  note_is_read: boolean;
  note_markdown: string | null;
  note_updated_at: string | null;
}

function makeRow(overrides: Partial<MockRow> & { id: number; title: string }): MockRow {
  return {
    source_id: 1,
    source_name: 'AI Engineering Blog',
    source_pack_code: 'ai_engineering',
    canonical_url: `https://example.com/item-${overrides.id}`,
    content_type: 'article',
    provenance: 'engineering_blog',
    author: 'Author',
    raw_summary: 'Summary',
    metadata_json: {},
    status: 'analyzed',
    published_at: '2026-04-15T10:00:00.000Z',
    fetched_at: '2026-04-15T10:05:00.000Z',
    analysis_id: overrides.score === null ? null : overrides.id * 10,
    one_liner: overrides.score === null ? null : `One liner for ${overrides.title}`,
    verdict: overrides.score === null ? null : (overrides.score ?? 50) >= 80 ? 'must_read' : 'skip',
    score: 50,
    highlights_json: [],
    fit_scenarios: '',
    tags_json: [],
    security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
    model_name: 'deepseek-chat',
    analyzed_at: '2026-04-15T10:06:00.000Z',
    note_id: null,
    note_is_bookmarked: false,
    note_is_read: false,
    note_markdown: null,
    note_updated_at: null,
    ...overrides,
  };
}

function createSortingMockSql(dataset: MockRow[]): {
  sql: SqlClient;
  capturedQueries: string[];
  capturedParams: unknown[][];
} {
  const capturedQueries: string[] = [];
  const capturedParams: unknown[][] = [];

  const query = vi.fn(async (queryText: string, params: unknown[] = []) => {
    capturedQueries.push(queryText);
    capturedParams.push(params);
    let rows = [...dataset];

    const effectiveTs = (row: MockRow) =>
      new Date(row.published_at ?? row.fetched_at).getTime();
    const effectiveScore = (row: MockRow) =>
      row.analysis_id === null || row.score === null ? 0 : row.score;

    if (queryText.includes("LOWER(a.verdict) <> 'skip'")) {
      rows = rows.filter(
        (row) => row.analysis_id === null || row.verdict === null || row.verdict.toLowerCase() !== 'skip'
      );
    }

    const tagMatch = queryText.match(
      /EXISTS \(SELECT 1 FROM jsonb_array_elements_text\(COALESCE\(a\.tags_json, '\[\]'::jsonb\)\) AS t WHERE LOWER\(t\) = LOWER\(\$(\d+)\)\)/
    );
    if (tagMatch) {
      const paramIdx = Number(tagMatch[1]) - 1;
      const targetTag = String(params[paramIdx]).toLowerCase();
      rows = rows.filter(
        (row) =>
          row.analysis_id !== null &&
          Array.isArray(row.tags_json) &&
          row.tags_json.some((t) => String(t).toLowerCase() === targetTag)
      );
    }

    const daysMatch = queryText.match(
      /COALESCE\(i\.published_at, i\.fetched_at\) >= NOW\(\) - \(\$(\d+)::int \* INTERVAL '1 day'\)/
    );
    if (daysMatch) {
      const paramIdx = Number(daysMatch[1]) - 1;
      const days = Number(params[paramIdx]);
      const cutoff = Date.now() - days * 86_400_000;
      rows = rows.filter((row) => effectiveTs(row) >= cutoff);
    }

    if (
      queryText.includes(
        'ORDER BY COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, COALESCE(a.score, 0) DESC, i.id DESC'
      )
    ) {
      rows.sort(
        (a, b) =>
          effectiveTs(b) - effectiveTs(a) ||
          effectiveScore(b) - effectiveScore(a) ||
          b.id - a.id
      );
    } else if (
      queryText.includes(
        'ORDER BY COALESCE(a.score, 0) DESC, COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, i.id DESC'
      )
    ) {
      rows.sort(
        (a, b) =>
          effectiveScore(b) - effectiveScore(a) ||
          effectiveTs(b) - effectiveTs(a) ||
          b.id - a.id
      );
    } else {
      throw new Error(`Unexpected ORDER BY clause in query:\n${queryText}`);
    }

    const limitOffsetMatch = queryText.match(/LIMIT \$(\d+)\s+OFFSET \$(\d+)/);
    if (limitOffsetMatch) {
      const limitVal = Number(params[Number(limitOffsetMatch[1]) - 1]);
      const offsetVal = Number(params[Number(limitOffsetMatch[2]) - 1]);
      rows = rows.slice(offsetVal, offsetVal + limitVal);
    }

    return rows;
  });

  const sql = Object.assign(vi.fn(), { query }) as unknown as SqlClient;
  return { sql, capturedQueries, capturedParams };
}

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
      'ORDER BY COALESCE(a.score, 0) DESC, COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, i.id DESC'
    );
    expect(buildItemOrderByClause('score')).toBe(
      'ORDER BY COALESCE(a.score, 0) DESC, COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, i.id DESC'
    );
    expect(buildItemOrderByClause('latest')).toBe(
      'ORDER BY COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, COALESCE(a.score, 0) DESC, i.id DESC'
    );
  });

  it('orders default and sort=score queries by highest AI score first (90 and 80 before 20 and unanalyzed)', async () => {
    const dataset: MockRow[] = [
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
    ];

    const { sql, capturedQueries } = createSortingMockSql(dataset);

    const defaultCards = await queryItemCards(sql, {}, null);
    expect(defaultCards.map((c) => c.id)).toEqual([4, 5, 2, 1, 3]);
    expect(defaultCards.map((c) => c.analysis?.score ?? 0)).toEqual([90, 80, 80, 20, 0]);
    expect(capturedQueries[0]).toContain(
      'ORDER BY COALESCE(a.score, 0) DESC, COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, i.id DESC'
    );

    const explicitScoreCards = await queryItemCards(sql, { sort: 'score' }, null);
    expect(explicitScoreCards.map((c) => c.id)).toEqual([4, 5, 2, 1, 3]);
  });

  it('orders sort=latest chronologically with score and id tie-breakers', async () => {
    const dataset: MockRow[] = [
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
    ];

    const { sql, capturedQueries } = createSortingMockSql(dataset);

    const latestCards = await queryItemCards(sql, { sort: 'latest' }, null);
    expect(latestCards.map((c) => c.id)).toEqual([5, 1, 4, 3, 2]);
    expect(capturedQueries[0]).toContain(
      'ORDER BY COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, COALESCE(a.score, 0) DESC, i.id DESC'
    );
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
    const now = Date.now();
    const isoAgo = (hours: number) => new Date(now - hours * 3_600_000).toISOString();

    const dataset: MockRow[] = [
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
    ];

    const { sql, capturedQueries, capturedParams } = createSortingMockSql(dataset);

    // 1. Default omits days and excludeSkip (full backward compatibility)
    const allCards = await queryItemCards(sql, {}, null);
    expect(allCards.map((c) => c.id)).toEqual([13, 10, 11, 12]);
    expect(capturedQueries[0]).not.toContain('INTERVAL');
    expect(capturedQueries[0]).not.toContain("<> 'skip'");

    // 2. days=3 filters using COALESCE(published_at, fetched_at) >= NOW() - ($1::int * INTERVAL '1 day')
    const recentCards = await queryItemCards(sql, { days: 3 }, null);
    expect(recentCards.map((c) => c.id)).toEqual([10, 11, 12]);
    expect(capturedQueries[1]).toContain(
      "COALESCE(i.published_at, i.fetched_at) >= NOW() - ($1::int * INTERVAL '1 day')"
    );
    expect(capturedParams[1]).toEqual([3, 40, 0]);

    // 3. Invalid/non-positive days values are ignored gracefully
    const invalidDaysCards = await queryItemCards(sql, { days: 0 }, null);
    expect(invalidDaysCards).toHaveLength(4);
    expect(capturedQueries[2]).not.toContain('INTERVAL');

    const negativeDaysCards = await queryItemCards(sql, { days: -7 }, null);
    expect(negativeDaysCards).toHaveLength(4);
    expect(capturedQueries[3]).not.toContain('INTERVAL');

    // 4. excludeSkip=true excludes only verdict='skip' while keeping must_read and unanalyzed items
    const noSkipCards = await queryItemCards(sql, { excludeSkip: true }, null);
    expect(noSkipCards.map((c) => c.id)).toEqual([13, 10, 12]);
    expect(capturedQueries[4]).toContain(
      "(a.id IS NULL OR a.verdict IS NULL OR LOWER(a.verdict) <> 'skip')"
    );

    // 5. Combined days=3 + excludeSkip=true + pack + sort=latest works harmoniously
    const combinedCards = await queryItemCards(
      sql,
      { pack: 'ai_engineering', days: 3, excludeSkip: true, sort: 'latest' },
      null
    );
    expect(combinedCards.map((c) => c.id)).toEqual([10, 12]);
    expect(capturedQueries[5]).toContain(
      "LOWER(COALESCE(NULLIF(s.pack_code, ''), NULLIF(i.metadata_json->>'pack_code', ''), 'ai_agent')) = $1"
    );
    expect(capturedQueries[5]).toContain(
      "(a.id IS NULL OR a.verdict IS NULL OR LOWER(a.verdict) <> 'skip')"
    );
    expect(capturedQueries[5]).toContain(
      "COALESCE(i.published_at, i.fetched_at) >= NOW() - ($2::int * INTERVAL '1 day')"
    );
    expect(capturedQueries[5]).toContain(
      'ORDER BY COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, COALESCE(a.score, 0) DESC, i.id DESC'
    );
    expect(capturedParams[5]).toEqual(['ai_engineering', 3, 40, 0]);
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

    const dataset: MockRow[] = [
      makeRow({ id: 301, title: 'MCP Harness 1', score: 95, tags_json: ['MCP', 'harness'] }),
      makeRow({ id: 302, title: 'MCP Server 2', score: 88, tags_json: ['mcp', 'agent'] }),
      makeRow({ id: 303, title: 'MCP Tool 3', score: 72, tags_json: ['mcp'] }),
      makeRow({ id: 304, title: 'Substring Tag Item', score: 99, tags_json: ['mcp-server', 'evals'] }),
    ];

    const { sql, capturedQueries, capturedParams } = createSortingMockSql(dataset);

    const page1 = await queryItemCards(sql, { tag: 'Mcp', limit: 2, offset: 0 }, null);
    expect(page1.map((c) => c.id)).toEqual([301, 302]);
    expect(capturedQueries[0]).toContain(
      "EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(a.tags_json, '[]'::jsonb)) AS t WHERE LOWER(t) = LOWER($1))"
    );
    expect(capturedParams[0]).toEqual(['Mcp', 2, 0]);

    const page2 = await queryItemCards(sql, { tag: 'mcp', limit: 2, offset: 2 }, null);
    expect(page2.map((c) => c.id)).toEqual([303]);

    const outOfRange = await queryItemCards(sql, { tag: 'mcp', limit: 2, offset: 10 }, null);
    expect(outOfRange).toEqual([]);

    const clamped = await queryItemCards(sql, { limit: 500, offset: -5 }, null);
    expect(clamped).toHaveLength(4);
    expect(capturedParams[3]).toEqual([100, 0]);
  });
});
