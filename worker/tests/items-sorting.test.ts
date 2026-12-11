import { describe, expect, it, vi } from 'vitest';
import type { SqlClient } from '../src/db';
import {
  buildItemOrderByClause,
  normalizeItemSort,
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
} {
  const capturedQueries: string[] = [];

  const query = vi.fn(async (queryText: string) => {
    capturedQueries.push(queryText);
    const rows = [...dataset];

    const effectiveTs = (row: MockRow) =>
      new Date(row.published_at ?? row.fetched_at).getTime();
    const effectiveScore = (row: MockRow) =>
      row.analysis_id === null || row.score === null ? 0 : row.score;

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

    return rows;
  });

  const sql = Object.assign(vi.fn(), { query }) as unknown as SqlClient;
  return { sql, capturedQueries };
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
