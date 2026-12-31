import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/index';
import {
  escapeHtml,
  injectItemOgTags,
  parsePositiveItemId,
  truncateDescription,
  type ItemOgRecord,
} from '../src/og';
import type { WorkerEnv } from '../src/types';
import { closeAllTestD1, createFailingD1, createTestD1, insertRow } from './helpers/d1Harness';

const SAMPLE_INDEX_HTML = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <title>Fathom — AI 工程与开发者信号雷达 · 双语验货与精选 RSS</title>
    <meta
      name="description"
      content="免费、无广告的 AI 工程与开发者信号雷达"
    />
    <link rel="canonical" href="https://radar.manbangbang.com/" />
    <link
      rel="alternate"
      type="application/rss+xml"
      title="Fathom Curated RSS"
      href="https://radar.manbangbang.com/api/feed.xml"
    />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Fathom" />
    <meta property="og:url" content="https://radar.manbangbang.com/" />
    <meta property="og:title" content="Fathom — AI 工程与开发者信号雷达" />
    <meta
      property="og:description"
      content="默认描述"
    />
    <meta property="og:image" content="https://radar.manbangbang.com/og-image.png" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="Fathom — AI 工程与开发者信号雷达" />
    <meta
      name="twitter:description"
      content="默认描述"
    />
    <meta name="twitter:image" content="https://radar.manbangbang.com/og-image.png" />
  </head>
  <body><div id="root"></div></body>
</html>`;

afterEach(() => {
  closeAllTestD1();
});

describe('og helpers & dynamic /items/:id injection', () => {
  it('injects item title, score, description, canonical URL, and article og:type cleanly', () => {
    const item: ItemOgRecord = {
      id: 736,
      title: 'Production Agent Evals',
      sourceName: 'Anthropic Engineering',
      titleZh: '生产级 Agent 评测指南',
      summaryZh: '系统拆解多轮 Agent 评测体系、上下文预算与失败回放策略。',
      summaryEn: 'A practical guide to production agent evaluations.',
      oneLiner: 'Practical evals guide.',
      score: 92,
    };

    const html = injectItemOgTags(SAMPLE_INDEX_HTML, item, 'https://radar.manbangbang.com/');

    expect(html).toContain('<title>[92分] 生产级 Agent 评测指南 — Fathom</title>');
    expect(html).toContain('<link rel="canonical" href="https://radar.manbangbang.com/items/736" />');
    expect(html).toContain(
      '<meta name="description" content="系统拆解多轮 Agent 评测体系、上下文预算与失败回放策略。" />'
    );
    expect(html).toContain('<meta property="og:type" content="article" />');
    expect(html).toContain(
      '<meta property="og:url" content="https://radar.manbangbang.com/items/736" />'
    );
    expect(html).toContain(
      '<meta property="og:title" content="[92分] 生产级 Agent 评测指南 — Fathom" />'
    );
    expect(html).toContain(
      '<meta property="og:description" content="系统拆解多轮 Agent 评测体系、上下文预算与失败回放策略。" />'
    );
    expect(html).toContain(
      '<meta name="twitter:title" content="[92分] 生产级 Agent 评测指南 — Fathom" />'
    );
    expect(html).toContain(
      '<meta name="twitter:description" content="系统拆解多轮 Agent 评测体系、上下文预算与失败回放策略。" />'
    );
    // Preserves unrelated tags such as og:image and RSS auto-discovery link
    expect(html).toContain('<meta property="og:image" content="https://radar.manbangbang.com/og-image.png" />');
    expect(html).toContain('application/rss+xml');
  });

  it('omits score prefix when score is null and falls back across description fields', () => {
    const item: ItemOgRecord = {
      id: 88,
      title: 'Raw Signal Title',
      sourceName: null,
      titleZh: null,
      summaryZh: null,
      summaryEn: 'English summary fallback.',
      oneLiner: null,
      score: null,
    };

    const html = injectItemOgTags(SAMPLE_INDEX_HTML, item, 'https://radar.manbangbang.com');
    expect(html).toContain('<title>Raw Signal Title — Fathom</title>');
    expect(html).toContain('<meta property="og:title" content="Raw Signal Title — Fathom" />');
    expect(html).toContain('<meta property="og:description" content="English summary fallback." />');
  });

  it('strictly escapes HTML special characters and handles dollar-sign patterns safely', () => {
    const item: ItemOgRecord = {
      id: 99,
      title: 'Fallback',
      sourceName: 'HN',
      titleZh: `A & B <script>"alert('xss')"</script> $& $100`,
      summaryZh: `Quoted "text" & <tag> with 'single' quotes and $' dollar`,
      summaryEn: null,
      oneLiner: null,
      score: 85,
    };

    const html = injectItemOgTags(SAMPLE_INDEX_HTML, item, 'https://radar.manbangbang.com');
    const expectedTitle = escapeHtml(`[85分] ${item.titleZh} — Fathom`);
    const expectedDesc = escapeHtml(item.summaryZh!);

    expect(html).not.toContain('<script>');
    expect(html).toContain(`<title>${expectedTitle}</title>`);
    expect(html).toContain(`<meta property="og:title" content="${expectedTitle}" />`);
    expect(html).toContain(`<meta property="og:description" content="${expectedDesc}" />`);
    expect(html).toContain('$&amp; $100');
  });

  it('truncates long descriptions cleanly and returns original HTML when item is null', () => {
    const longText = `  ${'A'.repeat(200)}  `;
    const truncated = truncateDescription(longText, 150);
    expect(Array.from(truncated).length).toBe(150);
    expect(truncated.endsWith('…')).toBe(true);

    expect(injectItemOgTags(SAMPLE_INDEX_HTML, null, 'https://radar.manbangbang.com')).toBe(
      SAMPLE_INDEX_HTML
    );
  });

  it('parses positive integer item IDs strictly', () => {
    expect(parsePositiveItemId('736')).toBe(736);
    expect(parsePositiveItemId('1')).toBe(1);
    expect(parsePositiveItemId('0')).toBeNull();
    expect(parsePositiveItemId('-12')).toBeNull();
    expect(parsePositiveItemId('abc')).toBeNull();
    expect(parsePositiveItemId('12.5')).toBeNull();
  });

  it('serves dynamic OG HTML on GET /items/:id and falls back safely on DB errors', async () => {
    const assetsFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (new URL(url).pathname === '/') {
        return new Response(SAMPLE_INDEX_HTML, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }
      return new Response(`asset:${new URL(url).pathname}`, { status: 200 });
    });

    const { db } = createTestD1({ seedSources: false });
    await insertRow(db, 'sources', {
      id: 1,
      pack_code: 'ai_agent',
      source_type: 'github_search',
      name: 'GitHub',
      endpoint: 'topic:og-test',
      config_json: {},
      fetch_interval_min: 60,
      enabled: 1,
    });
    await insertRow(db, 'items', {
      id: 736,
      source_id: 1,
      canonical_url: 'https://example.com/og-item-736',
      content_type: 'article',
      provenance: 'community',
      title: 'Original Title',
      author: 'tester',
      raw_summary: 'Dynamic summary.',
      metadata_json: {},
      status: 'analyzed',
      published_at: '2026-12-15T08:00:00.000Z',
      fetched_at: '2026-12-15T08:05:00.000Z',
    });
    await insertRow(db, 'item_analyses', {
      item_id: 736,
      one_liner: 'One liner.',
      title_zh: '动态 OG 测试标题',
      title_en: 'Dynamic OG Test Title',
      summary_zh: '这是一条动态注入的中文摘要。',
      summary_en: 'Dynamic summary.',
      verdict: 'must_read',
      score: 91,
      highlights_json: [],
      tags_json: [],
      security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
      model_name: 'test-model',
      analyzed_at: '2026-12-15T08:10:00.000Z',
    });

    const env: WorkerEnv = {
      ASSETS: { fetch: assetsFetch } as unknown as Fetcher,
      DATABASE_URL: 'postgresql://user:pass@localhost/neondb',
      FATHOM_FRONTEND_BASE_URL: 'https://radar.manbangbang.com',
      DB: db,
    };

    const res = await app.fetch(new Request('https://radar.manbangbang.com/items/736'), env);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('Cache-Control')).toBe(
      'public, max-age=300, s-maxage=1800, stale-while-revalidate=3600'
    );
    expect(res.headers.get('X-Fathom-Cache')).toBe('MISS');
    const html = await res.text();
    expect(html).toContain('[91分] 动态 OG 测试标题 — Fathom');
    expect(html).toContain('property="og:type" content="article"');
    expect(html).toContain('https://radar.manbangbang.com/items/736');

    // Transient DB failure should gracefully return unmodified SPA HTML with HTTP 200
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const fallbackRes = await app.fetch(
        new Request('https://radar.manbangbang.com/items/736'),
        { ...env, DB: createFailingD1('simulated DB timeout') }
      );
      expect(fallbackRes.status).toBe(200);
      expect(await fallbackRes.text()).toBe(SAMPLE_INDEX_HTML);
    } finally {
      warnSpy.mockRestore();
    }

    // Non-integer item ID returns real HTTP 404 with noindex, follow and nav links without DB query
    const failingEnv = { ...env, DB: createFailingD1('DB must not be queried for invalid item id') };
    const invalidIdRes = await app.fetch(
      new Request('https://radar.manbangbang.com/items/not-an-id'),
      failingEnv
    );
    expect(invalidIdRes.status).toBe(404);
    expect(invalidIdRes.headers.get('Cache-Control')).toBe('no-store');
    const invalidHtml = await invalidIdRes.text();
    expect(invalidHtml).toContain('<meta name="robots" content="noindex, follow" />');
    expect(invalidHtml).toContain('<title>404 — 未找到该信号 · Fathom</title>');
    expect(invalidHtml).toContain('<a href="/">实时信号雷达</a>');
    expect(invalidHtml).toContain('<a href="/digest">每日简报</a>');
    expect(invalidHtml).toContain('<a href="/sources">信源目录</a>');
  });
});
