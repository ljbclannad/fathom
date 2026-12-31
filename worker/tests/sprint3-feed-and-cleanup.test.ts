import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanupOldSkipNoise,
  normalizeCleanupOlderThanDays,
} from '../src/collectors/pipeline';
import { app, shouldRunScheduledCleanup } from '../src/index';
import {
  buildCuratedRssXml,
  escapeXml,
  formatRfc2822Utc,
  normalizeRssLang,
  normalizeRssLimit,
  normalizeRssMinScore,
  normalizeRssQuery,
  queryCuratedFeedItems,
  type CuratedRssItem,
} from '../src/routes/feed';
import type { WorkerEnv } from '../src/types';
import { closeAllTestD1, createTestD1, insertRow } from './helpers/d1Harness';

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
  afterEach(() => {
    vi.restoreAllMocks();
    closeAllTestD1();
  });

  it('normalizes minScore, limit, lang, q bounds and formats RFC-2822 UTC timestamps', () => {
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

    expect(normalizeRssLang(undefined)).toBe('zh');
    expect(normalizeRssLang('')).toBe('zh');
    expect(normalizeRssLang('zh-CN')).toBe('zh');
    expect(normalizeRssLang('ZH')).toBe('zh');
    expect(normalizeRssLang('en')).toBe('en');
    expect(normalizeRssLang('EN-US')).toBe('en');
    expect(normalizeRssLang('fr')).toBe('zh');

    expect(normalizeRssQuery(undefined)).toBeNull();
    expect(normalizeRssQuery('   ')).toBeNull();
    expect(normalizeRssQuery('  mcp  ')).toBe('mcp');
    expect(normalizeRssQuery('a'.repeat(120))).toHaveLength(80);

    const formatted = formatRfc2822Utc('2026-05-05T08:30:00Z');
    expect(formatted).toBe('Tue, 05 May 2026 08:30:00 GMT');
    expect(formatted).toMatch(RFC_2822_UTC_REGEX);

    expect(escapeXml('A & <B> "C" \'D\'')).toBe('A &amp; &lt;B&gt; &quot;C&quot; &apos;D&apos;');
  });

  it('builds strictly valid bilingual RSS 2.0 XML with zh default, en mode, <comments>, XML escaping, and brand compliance', () => {
    const items: CuratedRssItem[] = [
      {
        id: 102,
        title: 'FlashMLA Kernel Benchmarks',
        titleZh: 'FlashMLA 核函数 H800 吞吐基准',
        titleEn: 'FlashMLA Kernel Benchmarks on H800',
        canonicalUrl: 'https://example.com/flashmla',
        sourceName: 'AI Engineering',
        packCode: 'ai_engineering',
        publishedAt: null,
        fetchedAt: '2026-05-06T14:15:00Z',
        score: 88,
        verdict: 'must_read',
        oneLiner: '2.4x decode throughput on H800.',
        summaryZh: '在 H800 上实现 2.4 倍解码吞吐提升。',
        summaryEn: 'Delivers 2.4x decode throughput on H800.',
        highlights: ['FP8 KV cache', 'Production benchmarks'],
        highlightsZh: ['FP8 KV 缓存优化', '生产级基准数据'],
        highlightsEn: ['FP8 KV cache', 'Production benchmarks'],
        tags: ['cuda', 'inference'],
        hasSkillMd: false,
        riskLevel: 'low',
      },
      {
        id: 101,
        title: 'MCP <Sandbox> & "Agent" Harness',
        titleZh: 'MCP <沙箱> & "智能体" 隔离框架',
        titleEn: 'MCP <Sandbox> & "Agent" Isolation Harness',
        canonicalUrl: 'https://example.com/mcp?a=1&b=2',
        sourceName: 'Agent & <Ops> Radar',
        packCode: 'ai_agent',
        publishedAt: '2026-05-05T08:30:00Z',
        fetchedAt: '2026-05-05T08:35:00Z',
        score: 94,
        verdict: 'must_read',
        oneLiner: 'Isolates tool calls with <strict> sandboxing & policy checks.',
        summaryZh: '用 <严格> 策略隔离工具调用 & 权限边界。',
        summaryEn: 'Isolates tool calls with <strict> sandboxing & policy checks.',
        highlights: ['Legacy highlight'],
        highlightsZh: [
          '零信任 <shell> 隔离',
          '支持 A & B 工作流',
          '低开销策略拦截',
          '超出3条应被截断',
        ],
        highlightsEn: [
          'Zero-trust <shell> isolation',
          'Handles A & B workflows',
          'Low-overhead policy hooks',
          'Fourth highlight truncated',
        ],
        tags: ['mcp', 'security&ops', 'ai_agent'],
        hasSkillMd: true,
        riskLevel: 'medium',
      },
    ];

    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
      processEntities: true,
    });

    type ParsedFeed = {
      rss: {
        '@_version': string;
        channel: {
          title: string;
          link: string;
          description: string;
          language: string;
          lastBuildDate: string;
          item: Array<{
            title: string;
            link: string;
            guid: { '#text': string; '@_isPermaLink': string };
            comments: string;
            pubDate: string;
            category: string[];
            description: string;
          }>;
        };
      };
    };

    // 1. Default (lang=zh)
    const zhXml = buildCuratedRssXml(items, {
      pack: null,
      minScore: 75,
      limit: 30,
      baseUrl: 'https://radar.manbangbang.com/',
    });

    expect(XMLValidator.validate(zhXml)).toBe(true);
    expect(zhXml).not.toContain('开源');
    expect(zhXml.toLowerCase()).not.toContain('open-source');
    expect(zhXml.toLowerCase()).not.toContain('ljbclannad');
    expect(zhXml).toContain('[94分] MCP &lt;沙箱&gt; &amp; &quot;智能体&quot; 隔离框架');
    expect(zhXml).toContain('https://example.com/mcp?a=1&amp;b=2');

    const parsedZh = parser.parse(zhXml) as ParsedFeed;
    expect(parsedZh.rss['@_version']).toBe('2.0');
    expect(parsedZh.rss.channel.title).toBe('Fathom 精选 AI 工程信号');
    expect(parsedZh.rss.channel.link).toBe('https://radar.manbangbang.com/');
    expect(parsedZh.rss.channel.description).toBe(
      'Fathom AI 工程与开发者信号雷达精选流：AI 验货打分、大白话中文拆解与双语摘要。'
    );
    expect(parsedZh.rss.channel.language).toBe('zh-CN');
    expect(parsedZh.rss.channel.lastBuildDate).toMatch(RFC_2822_UTC_REGEX);
    expect(parsedZh.rss.channel.item).toHaveLength(2);

    const [firstZh, secondZh] = parsedZh.rss.channel.item;
    expect(firstZh.title).toBe('[88分] FlashMLA 核函数 H800 吞吐基准');
    expect(firstZh.link).toBe('https://radar.manbangbang.com/items/102');
    expect(firstZh.guid['#text']).toBe('https://example.com/flashmla');
    expect(firstZh.guid['@_isPermaLink']).toBe('true');
    expect(firstZh.comments).toBe('https://radar.manbangbang.com/items/102');
    expect(firstZh.pubDate).toBe('Wed, 06 May 2026 14:15:00 GMT');
    expect(firstZh.pubDate).toMatch(RFC_2822_UTC_REGEX);
    expect(firstZh.description).toContain('<p>在 H800 上实现 2.4 倍解码吞吐提升。</p>');
    expect(firstZh.description).toContain('<li>FP8 KV 缓存优化</li>');
    expect(firstZh.description).toContain(
      '<p>来源：AI Engineering · AI 评分 88/100 · <a href="https://radar.manbangbang.com/items/102">在 Fathom 查看双语拆解与相关动态</a> · <a href="https://example.com/flashmla">查看原文</a></p>'
    );

    expect(secondZh.title).toBe('[94分] MCP <沙箱> & "智能体" 隔离框架');
    expect(secondZh.link).toBe('https://radar.manbangbang.com/items/101');
    expect(secondZh.guid['#text']).toBe('https://example.com/mcp?a=1&b=2');
    expect(secondZh.guid['@_isPermaLink']).toBe('true');
    expect(secondZh.comments).toBe('https://radar.manbangbang.com/items/101');
    expect(secondZh.pubDate).toBe('Tue, 05 May 2026 08:30:00 GMT');
    expect(secondZh.category).toEqual(['ai_agent', 'mcp', 'security&ops']);
    expect(secondZh.description).toContain('<p>用 &lt;严格&gt; 策略隔离工具调用 &amp; 权限边界。</p>');
    expect(secondZh.description).toContain('<li>零信任 &lt;shell&gt; 隔离</li>');
    expect(secondZh.description).toContain('<li>支持 A &amp; B 工作流</li>');
    expect(secondZh.description).toContain('<li>低开销策略拦截</li>');
    expect(secondZh.description).not.toContain('超出3条应被截断');
    expect(secondZh.description).toContain(
      '来源：Agent &amp; &lt;Ops&gt; Radar · AI 评分 94/100 · <a href="https://radar.manbangbang.com/items/101">在 Fathom 查看双语拆解与相关动态</a> · <a href="https://example.com/mcp?a=1&amp;b=2">查看原文</a>'
    );

    // 2. English mode (lang=en-US) + query suffix
    const enXml = buildCuratedRssXml(items, {
      pack: null,
      minScore: 75,
      limit: 30,
      lang: 'en-US',
      q: 'mcp',
      baseUrl: 'https://radar.manbangbang.com',
    });
    expect(XMLValidator.validate(enXml)).toBe(true);
    expect(enXml).not.toContain('开源');
    expect(enXml.toLowerCase()).not.toContain('open-source');
    expect(enXml.toLowerCase()).not.toContain('ljbclannad');

    const parsedEn = parser.parse(enXml) as ParsedFeed;
    expect(parsedEn.rss.channel.title).toBe('Fathom — Curated AI & Developer Signals · Query: mcp');
    expect(parsedEn.rss.channel.description).toBe(
      'Curated high-signal AI engineering, agent, and developer feed verified by Fathom.'
    );
    expect(parsedEn.rss.channel.language).toBe('en');
    expect(enXml).toContain('href="https://radar.manbangbang.com/api/feed.xml?lang=en&amp;q=mcp"');
    const [firstEn, secondEn] = parsedEn.rss.channel.item;
    expect(firstEn.title).toBe('[88/100] FlashMLA Kernel Benchmarks on H800');
    expect(firstEn.link).toBe('https://radar.manbangbang.com/items/102');
    expect(firstEn.guid['#text']).toBe('https://example.com/flashmla');
    expect(firstEn.comments).toBe('https://radar.manbangbang.com/items/102');
    expect(firstEn.description).toContain('<p>Delivers 2.4x decode throughput on H800.</p>');
    expect(firstEn.description).toContain(
      '<p>Source: AI Engineering · Score 88/100 · <a href="https://radar.manbangbang.com/items/102">Read full bilingual breakdown on Fathom</a> · <a href="https://example.com/flashmla">Original source</a></p>'
    );
    expect(secondEn.title).toBe('[94/100] MCP <Sandbox> & "Agent" Isolation Harness');
    expect(secondEn.link).toBe('https://radar.manbangbang.com/items/101');
    expect(secondEn.description).toContain(
      '<a href="https://example.com/mcp?a=1&amp;b=2">Original source</a>'
    );
    expect(secondEn.description).not.toContain('Fourth highlight truncated');

    // 3. Pack-scoped zh & en titles + self URL params
    const packZhXml = buildCuratedRssXml([items[1]], {
      pack: 'ai_agent',
      minScore: 80,
      limit: 10,
      lang: 'zh',
      q: 'mcp',
      baseUrl: 'https://radar.manbangbang.com',
    });
    expect(XMLValidator.validate(packZhXml)).toBe(true);
    expect(packZhXml).toContain(
      '<title>Fathom 精选 AI 工程信号 · AI Agent / Skill / Harness · 关键词: mcp</title>'
    );
    expect(packZhXml).toContain('pack=ai_agent&amp;minScore=80&amp;limit=10&amp;q=mcp');

    // 4. Null score omits score prefix cleanly
    const nullScoreXml = buildCuratedRssXml(
      [
        {
          ...items[0],
          score: null,
        },
      ],
      { lang: 'zh', baseUrl: 'https://radar.manbangbang.com' }
    );
    expect(XMLValidator.validate(nullScoreXml)).toBe(true);
    expect(nullScoreXml).toContain('<title>FlashMLA 核函数 H800 吞吐基准</title>');
    expect(nullScoreXml).not.toContain('AI 评分');

    // 5. Unsafe non-http canonicalUrl falls back to readerUrl for <guid> and omits original link in <description>
    const unsafeUrlXml = buildCuratedRssXml(
      [
        {
          ...items[0],
          canonicalUrl: 'javascript:alert(1)',
        },
      ],
      { lang: 'zh', baseUrl: 'https://radar.manbangbang.com' }
    );
    expect(XMLValidator.validate(unsafeUrlXml)).toBe(true);
    expect(unsafeUrlXml).not.toContain('javascript:alert(1)');
    expect(unsafeUrlXml).toContain('<link>https://radar.manbangbang.com/items/102</link>');
    expect(unsafeUrlXml).toContain(
      '<guid isPermaLink="true">https://radar.manbangbang.com/items/102</guid>'
    );
    expect(unsafeUrlXml).not.toContain('查看原文');
  });

  it('filters pack, minScore, and ?q= across the 8 curated fields without scanning raw_content', async () => {
    const { db } = createTestD1({ seedSources: false });
    await insertRow(db, 'sources', {
      id: 1,
      pack_code: 'ai_agent',
      source_type: 'github_search',
      name: 'MCP Radar',
      endpoint: 'topic:mcp',
      config_json: {},
      fetch_interval_min: 60,
      enabled: 1,
    });
    await insertRow(db, 'items', {
      id: 55,
      source_id: 1,
      canonical_url: 'https://example.com/agent',
      content_type: 'article',
      provenance: 'community',
      title: 'Agent Eval Harness mcp_100%',
      author: 'tester',
      raw_summary: 'Deterministic harness',
      raw_content: 'raw-only-token-xyz',
      metadata_json: {},
      status: 'analyzed',
      published_at: '2026-05-06T09:00:00.000Z',
      fetched_at: '2026-05-06T09:05:00.000Z',
    });
    await insertRow(db, 'item_analyses', {
      item_id: 55,
      one_liner: 'Deterministic agent eval harness.',
      title_zh: '智能体评测框架',
      title_en: 'Agent Eval Harness',
      summary_zh: '确定性智能体评测框架。',
      summary_en: 'Deterministic agent eval harness.',
      highlights_zh_json: ['可回放轨迹'],
      highlights_en_json: ['Replayable traces'],
      verdict: 'must_read',
      score: 91,
      highlights_json: ['Replayable traces'],
      fit_scenarios: 'Engineering teams',
      tags_json: ['evals', 'mcp'],
      security_report_json: { has_skill_md: true, risk_level: 'low' },
      model_name: 'test-model',
      analyzed_at: '2026-05-06T09:06:00.000Z',
    });
    await insertRow(db, 'items', {
      id: 56,
      source_id: 1,
      canonical_url: 'https://example.com/raw-only',
      content_type: 'article',
      provenance: 'community',
      title: 'Other signal',
      raw_content: 'mcp_100%',
      metadata_json: {},
      status: 'analyzed',
      published_at: '2026-05-05T09:00:00.000Z',
      fetched_at: '2026-05-05T09:05:00.000Z',
    });
    await insertRow(db, 'item_analyses', {
      item_id: 56,
      one_liner: 'Low signal.',
      verdict: 'skim',
      score: 72,
      highlights_json: [],
      tags_json: [],
      security_report_json: {},
      model_name: 'test-model',
      analyzed_at: '2026-05-05T09:06:00.000Z',
    });

    const results = await queryCuratedFeedItems(db, {
      pack: 'ai_agent',
      minScore: 80,
      limit: 15,
      q: '  mcp_100%  ',
    });

    expect(results).toHaveLength(1);
    expect(results[0].id).toBe(55);
    expect(results[0].score).toBe(91);
    expect(results[0].titleZh).toBe('智能体评测框架');
    expect(results[0].sourceName).toBe('MCP Radar');
    expect(results[0].highlightsZh).toEqual(['可回放轨迹']);
    expect(results[0].hasSkillMd).toBe(true);

    const rawOnly = await queryCuratedFeedItems(db, {
      minScore: 0,
      limit: 15,
      q: 'raw-only-token-xyz',
    });
    expect(rawOnly).toEqual([]);
  });

  it('serves GET /api/feed.xml end-to-end with default zh, ?lang=en, and ?q=mcp', async () => {
    const { db } = createTestD1({ seedSources: false });
    await insertRow(db, 'sources', {
      id: 2,
      pack_code: 'ai_agent',
      source_type: 'github_search',
      name: 'GitHub Radar',
      endpoint: 'topic:mcp',
      config_json: {},
      fetch_interval_min: 60,
      enabled: 1,
    });
    await insertRow(db, 'items', {
      id: 77,
      source_id: 2,
      canonical_url: 'https://example.com/mcp-tool',
      content_type: 'article',
      provenance: 'community',
      title: 'MCP Tool Router',
      author: 'tester',
      raw_summary: 'Lightweight MCP tool router.',
      metadata_json: {},
      status: 'analyzed',
      published_at: '2026-05-08T10:00:00.000Z',
      fetched_at: '2026-05-08T10:05:00.000Z',
    });
    await insertRow(db, 'item_analyses', {
      item_id: 77,
      one_liner: 'Lightweight MCP tool router.',
      title_zh: 'MCP 工具路由器',
      title_en: 'MCP Tool Router',
      summary_zh: '轻量级 MCP 工具路由。',
      summary_en: 'Lightweight MCP tool router.',
      highlights_zh_json: ['支持热插拔工具'],
      highlights_en_json: ['Hot-pluggable tools'],
      verdict: 'must_read',
      score: 88,
      highlights_json: ['Hot-pluggable tools'],
      fit_scenarios: 'Engineering teams',
      tags_json: ['mcp'],
      security_report_json: { has_skill_md: false, risk_level: 'low' },
      model_name: 'test-model',
      analyzed_at: '2026-05-08T10:06:00.000Z',
    });
    const env = createTestEnv({
      DB: db,
      FATHOM_FRONTEND_BASE_URL: 'https://radar.manbangbang.com',
    });

    const zhRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/feed.xml?q=mcp'),
      env
    );
    expect(zhRes.status).toBe(200);
    expect(zhRes.headers.get('Content-Type')).toBe('application/rss+xml; charset=UTF-8');
    const zhBody = await zhRes.text();
    expect(XMLValidator.validate(zhBody)).toBe(true);
    expect(zhBody).toContain('<title>Fathom 精选 AI 工程信号 · 关键词: mcp</title>');
    expect(zhBody).toContain('<title>[88分] MCP 工具路由器</title>');
    expect(zhBody).toContain('<link>https://radar.manbangbang.com/items/77</link>');
    expect(zhBody).toContain('<guid isPermaLink="true">https://example.com/mcp-tool</guid>');
    expect(zhBody).toContain('<comments>https://radar.manbangbang.com/items/77</comments>');
    expect(zhBody).toContain('<a href="https://example.com/mcp-tool">查看原文</a>');

    const enRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/feed.xml?lang=en&q=mcp'),
      env
    );
    expect(enRes.status).toBe(200);
    const enBody = await enRes.text();
    expect(XMLValidator.validate(enBody)).toBe(true);
    expect(enBody).toContain('<title>Fathom — Curated AI &amp; Developer Signals · Query: mcp</title>');
    expect(enBody).toContain('<title>[88/100] MCP Tool Router</title>');
    expect(enBody).toContain('<link>https://radar.manbangbang.com/items/77</link>');
    expect(enBody).toContain('<guid isPermaLink="true">https://example.com/mcp-tool</guid>');
    expect(enBody).toContain('<comments>https://radar.manbangbang.com/items/77</comments>');
    expect(enBody).toContain('<a href="https://example.com/mcp-tool">Original source</a>');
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

  it('executes safe cleanup preserving bookmarked, annotated, and non-skip items', async () => {
    const { db } = createTestD1({ seedSources: false });
    const now = Date.now();
    const isoAgoDays = (days: number) => new Date(now - days * 24 * 60 * 60 * 1000).toISOString();
    await insertRow(db, 'users', { id: 1, username: 'admin', display_name: 'Admin', role: 'ADMIN' });
    const seedItem = async (
      id: number,
      ageDays: number,
      verdict: string
    ) => {
      await insertRow(db, 'items', {
        id,
        canonical_url: `https://example.com/cleanup-${id}`,
        title: `Item ${id}`,
        metadata_json: {},
        status: 'analyzed',
        published_at: isoAgoDays(ageDays),
        fetched_at: isoAgoDays(ageDays),
      });
      await insertRow(db, 'item_analyses', {
        item_id: id,
        one_liner: `Item ${id}`,
        verdict,
        score: verdict === 'skip' ? 20 : 90,
        highlights_json: [],
        tags_json: [],
        security_report_json: {},
        model_name: 'test-model',
        analyzed_at: isoAgoDays(ageDays),
      });
    };
    await seedItem(10, 40, 'skip'); // 可删除（默认 30 天）
    await seedItem(11, 40, 'skip'); // 已收藏 -> 保留
    await seedItem(12, 40, 'skip'); // 有笔记 -> 保留
    await seedItem(13, 40, 'must_read'); // 非 skip -> 保留
    await seedItem(14, 2, 'skip'); // 2 天内 -> 保留
    await seedItem(15, 10, 'skip'); // 默认 30 天保留，7 天阈值可删
    await insertRow(db, 'user_notes', {
      user_id: 1,
      item_id: 11,
      is_bookmarked: 1,
      is_read: 0,
      note_markdown: '',
      updated_at: isoAgoDays(1),
    });
    await insertRow(db, 'user_notes', {
      user_id: 1,
      item_id: 12,
      is_bookmarked: 0,
      is_read: 1,
      note_markdown: 'Important note',
      updated_at: isoAgoDays(1),
    });

    const env = createTestEnv({ DB: db });
    const resDefault = await cleanupOldSkipNoise(env, undefined, db);
    expect(resDefault).toEqual({ deletedItems: 1, olderThanDays: 30 });

    const resClampedLow = await cleanupOldSkipNoise(env, 2, db);
    expect(resClampedLow).toEqual({ deletedItems: 1, olderThanDays: 7 });

    const resClampedHigh = await cleanupOldSkipNoise(env, 500, db);
    expect(resClampedHigh).toEqual({ deletedItems: 0, olderThanDays: 365 });

    const remaining = await db
      .prepare('SELECT id FROM items ORDER BY id ASC')
      .all<{ id: number }>();
    expect(remaining.results.map((row) => row.id)).toEqual([11, 12, 13, 14]);
  });

  it('triggers scheduled cleanup only at 03:00 UTC', () => {
    expect(shouldRunScheduledCleanup(Date.parse('2026-05-06T03:00:00Z'))).toBe(true);
    expect(shouldRunScheduledCleanup(Date.parse('2026-05-06T03:30:00Z'))).toBe(false);
    expect(shouldRunScheduledCleanup(Date.parse('2026-05-06T02:00:00Z'))).toBe(false);
    expect(shouldRunScheduledCleanup(Date.parse('2026-05-06T15:00:00Z'))).toBe(false);
    expect(shouldRunScheduledCleanup(Number.NaN)).toBe(false);
  });
});
