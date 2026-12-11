import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { describe, expect, it, vi } from 'vitest';
import type { SqlClient } from '../src/db';
import {
  cleanupOldSkipNoise,
  normalizeCleanupOlderThanDays,
} from '../src/collectors/pipeline';
import { shouldRunScheduledCleanup } from '../src/index';
import {
  buildCuratedRssXml,
  escapeXml,
  formatRfc2822Utc,
  normalizeRssLimit,
  normalizeRssMinScore,
  queryCuratedFeedItems,
  type CuratedRssItem,
} from '../src/routes/feed';
import type { WorkerEnv } from '../src/types';

const RFC_2822_UTC_REGEX =
  /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;

function createTestEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ASSETS: { fetch: async () => new Response('ok') } as unknown as Fetcher,
    DATABASE_URL: 'postgresql://user:pass@localhost/neondb',
    FATHOM_ADMIN_PASSWORD: 'test-password',
    FATHOM_AUTH_JWT_SECRET: 'test-jwt-secret-with-at-least-32-chars',
    FATHOM_FRONTEND_BASE_URL: 'https://fathom.dev',
    ...overrides,
  };
}

describe('GET /api/feed.xml curated RSS 2.0 generation & filtering', () => {
  it('normalizes minScore and limit bounds and formats RFC-2822 UTC timestamps', () => {
    expect(normalizeRssMinScore(undefined)).toBe(75);
    expect(normalizeRssMinScore('')).toBe(75);
    expect(normalizeRssMinScore('abc')).toBe(75);
    expect(normalizeRssMinScore(-10)).toBe(0);
    expect(normalizeRssMinScore('85')).toBe(85);
    expect(normalizeRssMinScore(150)).toBe(100);

    expect(normalizeRssLimit(undefined)).toBe(30);
    expect(normalizeRssLimit('')).toBe(30);
    expect(normalizeRssLimit(0)).toBe(1);
    expect(normalizeRssLimit('25')).toBe(25);
    expect(normalizeRssLimit(250)).toBe(100);

    const formatted = formatRfc2822Utc('2026-05-05T08:30:00Z');
    expect(formatted).toBe('Tue, 05 May 2026 08:30:00 GMT');
    expect(formatted).toMatch(RFC_2822_UTC_REGEX);

    expect(escapeXml('A & <B> "C" \'D\'')).toBe('A &amp; &lt;B&gt; &quot;C&quot; &apos;D&apos;');
  });

  it('builds strictly valid RSS 2.0 XML with XML escaping, categories, security risk, and reader links', () => {
    const items: CuratedRssItem[] = [
      {
        id: 102,
        title: 'FlashMLA Kernel Benchmarks',
        canonicalUrl: 'https://example.com/flashmla',
        packCode: 'ai_engineering',
        publishedAt: null,
        fetchedAt: '2026-05-06T14:15:00Z',
        score: 88,
        verdict: 'must_read',
        oneLiner: '2.4x decode throughput on H800.',
        highlights: ['FP8 KV cache', 'Production benchmarks'],
        tags: ['cuda', 'inference'],
        hasSkillMd: false,
        riskLevel: 'low',
      },
      {
        id: 101,
        title: 'MCP <Sandbox> & "Agent" Harness',
        canonicalUrl: 'https://example.com/mcp?a=1&b=2',
        packCode: 'ai_agent',
        publishedAt: '2026-05-05T08:30:00Z',
        fetchedAt: '2026-05-05T08:35:00Z',
        score: 94,
        verdict: 'must_read',
        oneLiner: 'Isolates tool calls with <strict> sandboxing & policy checks.',
        highlights: ['Zero-trust <shell> isolation', 'Handles A & B workflows'],
        tags: ['mcp', 'security&ops', 'ai_agent'],
        hasSkillMd: true,
        riskLevel: 'medium',
      },
    ];

    const xml = buildCuratedRssXml(items, {
      pack: null,
      minScore: 75,
      limit: 30,
      baseUrl: 'https://fathom.dev/',
    });

    // Strict XML validation
    expect(XMLValidator.validate(xml)).toBe(true);

    // Raw XML escaping checks
    expect(xml).toContain('[94/100] MCP &lt;Sandbox&gt; &amp; &quot;Agent&quot; Harness');
    expect(xml).toContain('https://example.com/mcp?a=1&amp;b=2');

    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
      processEntities: true,
    });
    const parsed = parser.parse(xml) as {
      rss: {
        '@_version': string;
        channel: {
          title: string;
          link: string;
          description: string;
          lastBuildDate: string;
          item: Array<{
            title: string;
            link: string;
            guid: { '#text': string; '@_isPermaLink': string };
            pubDate: string;
            category: string[];
            description: string;
          }>;
        };
      };
    };

    expect(parsed.rss['@_version']).toBe('2.0');
    expect(parsed.rss.channel.title).toBe('Fathom — Curated AI & Developer Signals');
    expect(parsed.rss.channel.link).toBe('https://fathom.dev');
    expect(parsed.rss.channel.description).toContain('AI-verified high-signal feed');
    expect(parsed.rss.channel.lastBuildDate).toMatch(RFC_2822_UTC_REGEX);
    expect(parsed.rss.channel.item).toHaveLength(2);

    const [first, second] = parsed.rss.channel.item;
    expect(first.title).toBe('[88/100] FlashMLA Kernel Benchmarks');
    expect(first.pubDate).toBe('Wed, 06 May 2026 14:15:00 GMT');
    expect(first.pubDate).toMatch(RFC_2822_UTC_REGEX);
    expect(first.description).toContain('2.4x decode throughput on H800.');
    expect(first.description).toContain('Verdict: must_read (88/100)');
    expect(first.description).not.toContain('Security Risk:');
    expect(first.description).toContain('https://fathom.dev/items/102');

    expect(second.title).toBe('[94/100] MCP <Sandbox> & "Agent" Harness');
    expect(second.link).toBe('https://example.com/mcp?a=1&b=2');
    expect(second.guid['#text']).toBe('https://example.com/mcp?a=1&b=2');
    expect(second.guid['@_isPermaLink']).toBe('true');
    expect(second.pubDate).toBe('Tue, 05 May 2026 08:30:00 GMT');
    expect(second.category).toEqual(['ai_agent', 'mcp', 'security&ops']);
    expect(second.description).toContain(
      'Isolates tool calls with &lt;strict&gt; sandboxing &amp; policy checks.'
    );
    expect(second.description).toContain('<li>Zero-trust &lt;shell&gt; isolation</li>');
    expect(second.description).toContain('Verdict: must_read (94/100) | Security Risk: medium');
    expect(second.description).toContain('https://fathom.dev/items/101');

    // Pack-scoped channel title & description
    const packXml = buildCuratedRssXml([items[1]], {
      pack: 'ai_agent',
      minScore: 80,
      limit: 10,
      baseUrl: 'https://fathom.dev',
    });
    expect(XMLValidator.validate(packXml)).toBe(true);
    expect(packXml).toContain('<title>Fathom — AI Agent / Skill / Harness</title>');
    expect(packXml).toContain('pack=ai_agent&amp;minScore=80&amp;limit=10');
  });

  it('builds exact SQL filtering by pack, minScore, non-skip verdict, and recency-first ordering', async () => {
    const capturedCalls: Array<{ sql: string; params: unknown[] }> = [];
    const query = vi.fn(async (sqlText: string, params: unknown[] = []) => {
      capturedCalls.push({ sql: sqlText, params });
      return [
        {
          id: 55,
          canonical_url: 'https://example.com/agent',
          title: 'Agent Eval Harness',
          metadata_json: { pack_code: 'ai_agent' },
          published_at: '2026-05-06T09:00:00Z',
          fetched_at: '2026-05-06T09:05:00Z',
          source_pack_code: 'ai_agent',
          one_liner: 'Deterministic agent eval harness.',
          verdict: 'must_read',
          score: 91,
          highlights_json: ['Replayable traces'],
          tags_json: ['evals', 'agent'],
          security_report_json: { has_skill_md: true, risk_level: 'low' },
        },
      ];
    });
    const mockSql = Object.assign(vi.fn(), { query }) as unknown as SqlClient;

    const results = await queryCuratedFeedItems(mockSql, {
      pack: 'ai_agent',
      minScore: 80,
      limit: 15,
    });

    expect(results).toHaveLength(1);
    expect(results[0].score).toBe(91);
    expect(results[0].hasSkillMd).toBe(true);

    expect(capturedCalls).toHaveLength(1);
    const { sql, params } = capturedCalls[0];
    expect(sql).toContain('INNER JOIN item_analyses a ON a.item_id = i.id');
    expect(sql).toContain('COALESCE(a.score, 0) >= $1');
    expect(sql).toContain("LOWER(COALESCE(a.verdict, '')) <> 'skip'");
    expect(sql).toContain("LOWER(COALESCE(NULLIF(s.pack_code, ''), NULLIF(i.metadata_json->>'pack_code', ''), 'ai_agent')) = $2");
    expect(sql).toContain(
      'ORDER BY COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, COALESCE(a.score, 0) DESC, i.id DESC'
    );
    expect(sql).toContain('LIMIT $3');
    expect(params).toEqual([80, 'ai_agent', 15]);
  });
});

describe('POST /api/sources/cleanup safe old-noise deletion & cron window', () => {
  it('clamps olderThanDays cleanly to 7..365 with default 30', () => {
    expect(normalizeCleanupOlderThanDays(undefined)).toBe(30);
    expect(normalizeCleanupOlderThanDays(null)).toBe(30);
    expect(normalizeCleanupOlderThanDays('')).toBe(30);
    expect(normalizeCleanupOlderThanDays('not-a-number')).toBe(30);
    expect(normalizeCleanupOlderThanDays(0)).toBe(7);
    expect(normalizeCleanupOlderThanDays(3)).toBe(7);
    expect(normalizeCleanupOlderThanDays(7)).toBe(7);
    expect(normalizeCleanupOlderThanDays(45)).toBe(45);
    expect(normalizeCleanupOlderThanDays('60')).toBe(60);
    expect(normalizeCleanupOlderThanDays(999)).toBe(365);
  });

  it('executes single-statement safe DELETE preserving bookmarked, annotated, and non-skip items', async () => {
    const capturedCalls: Array<{ sql: string; params: unknown[] }> = [];
    const query = vi.fn(async (sqlText: string, params: unknown[] = []) => {
      capturedCalls.push({ sql: sqlText, params });
      return [{ deleted_items: 12 }];
    });
    const mockSql = Object.assign(vi.fn(), { query }) as unknown as SqlClient;

    const env = createTestEnv();
    const resDefault = await cleanupOldSkipNoise(env, undefined, mockSql);
    expect(resDefault).toEqual({ deletedItems: 12, olderThanDays: 30 });

    const resClampedLow = await cleanupOldSkipNoise(env, 2, mockSql);
    expect(resClampedLow).toEqual({ deletedItems: 12, olderThanDays: 7 });

    const resClampedHigh = await cleanupOldSkipNoise(env, 500, mockSql);
    expect(resClampedHigh).toEqual({ deletedItems: 12, olderThanDays: 365 });

    expect(capturedCalls.map((c) => c.params)).toEqual([[30], [7], [365]]);
    const sqlText = capturedCalls[0].sql;
    expect(sqlText).toContain("COALESCE(i.published_at, i.fetched_at) < NOW() - ($1::int * INTERVAL '1 day')");
    expect(sqlText).toContain("LOWER(ia.verdict) = 'skip'");
    expect(sqlText).toContain('NOT EXISTS');
    expect(sqlText).toContain('user_notes');
    expect(sqlText).toContain("un.is_bookmarked = TRUE OR COALESCE(TRIM(un.note_markdown), '') <> ''");
  });

  it('triggers scheduled cleanup only at 03:00 UTC', () => {
    expect(shouldRunScheduledCleanup(Date.parse('2026-05-06T03:00:00Z'))).toBe(true);
    expect(shouldRunScheduledCleanup(Date.parse('2026-05-06T03:30:00Z'))).toBe(false);
    expect(shouldRunScheduledCleanup(Date.parse('2026-05-06T02:00:00Z'))).toBe(false);
    expect(shouldRunScheduledCleanup(Date.parse('2026-05-06T15:00:00Z'))).toBe(false);
    expect(shouldRunScheduledCleanup(Number.NaN)).toBe(false);
  });
});
