import { createHash } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { app, LEGACY_ITEM_REDIRECTS } from '../src/index';
import { resolveCachePolicy } from '../src/lib/edgeCache';
import {
  injectItemOgTags,
  queryItemForOg,
  queryItemResonanceForSeo,
  queryRelatedItemsForSeo,
  type ItemOgRecord,
} from '../src/og';
import {
  buildLlmsTxt,
  buildSitemapXml,
  injectDigestSeoHtml,
  injectHomeSeoHtml,
  injectNotFoundSeoHtml,
  injectSourcesSeoHtml,
  injectWeeklySeoHtml,
  isDefaultHomeSeoRequest,
  queryHomeSeoItems,
  querySitemapItems,
  safeJsonLd,
  SITEMAP_FALLBACK_MAX_ITEMS,
  SITEMAP_FALLBACK_MIN_SCORE,
  SITEMAP_MAX_ITEMS,
  SITEMAP_MIN_SCORE,
  type DigestSeoEntry,
  type HomeSeoData,
  type SourceSeoEntry,
} from '../src/seo';
import type { ItemCard, WeeklyTopResponse, WorkerEnv } from '../src/types';
import { closeAllTestD1, createFailingD1, createTestD1, insertRow } from './helpers/d1Harness';

function createCountingD1(db: D1Database): { db: D1Database; getCount: () => number; reset: () => void } {
  let count = 0;
  const wrapped = {
    prepare(query: string) {
      count++;
      return db.prepare(query);
    },
    batch(statements: D1PreparedStatement[]) {
      return db.batch(statements);
    },
    exec(query: string) {
      return db.exec(query);
    },
  } as unknown as D1Database;
  return { db: wrapped, getCount: () => count, reset: () => { count = 0; } };
}

async function seedSeoItem(
  db: D1Database,
  item: {
    id: number;
    title: string;
    sourceId?: number;
    sourceName?: string;
    packCode?: string;
    canonicalUrl?: string;
    rawSummary?: string;
    metadata?: Record<string, unknown>;
    publishedAt?: string;
    analysisId?: number;
    oneLiner?: string;
    titleZh?: string | null;
    titleEn?: string | null;
    summaryZh?: string | null;
    summaryEn?: string | null;
    highlightsZh?: string[];
    highlightsEn?: string[];
    highlightsJson?: string[];
    tagsJson?: string[];
    verdict?: string;
    score?: number | null;
    fitScenarios?: string;
  }
): Promise<void> {
  const sourceId = item.sourceId ?? 1;
  const packCode = item.packCode ?? 'ai_agent';
  const nowIso = new Date().toISOString();
  await insertRow(db, 'sources', {
    id: sourceId,
    pack_code: packCode,
    source_type: 'rss',
    name: item.sourceName ?? 'Test Source',
    endpoint: `https://source-${sourceId}.example/feed`,
    config_json: {},
    fetch_interval_min: 60,
    enabled: 1,
  }).catch(async () => {
    // 已存在同 id source 时忽略
  });
  const publishedAt = item.publishedAt ?? nowIso;
  await insertRow(db, 'items', {
    id: item.id,
    source_id: sourceId,
    canonical_url: item.canonicalUrl ?? `https://example.com/item-${item.id}`,
    content_type: 'article',
    provenance: 'community',
    title: item.title,
    author: 'tester',
    raw_summary: item.rawSummary ?? `Raw summary ${item.id}`,
    raw_content: '',
    metadata_json: item.metadata ?? {},
    status: 'analyzed',
    published_at: publishedAt,
    fetched_at: publishedAt,
  });
  if (item.score !== null) {
    await insertRow(db, 'item_analyses', {
      id: item.analysisId ?? item.id * 10,
      item_id: item.id,
      one_liner: item.oneLiner ?? `One liner ${item.id}`,
      title_zh: item.titleZh ?? null,
      title_en: item.titleEn ?? null,
      summary_zh: item.summaryZh ?? null,
      summary_en: item.summaryEn ?? null,
      highlights_zh_json: item.highlightsZh ?? [],
      highlights_en_json: item.highlightsEn ?? [],
      verdict: item.verdict ?? 'must_read',
      score: item.score ?? 85,
      highlights_json: item.highlightsJson ?? [],
      fit_scenarios: item.fitScenarios ?? '',
      tags_json: item.tagsJson ?? [],
      security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
      model_name: 'test-model',
      analyzed_at: publishedAt,
    });
  }
}

const SAMPLE_INDEX_HTML = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <title>Fathom — AI 工程与开发者信号雷达 · 双语验货与精选 RSS</title>
    <meta name="robots" content="index, follow, max-image-preview:large" />
    <meta
      name="description"
      content="免费、无广告的 AI 工程与开发者信号雷达"
    />
    <link rel="canonical" href="https://radar.manbangbang.com/" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="https://radar.manbangbang.com/" />
    <meta property="og:title" content="Fathom — AI 工程与开发者信号雷达" />
    <meta property="og:description" content="默认描述" />
    <meta name="twitter:title" content="Fathom — AI 工程与开发者信号雷达" />
    <meta name="twitter:description" content="默认描述" />
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite","name":"Fathom","url":"https://radar.manbangbang.com/"}</script>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>`;

function extractJsonLdBlocks(html: string): Record<string, unknown>[] {
  const regex = /<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  const blocks: Record<string, unknown>[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    blocks.push(JSON.parse(match[1]) as Record<string, unknown>);
  }
  return blocks;
}

function createMockEdgeCache() {
  const store = new Map<string, Response>();
  const match = vi.fn(async (req: RequestInfo | URL) => {
    const key = typeof req === 'string' ? req : req instanceof URL ? req.toString() : req.url;
    const hit = store.get(key);
    return hit ? hit.clone() : undefined;
  });
  const put = vi.fn(async (req: RequestInfo | URL, res: Response) => {
    const key = typeof req === 'string' ? req : req instanceof URL ? req.toString() : req.url;
    store.set(key, res.clone());
  });
  return { store, match, put, cache: { match, put } as unknown as Cache };
}

function makeSampleWeeklyCard(id: number, overrides: Partial<ItemCard> = {}): ItemCard {
  return {
    id,
    sourceId: 1,
    sourceName: 'GitHub Agent Radar',
    packCode: 'ai_agent',
    canonicalUrl: `https://github.com/acme/repo-${id}`,
    contentType: 'repo',
    provenance: 'github_radar',
    title: `acme/repo-${id}: Open Source AI Engine`,
    titleZh: `开源 AI 引擎 #${id}`,
    titleEn: `Open Source AI Engine #${id}`,
    summaryZh: `这是第 ${id} 条高分 AI 工程信号的大白话中文摘要。`,
    summaryEn: `Plain-language English summary for signal #${id}.`,
    highlightsZh: ['核心亮点一', '核心亮点二'],
    highlightsEn: ['Highlight one', 'Highlight two'],
    author: 'acme',
    rawSummary: 'Raw summary',
    metadata: {},
    status: 'analyzed',
    publishedAt: '2026-12-14T10:00:00.000Z',
    fetchedAt: '2026-12-14T10:05:00.000Z',
    analysis: {
      oneLiner: `One liner #${id}`,
      titleZh: `开源 AI 引擎 #${id}`,
      titleEn: `Open Source AI Engine #${id}`,
      summaryZh: `这是第 ${id} 条高分 AI 工程信号的大白话中文摘要。`,
      summaryEn: `Plain-language English summary for signal #${id}.`,
      highlightsZh: ['核心亮点一', '核心亮点二'],
      highlightsEn: ['Highlight one', 'Highlight two'],
      verdict: 'must_read',
      score: 90 - id,
      highlights: ['Highlight one'],
      fitScenarios: 'AI engineers',
      tags: ['agent', 'mcp'],
      securityReport: { risk_level: 'low', has_skill_md: false, findings: [] },
      modelName: 'deepseek-chat',
      analyzedAt: '2026-12-14T10:10:00.000Z',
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

describe('SEO upgrade: dynamic /sitemap.xml, JSON-LD, semantic pre-render for /items/:id and /weekly', () => {
  const originalCachesDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'caches');

  afterEach(() => {
    vi.restoreAllMocks();
    closeAllTestD1();
    if (originalCachesDescriptor) {
      Object.defineProperty(globalThis, 'caches', originalCachesDescriptor);
    } else {
      delete (globalThis as Record<string, unknown>).caches;
    }
  });

  describe('dynamic /sitemap.xml', () => {
    it('builds valid standards-compliant XML with core routes, item priorities, lastmod, and XML escaping', () => {
      const xml = buildSitemapXml(
        [
          { id: 736, updatedAt: '2026-12-15T08:00:00.000Z', score: 92 },
          { id: 735, updatedAt: '2026-12-14T12:30:00.000Z', score: 74 },
          { id: 736, updatedAt: '2026-12-13T00:00:00.000Z', score: 85 }, // duplicate ID ignored
        ],
        'https://radar.manbangbang.com/?a=1&b=2'
      );

      expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
      expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
      expect(xml).toContain('&amp;b=2');

      const parser = new XMLParser({ parseTagValue: false });
      const parsed = parser.parse(xml) as {
        urlset: { url: Array<{ loc: string; lastmod?: string; changefreq: string; priority: string }> };
      };
      const urls = parsed.urlset.url;
      expect(urls).toHaveLength(7); // 5 core routes + 2 unique items

      expect(urls[0].changefreq).toBe('hourly');
      expect(urls[0].priority).toBe('1.0');
      expect(urls[0].lastmod).toBe('2026-12-15T08:00:00.000Z');

      expect(urls[1].loc).toContain('/weekly');
      expect(urls[1].changefreq).toBe('daily');
      expect(urls[1].priority).toBe('0.9');
      expect(urls[1].lastmod).toBe('2026-12-15T08:00:00.000Z');

      expect(urls[2].loc).toContain('/models');
      expect(urls[2].changefreq).toBe('weekly');
      expect(urls[2].priority).toBe('0.9');
      expect(urls[2].lastmod).toBe('2026-12-18T00:00:00.000Z');

      expect(urls[3].loc).toContain('/digest');
      expect(urls[3].changefreq).toBe('daily');
      expect(urls[3].priority).toBe('0.8');

      expect(urls[4].loc).toContain('/sources');
      expect(urls[4].changefreq).toBe('weekly');
      expect(urls[4].priority).toBe('0.6');
      expect(urls[4].lastmod).toBeUndefined();

      expect(urls[5].loc).toContain('/items/736');
      expect(urls[5].priority).toBe('0.8');
      expect(urls[5].changefreq).toBe('weekly');

      expect(urls[6].loc).toContain('/items/735');
      expect(urls[6].priority).toBe('0.7');
    });

    it('queries non-skip items with score >= 75 and non-empty summary up to 100 and serves edge-cached GET /sitemap.xml', async () => {
      expect(resolveCachePolicy('/sitemap.xml')).toEqual({
        maxAge: 600,
        sMaxAge: 3600,
        swr: 7200,
      });

      const mockCache = createMockEdgeCache();
      Object.defineProperty(globalThis, 'caches', {
        configurable: true,
        value: { default: mockCache.cache },
      });

      const { db } = createTestD1({ seedSources: false });
      for (let idx = 0; idx < 22; idx++) {
        await seedSeoItem(db, {
          id: 822 - idx,
          title: `Signal ${822 - idx}`,
          titleZh: `信号 #${822 - idx}`,
          summaryZh: `摘要 #${822 - idx}`,
          summaryEn: `Summary #${822 - idx}`,
          score: 95 - Math.floor(idx / 2),
          publishedAt: '2026-12-15T09:00:00.000Z',
        });
      }
      const counting = createCountingD1(db);

      const env: WorkerEnv = {
        ASSETS: { fetch: vi.fn() } as unknown as Fetcher,
        FATHOM_FRONTEND_BASE_URL: 'https://radar.manbangbang.com',
        DB: counting.db,
      };

      const res1 = await app.fetch(new Request('https://radar.manbangbang.com/sitemap.xml'), env);
      expect(res1.status).toBe(200);
      expect(res1.headers.get('Content-Type')).toBe('application/xml; charset=utf-8');
      expect(res1.headers.get('Cache-Control')).toBe('no-store');
      expect(res1.headers.get('X-Fathom-Cache')).toBe('MISS');
      expect(res1.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res1.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');

      const xml = await res1.text();
      expect(xml).toContain('<loc>https://radar.manbangbang.com/</loc>');
      expect(xml).toContain('<loc>https://radar.manbangbang.com/weekly</loc>');
      expect(xml).toContain('<loc>https://radar.manbangbang.com/models</loc>');
      expect(xml).toContain('<loc>https://radar.manbangbang.com/digest</loc>');
      expect(xml).toContain('<loc>https://radar.manbangbang.com/sources</loc>');
      expect(xml).toContain('<loc>https://radar.manbangbang.com/items/822</loc>');
      const callsAfterMiss = counting.getCount();
      expect(callsAfterMiss).toBeGreaterThan(0);

      // 再次请求只查询版本，并保留安全响应头
      const res2 = await app.fetch(new Request('https://radar.manbangbang.com/sitemap.xml'), env);
      expect(res2.status).toBe(200);
      expect(res2.headers.get('X-Fathom-Cache')).toBe('HIT');
      expect(res2.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res2.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
      expect(counting.getCount()).toBe(callsAfterMiss + 1);

      const items = await querySitemapItems(db, 9999);
      expect(items).toHaveLength(22);
      expect(items[0].id).toBe(822);
    });

    it('gracefully degrades sitemap to score >= 70 capped at 30 when fewer than 20 items meet score >= 75', async () => {
      const { db } = createTestD1({ seedSources: false });
      for (let idx = 0; idx < 8; idx++) {
        await seedSeoItem(db, {
          id: 900 - idx,
          title: `High ${900 - idx}`,
          score: 88 - idx,
          publishedAt: '2026-12-15T09:00:00.000Z',
          summaryZh: '高分摘要',
        });
      }
      for (let idx = 0; idx < 30; idx++) {
        await seedSeoItem(db, {
          id: 700 - idx,
          title: `Low ${700 - idx}`,
          score: 74 - (idx % 5),
          publishedAt: '2026-12-14T09:00:00.000Z',
          summaryZh: '兜底摘要',
        });
      }

      const items = await querySitemapItems(db);
      expect(items).toHaveLength(30);
      expect(new Set(items.map((entry) => entry.id)).size).toBe(30);
      expect(items.slice(0, 8).map((entry) => entry.id)).toEqual([
        900, 899, 898, 897, 896, 895, 894, 893,
      ]);
      expect(items[8].id).toBe(700);
    });
  });

  describe('旧文章网页的精确跳转', () => {
    const origin = 'https://radar.manbangbang.com';
    const assets = { fetch: async () => new Response(SAMPLE_INDEX_HTML) } as unknown as Fetcher;
    const url = 'https://example.com/原文?b=2&a=1';
    const digest44 = Uint8Array.from(Buffer.from(
      '4fab33da78714cc20d4d123fce384cd72a33a76d263d67cd14414a13e7cb4e74', 'hex'
    )).buffer;

    it('仅核准的 50 组旧号、目标和原文指纹可以单跳，目标不能再是旧号', async () => {
      const entries = [...LEGACY_ITEM_REDIRECTS];
      expect(entries).toHaveLength(50);
      const manifest = entries.map(([from, [to, hash]]) => `${from},${to},${hash}`).join('|');
      expect(createHash('sha256').update(manifest).digest('hex')).toBe(
        '3f2ed531774f4876f3d9490f5c1edc21d81b344b305ddadb7c3141e4a7b3bfc5'
      );

      const { db } = createTestD1({ seedSources: false });
      const digest = vi.spyOn(crypto.subtle, 'digest');
      for (const [from, [to, hash]] of entries) {
        expect(LEGACY_ITEM_REDIRECTS.has(to)).toBe(false);
        await seedSeoItem(db, { id: to, title: `目标文章 ${to}` });
        digest.mockResolvedValueOnce(Uint8Array.from(Buffer.from(hash, 'hex')).buffer);
        const res = await app.fetch(new Request(`${origin}/items/${from}`), { DB: db, ASSETS: assets });
        expect(res.status, String(from)).toBe(301);
        expect(res.headers.get('Location')).toBe(`/items/${to}`);
      }
    });

    it('旧号 2474 的 GET 和 HEAD 只跳到本站 44，不沿用查询参数或缓存跳转', async () => {
      const { db } = createTestD1({ seedSources: false });
      const rawUrl = ` ${url} `;
      await seedSeoItem(db, { id: 44, title: '当前文章', canonicalUrl: rawUrl });
      const env = { DB: db, ASSETS: assets };
      const cache = createMockEdgeCache();
      Object.defineProperty(globalThis, 'caches', { configurable: true, value: { default: cache.cache } });
      // 用本地示例地址模拟已核准的原文指纹，确保保留原始空格和查询参数顺序。
      const digest = vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(digest44);
      for (const method of ['GET', 'HEAD']) {
        const res = await app.fetch(new Request(`${origin}/items/2474?next=//evil.example`, { method }), env);
        expect(res.status).toBe(301);
        expect(res.headers.get('Location')).toBe('/items/44');
        expect(res.headers.get('Cache-Control')).toBe('no-store');
        expect(res.headers.get('X-Fathom-Cache')).toBe('BYPASS');
        expect(await res.text()).toBe('');
      }
      expect(digest).toHaveBeenCalledWith('SHA-256', new TextEncoder().encode(rawUrl));
      expect(cache.match).not.toHaveBeenCalled();
      expect(cache.put).not.toHaveBeenCalled();
      const signedIn = await app.fetch(new Request(`${origin}/items/2474`, {
        headers: { Cookie: 'fathom_session=test' },
      }), env);
      expect(signedIn.status).toBe(301);
      expect(signedIn.headers.get('Cache-Control')).toBe('private, no-store');
      expect(signedIn.headers.get('Vary')).toBe('Authorization, Cookie');
      const target = await app.fetch(new Request(`${origin}/items/44`), env);
      expect(target.status).toBe(200);
      expect(target.headers.get('X-Fathom-Cache')).toBe('MISS');
      expect(await target.text()).toContain(`rel="canonical" href="${origin}/items/44"`);
      const cached = await app.fetch(new Request(`${origin}/items/44`), env);
      expect(cached.headers.get('X-Fathom-Cache')).toBe('HIT');
    });

    it('旧号重新占用时展示原记录，即使原记录被过滤也不能跳走', async () => {
      const { db, adapter } = createTestD1({ seedSources: false });
      const env = { DB: db, ASSETS: assets };
      await seedSeoItem(db, { id: 44, title: '目标文章', canonicalUrl: url });
      await seedSeoItem(db, { id: 2474, title: '原编号的文章' });
      const digest = vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(digest44);
      const res = await app.fetch(new Request(`${origin}/items/2474`), env);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain(`rel="canonical" href="${origin}/items/2474"`);
      adapter.rawDb.exec("UPDATE item_analyses SET verdict = 'skip' WHERE item_id = 2474");
      const hidden = await app.fetch(new Request(`${origin}/items/2474`), env);
      expect(hidden.status).toBe(404);
      expect(hidden.headers.has('Location')).toBe(false);
      expect(digest).not.toHaveBeenCalled();
    });

    it('目标缺失、没有分析、被过滤或原文指纹不符均保留 404', async () => {
      const { db, adapter } = createTestD1({ seedSources: false });
      const env = { DB: db, ASSETS: assets };
      const digest = vi.spyOn(crypto.subtle, 'digest');
      const expectMissing = async () => {
        const res = await app.fetch(new Request(`${origin}/items/2474`), env);
        expect(res.status).toBe(404);
        expect(res.headers.has('Location')).toBe(false);
        expect(res.headers.get('Cache-Control')).toBe('no-store');
        expect(await res.text()).toContain('noindex, follow');
      };
      await expectMissing();
      await seedSeoItem(db, { id: 44, title: '另一篇文章', canonicalUrl: url, score: null });
      await expectMissing();
      await insertRow(db, 'item_analyses', { item_id: 44, one_liner: '已过滤', verdict: ' sKiP ' });
      await expectMissing();
      expect(digest).not.toHaveBeenCalled();
      adapter.rawDb.exec("UPDATE item_analyses SET verdict = 'skim' WHERE item_id = 44");
      await expectMissing();
      expect(digest).toHaveBeenCalledOnce();
    });

    it('数据库出错时沿用原网页降级，不按静态编号跳转', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const res = await app.fetch(new Request(`${origin}/items/2474`), {
        DB: createFailingD1(), ASSETS: assets,
      });
      expect(res.status).toBe(200);
      expect(res.headers.has('Location')).toBe(false);
      expect(res.headers.get('X-Fathom-Cache')).toBe('BYPASS');
      expect(await res.text()).toBe(SAMPLE_INDEX_HTML);
    });

    it('其他编号、非精确路径、API 和写请求不走映射，无关网页不多查库', async () => {
      const { db } = createTestD1({ seedSources: false });
      await seedSeoItem(db, { id: 44, title: '目标文章', canonicalUrl: url });
      const counting = createCountingD1(db);
      const env = { DB: counting.db, ASSETS: assets };
      const digest = vi.spyOn(crypto.subtle, 'digest');
      for (const path of ['/items/2473', '/items/24740', '/items/02474', '/items/%32474', '/items/2474%20']) {
        counting.reset();
        const res = await app.fetch(new Request(origin + path), env);
        expect(res.status, path).toBe(404);
        expect(counting.getCount()).toBeLessThanOrEqual(1);
      }
      const api = await app.fetch(new Request(`${origin}/api/items/2474`), env);
      expect(api.status).toBe(404);
      expect(await api.json()).toMatchObject({ error: 'NOT_FOUND' });
      const post = await app.fetch(new Request(`${origin}/items/2474`, { method: 'POST' }), env);
      expect(post.headers.has('Location')).toBe(false);
      const note = await app.fetch(new Request(`${origin}/api/items/2474/note`, { method: 'PUT' }), env);
      expect(note.status).toBe(401);
      expect(digest).not.toHaveBeenCalled();
    });
  });

  describe('/items/:id TechArticle JSON-LD & semantic pre-render', () => {
    it('injects valid TechArticle JSON-LD and semantic <article> inside #root', () => {
      const item: ItemOgRecord = {
        id: 736,
        title: 'Production Agent Evals',
        author: 'Jane Doe',
        canonicalUrl: 'https://www.anthropic.com/engineering/agent-evals',
        publishedAt: '2026-12-14T08:00:00.000Z',
        sourceName: 'Anthropic Engineering',
        titleZh: '生产级 Agent 评测指南',
        titleEn: 'Production Agent Evals Guide',
        summaryZh: '系统拆解多轮 Agent 评测体系、上下文预算与失败回放策略。',
        summaryEn: 'A practical guide to production agent evaluations.',
        oneLiner: 'Practical evals guide.',
        highlightsZh: ['多轮评测基准', '失败轨迹自动回放', '上下文预算约束', '第四条应被截断'],
        highlightsEn: ['Multi-turn evals'],
        tags: ['agent', 'evals', 'llm'],
        score: 92,
      };

      const html = injectItemOgTags(SAMPLE_INDEX_HTML, item, 'https://radar.manbangbang.com');

      expect(html).toContain('<title>[92分] 生产级 Agent 评测指南 — Fathom</title>');
      expect(html).toContain('<link rel="canonical" href="https://radar.manbangbang.com/items/736" />');
      expect(html).toContain('<meta property="og:type" content="article" />');

      const jsonLdBlocks = extractJsonLdBlocks(html);
      const articleLd = jsonLdBlocks.find((b) => b['@type'] === 'TechArticle');
      expect(articleLd).toBeDefined();
      expect(articleLd).toMatchObject({
        '@context': 'https://schema.org',
        '@type': 'TechArticle',
        headline: '生产级 Agent 评测指南',
        alternativeHeadline: 'Production Agent Evals',
        url: 'https://radar.manbangbang.com/items/736',
        mainEntityOfPage: 'https://radar.manbangbang.com/items/736',
        isBasedOn: 'https://www.anthropic.com/engineering/agent-evals',
        datePublished: '2026-12-14T08:00:00.000Z',
        author: { '@type': 'Person', name: 'Jane Doe' },
        publisher: { '@type': 'Organization', name: 'Fathom', url: 'https://radar.manbangbang.com' },
        keywords: ['agent', 'evals', 'llm'],
      });

      // Semantic HTML inside #root
      expect(html).toContain('<div id="root"><article');
      expect(html).toContain('<h1>生产级 Agent 评测指南</h1>');
      expect(html).toContain('Anthropic Engineering · AI 评分 92/100');
      expect(html).toContain('系统拆解多轮 Agent 评测体系、上下文预算与失败回放策略。');
      expect(html).toContain('A practical guide to production agent evaluations.');
      expect(html).toContain('<li>多轮评测基准</li><li>失败轨迹自动回放</li><li>上下文预算约束</li>');
      expect(html).not.toContain('第四条应被截断');
      expect(html).toContain(
        '<a href="https://www.anthropic.com/engineering/agent-evals" rel="noopener noreferrer">查看原文</a>'
      );
      expect(html).toContain('<a href="/weekly">本周必读 Top 10</a>');
    });

    it('prevents </script> injection in JSON-LD and rejects javascript: canonical URLs', () => {
      const dangerous: ItemOgRecord = {
        id: 737,
        title: 'XSS </script><script>alert(1)</script> $&',
        author: null,
        canonicalUrl: 'javascript:alert(1)',
        publishedAt: null,
        sourceName: 'HN <img onerror=alert(1)>',
        titleZh: '安全测试 </script><script>evil()</script>',
        summaryZh: '摘要含 </script> 标签与 $1 符号',
        summaryEn: null,
        oneLiner: null,
        highlightsZh: ['要点 </script> 测试'],
        tags: ['security</script>'],
        score: 80,
      };

      const rawSerialized = safeJsonLd({ text: '</script>' });
      expect(rawSerialized).not.toContain('</script>');
      expect(rawSerialized).toContain('\\u003c/script\\u003e');
      expect(JSON.parse(rawSerialized)).toEqual({ text: '</script>' });

      const html = injectItemOgTags(SAMPLE_INDEX_HTML, dangerous, 'https://radar.manbangbang.com');
      expect(html).not.toContain('<script>evil()</script>');
      expect(html).not.toContain('javascript:alert(1)');

      const blocks = extractJsonLdBlocks(html);
      const articleLd = blocks.find((b) => b['@type'] === 'TechArticle');
      expect(articleLd).toBeDefined();
      expect(articleLd?.headline).toBe('安全测试 </script><script>evil()</script>');
      expect(articleLd?.isBasedOn).toBeUndefined();
    });

    it('enriches /items/:id SSR with prominent fitScenarios, bilingual highlights, topics, resonance, related internal links, and strict XSS escaping', () => {
      const item: ItemOgRecord = {
        id: 736,
        title: 'Production Agent Evals',
        author: 'Jane Doe',
        canonicalUrl: 'https://www.anthropic.com/engineering/agent-evals',
        packCode: 'ai_agent',
        publishedAt: '2026-12-14T08:00:00.000Z',
        sourceName: 'Anthropic Engineering',
        titleZh: '生产级 Agent 评测指南',
        titleEn: 'Production Agent Evals Guide',
        summaryZh: '系统拆解多轮 Agent 评测体系、上下文预算与失败回放策略。',
        summaryEn: 'A practical guide to production agent evaluations.',
        oneLiner: 'Practical evals guide.',
        fitScenarios: '适合需要构建稳定多轮 Agent 工作流并排查幻觉回归的工程团队 <script>alert(1)</script>。',
        highlightsZh: ['多轮评测基准', '失败轨迹自动回放', '上下文预算约束'],
        highlightsEn: ['Multi-turn benchmarks', 'Automatic failure replay', 'Context budget guards'],
        tags: ['agent', 'evals', 'LLM'],
        topics: ['llm', 'harness', '<b>topic</b>'],
        resonance: {
          count: 3,
          sources: ['Anthropic Engineering', 'Hacker News', 'Lobsters <img onerror=x>'],
        },
        relatedItems: [
          { id: 736, title: 'Self should be ignored', score: 99 },
          { id: 801, title: 'Eval Harness', titleZh: '评测脚手架 <script>bad()</script>', sourceName: 'HN', score: 91 },
          { id: 801, title: 'Duplicate 801', titleZh: '重复项', sourceName: 'HN', score: 85 },
          { id: 802, title: 'Context Budgeting', titleZh: '上下文预算实践', sourceName: 'OpenAI Blog', score: 88 },
          { id: 803, title: 'MCP Tracing', titleZh: 'MCP 链路追踪', sourceName: 'GitHub', score: 84 },
        ],
        score: 92,
      };

      const html = injectItemOgTags(SAMPLE_INDEX_HTML, item, 'https://radar.manbangbang.com');
      expect(html).toContain('<h2>能用来干嘛 · 适用场景</h2>');
      expect(html).toContain('适合需要构建稳定多轮 Agent 工作流并排查幻觉回归的工程团队 &lt;script&gt;alert(1)&lt;/script&gt;。');
      expect(html).not.toContain('<script>alert(1)</script>');
      expect(html).not.toContain('<script>bad()</script>');
      expect(html).not.toContain('<img onerror=x>');

      // Prominent fitScenarios appears before key highlights
      expect(html.indexOf('能用来干嘛 · 适用场景')).toBeLessThan(html.indexOf('核心要点'));

      // Bilingual highlights
      expect(html).toContain('<h3>Key Takeaways</h3>');
      expect(html).toContain('<li>Multi-turn benchmarks</li><li>Automatic failure replay</li><li>Context budget guards</li>');

      // Multi-source resonance
      expect(html).toContain('<h2>多源共振</h2>');
      expect(html).toContain('该信号已在 3 个信源同步出现：Anthropic Engineering、Hacker News、Lobsters &lt;img onerror=x&gt;。');

      // Tags & topics merged and case-insensitively deduped in HTML and JSON-LD
      expect(html).toContain('#agent · #evals · #LLM · #harness · #&lt;b&gt;topic&lt;/b&gt;');
      const blocks = extractJsonLdBlocks(html);
      const articleLd = blocks.find((b) => b['@type'] === 'TechArticle');
      expect(articleLd?.keywords).toEqual(['agent', 'evals', 'LLM', 'harness', '<b>topic</b>']);

      // Related high-score internal links (self excluded, duplicate 801 removed)
      expect(html).toContain('<h2>相关高分信号（AI 智能体与技能）</h2>');
      expect(html).toContain('<a href="/items/801">评测脚手架 &lt;script&gt;bad()&lt;/script&gt;</a>（AI 评分 91/100 · 来源：HN）');
      expect(html).toContain('<a href="/items/802">上下文预算实践</a>（AI 评分 88/100 · 来源：OpenAI Blog）');
      expect(html).toContain('<a href="/items/803">MCP 链路追踪</a>（AI 评分 84/100 · 来源：GitHub）');
      expect(html).not.toContain('Self should be ignored');
      expect(html).not.toContain('重复项');

      // Core channel nav links & copy guardrails
      expect(html).toContain('<a href="/">实时信号雷达</a>');
      expect(html).toContain('<a href="/weekly">本周必读 Top 10</a>');
      expect(html).toContain('<a href="/models">新模型速览</a>');
      expect(html).toContain('<a href="/digest">每日简报</a>');
      expect(html).toContain('<a href="/sources">信源目录</a>');
      expect(html).not.toContain('开源');
      expect(html.toLowerCase()).not.toContain('ljbclannad');
    });

    it('maps expanded columns, excludes skip items, and queries related items & resonance cleanly', async () => {
      const { db } = createTestD1({ seedSources: false });
      await insertRow(db, 'sources', {
        id: 1,
        pack_code: 'ai_agent',
        source_type: 'rss',
        name: 'GitHub',
        endpoint: 'https://github.com/octocat/hello',
        config_json: {},
        fetch_interval_min: 60,
        enabled: 1,
      });
      await insertRow(db, 'sources', {
        id: 2,
        pack_code: 'ai_agent',
        source_type: 'hn',
        name: 'HN',
        endpoint: 'https://news.ycombinator.com',
        config_json: {},
        fetch_interval_min: 60,
        enabled: 1,
      });
      await insertRow(db, 'sources', {
        id: 3,
        pack_code: 'ai_agent',
        source_type: 'rss',
        name: 'GH',
        endpoint: 'https://github.com/related',
        config_json: {},
        fetch_interval_min: 60,
        enabled: 1,
      });
      await insertRow(db, 'sources', {
        id: 4,
        pack_code: 'ai_agent',
        source_type: 'hn',
        name: 'Hacker News',
        endpoint: 'https://news.ycombinator.com/item',
        config_json: {},
        fetch_interval_min: 60,
        enabled: 1,
      });

      await insertRow(db, 'items', {
        id: 736,
        source_id: 1,
        canonical_url: 'https://github.com/octocat/hello',
        content_type: 'repo',
        provenance: 'github_radar',
        title: 'Raw Title',
        author: 'octocat',
        raw_summary: 'Raw summary',
        metadata_json: { topics: ['mcp', 'agent'] },
        status: 'analyzed',
        published_at: '2026-12-14T10:00:00.000Z',
        fetched_at: '2026-12-14T10:05:00.000Z',
      });
      await insertRow(db, 'item_analyses', {
        id: 7360,
        item_id: 736,
        one_liner: 'One liner',
        title_zh: '中文标题',
        title_en: 'English Title',
        summary_zh: '中文摘要',
        summary_en: 'English summary',
        highlights_zh_json: ['要点1', '要点2'],
        highlights_en_json: ['Point 1'],
        verdict: 'must_read',
        score: 89,
        highlights_json: ['Legacy point'],
        fit_scenarios: '适合 AI 开发者',
        tags_json: ['ai', 'agent'],
        security_report_json: {},
        model_name: 'test-model',
        analyzed_at: '2026-12-14T10:10:00.000Z',
      });

      for (const [id, title, titleZh, sourceId, score] of [
        [801, 'Rel 1', '相关 #1', 2, 90],
        [802, 'Rel 2', '相关 #2', 3, 84],
      ] as const) {
        await insertRow(db, 'items', {
          id,
          source_id: sourceId,
          canonical_url: `https://example.com/related-${id}`,
          title,
          metadata_json: {},
          status: 'analyzed',
          published_at: '2026-12-14T09:00:00.000Z',
          fetched_at: '2026-12-14T09:00:00.000Z',
        });
        await insertRow(db, 'item_analyses', {
          id: id * 10,
          item_id: id,
          one_liner: title,
          title_zh: titleZh,
          verdict: 'must_read',
          score,
          highlights_json: [],
          tags_json: [],
          security_report_json: {},
          model_name: 'test-model',
          analyzed_at: '2026-12-14T09:00:00.000Z',
        });
      }

      // Discussion sibling whose eventKey resolves to the same GitHub repo
      await insertRow(db, 'items', {
        id: 740,
        source_id: 4,
        canonical_url: 'https://news.ycombinator.com/item?id=12345',
        title: 'Discussion on HN',
        metadata_json: { external_url: 'https://github.com/octocat/hello' },
        status: 'analyzed',
        published_at: '2026-12-13T10:00:00.000Z',
        fetched_at: '2026-12-13T10:00:00.000Z',
      });
      await insertRow(db, 'item_analyses', {
        item_id: 740,
        one_liner: 'Discussion',
        verdict: 'must_read',
        score: 60,
        highlights_json: [],
        tags_json: [],
        security_report_json: {},
        model_name: 'test-model',
        analyzed_at: '2026-12-13T10:00:00.000Z',
      });
      await insertRow(db, 'items', {
        id: 741,
        source_id: 1,
        canonical_url: 'https://example.com/skip-sibling',
        content_type: 'repo',
        provenance: 'github_radar',
        title: 'Skip sibling',
        metadata_json: {},
        status: 'analyzed',
        published_at: '2026-12-13T11:00:00.000Z',
        fetched_at: '2026-12-13T11:00:00.000Z',
      });
      await insertRow(db, 'item_analyses', {
        item_id: 741,
        one_liner: 'Skip sibling',
        verdict: 'skip',
        score: 20,
        highlights_json: [],
        tags_json: [],
        security_report_json: {},
        model_name: 'test-model',
        analyzed_at: '2026-12-13T11:00:00.000Z',
      });

      await insertRow(db, 'items', {
        id: 750,
        canonical_url: 'https://example.com/skip-og',
        title: 'Skipped',
        metadata_json: {},
        status: 'analyzed',
        published_at: '2026-12-14T10:00:00.000Z',
        fetched_at: '2026-12-14T10:00:00.000Z',
      });
      await insertRow(db, 'item_analyses', {
        item_id: 750,
        one_liner: 'Skipped',
        verdict: 'skip',
        score: 20,
        highlights_json: [],
        tags_json: [],
        security_report_json: {},
        model_name: 'test-model',
        analyzed_at: '2026-12-14T10:00:00.000Z',
      });

      const record = await queryItemForOg(db, 736);
      expect(record).toMatchObject({
        id: 736,
        author: 'octocat',
        canonicalUrl: 'https://github.com/octocat/hello',
        packCode: 'ai_agent',
        fitScenarios: '适合 AI 开发者',
        publishedAt: '2026-12-14T10:00:00.000Z',
        titleEn: 'English Title',
        highlights: ['Legacy point'],
        highlightsZh: ['要点1', '要点2'],
        highlightsEn: ['Point 1'],
        tags: ['ai', 'agent'],
        topics: ['mcp', 'agent'],
        verdict: 'must_read',
        score: 89,
      });

      const related = await queryRelatedItemsForSeo(db, 736, 'ai_agent');
      expect(related).toEqual([
        { id: 801, title: 'Rel 1', titleZh: '相关 #1', sourceName: 'HN', score: 90 },
        { id: 802, title: 'Rel 2', titleZh: '相关 #2', sourceName: 'GH', score: 84 },
      ]);

      const resonance = await queryItemResonanceForSeo(db, record!);
      expect(resonance).toEqual({
        count: 2,
        sources: ['GitHub', 'Hacker News'],
      });
      // Related items with score below 70 should not leak into resonance siblings
      expect(await queryItemForOg(db, 750)).toBeNull();
    });

    it('推荐先取同包，再按评分、有效时间和编号补足，排除自己、低分和跳过的文章', async () => {
      const { db, adapter } = createTestD1({ seedSources: false });
      for (const [id, sourceId, score] of [
        [1, 1, 100], [2, 1, 70], [3, 1, 69], [4, 2, 98], [5, 2, 98],
        [6, 2, 98], [7, 2, 99], [8, 2, 100], [9, 1, 80],
      ]) {
        await seedSeoItem(db, {
          id, title: '文章' + id, score, sourceId,
          packCode: sourceId === 1 ? 'ai_agent' : 'other',
          publishedAt: id === 4 ? '2026-12-04T00:00:00.000Z' : '2026-12-01T00:00:00.000Z',
          verdict: id === 8 ? 'SKIP' : 'skim',
        });
      }
      adapter.rawDb.exec(`UPDATE items SET published_at = NULL WHERE id = 4;
        UPDATE items SET source_id = NULL, metadata_json = '{"pack_code":"AI_AGENT"}' WHERE id = 9;`);
      const related = await queryRelatedItemsForSeo(db, 1, 'ai_agent');
      expect(related.map(r => r.id)).toEqual([9, 2, 7, 4, 6]);
      expect((await queryRelatedItemsForSeo(db, 7, 'other', 2)).map(r => r.id)).toEqual([4, 6]);
    });

    it('详情网页和接口均核实事件与 ±14 天边界，保留元数据匹配，过滤近似事件及跳过项', async () => {
      const { db, adapter } = createTestD1({ seedSources: false });
      const repo = 'https://github.com/example/one_two';
      for (const [id, date] of [[1, 15], [2, 1], [3, 29], [4, 30], [5, 16], [6, 17]]) {
        await seedSeoItem(db, {
          id, sourceId: id, title: '文章' + id, sourceName: '来源' + id, score: 65,
          canonicalUrl: id === 1 ? repo : 'https://news.ycombinator.com/item?id=' + id,
          metadata: id === 1 ? {} : { external_url: id === 5 ? repo + '-other' : repo },
          publishedAt: `2026-12-${String(date).padStart(2, '0')}T12:00:00.000Z`,
          verdict: id === 6 ? 'skip' : 'skim',
        });
      }
      adapter.rawDb.exec('UPDATE items SET published_at = NULL WHERE id IN (1, 3)');
      const record = await queryItemForOg(db, 1);
      expect(await queryItemResonanceForSeo(db, record!)).toEqual({
        count: 3, sources: ['来源1', '来源3', '来源2'],
      });
      const response = await app.fetch(new Request('https://local.test/api/items/1'), { DB: db } as WorkerEnv);
      const detail = await response.json<ItemCard>();
      expect(detail.relatedSignals.map(r => r.id)).toEqual([3, 2]);
      expect(detail.resonanceCount).toBe(3);
      expect(detail.analysis?.score).toBe(71);
    });

    it('injects robots noindex, follow whether base HTML already has a robots meta or not', () => {
      const htmlWithRobots = injectNotFoundSeoHtml(SAMPLE_INDEX_HTML, 'invalid_id');
      expect(htmlWithRobots).toContain('<meta name="robots" content="noindex, follow" />');
      expect(htmlWithRobots).not.toContain('index, follow, max-image-preview:large');
      expect(htmlWithRobots).not.toContain('rel="canonical"');
      expect(htmlWithRobots).toContain('<title>404 — 未找到该信号 · Fathom</title>');
      expect(htmlWithRobots).toContain('<a href="/">实时信号雷达</a>');
      expect(htmlWithRobots).toContain('<a href="/weekly">本周必读 Top 10</a>');
      expect(htmlWithRobots).toContain('<a href="/models">新模型速览</a>');
      expect(htmlWithRobots).toContain('<a href="/digest">每日简报</a>');
      expect(htmlWithRobots).toContain('<a href="/sources">信源目录</a>');

      const htmlWithoutRobots =
        '<!doctype html><html><head><title>Fathom</title></head><body><div id="root"></div></body></html>';
      const injected = injectNotFoundSeoHtml(htmlWithoutRobots, 'not_found');
      expect(injected).toContain('<meta name="robots" content="noindex, follow" />');
      expect(injected).toContain('<h1>404 — 未找到该信号</h1>');
    });

    it('caches GET /items/:id HTML with asset-hash versioning (MISS -> HIT), returns real 404 for missing/skip items, preserves 4 security headers, busts on asset change, and bypasses auth', async () => {
      const mockCache = createMockEdgeCache();
      Object.defineProperty(globalThis, 'caches', {
        configurable: true,
        value: { default: mockCache.cache },
      });

      const v1Html = SAMPLE_INDEX_HTML.replace('/src/main.tsx', '/assets/index-BUNDLEV1.js');
      const v2Html = SAMPLE_INDEX_HTML.replace('/src/main.tsx', '/assets/index-BUNDLEV2.js');

      const assetsFetch = vi.fn(async () => {
        return new Response(v1Html, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8', ETag: '"deploy-v1"' },
        });
      });

      const { db } = createTestD1({ seedSources: false });
      await insertRow(db, 'sources', {
        id: 1,
        pack_code: 'ai_agent',
        source_type: 'rss',
        name: 'Anthropic Engineering',
        endpoint: 'https://www.anthropic.com/engineering/rss.xml',
        config_json: {},
        fetch_interval_min: 60,
        enabled: 1,
      });
      await insertRow(db, 'sources', {
        id: 2,
        pack_code: 'ai_agent',
        source_type: 'hn',
        name: 'HN',
        endpoint: 'https://news.ycombinator.com',
        config_json: {},
        fetch_interval_min: 60,
        enabled: 1,
      });
      await insertRow(db, 'items', {
        id: 736,
        source_id: 1,
        canonical_url: 'https://www.anthropic.com/engineering/agent-evals',
        content_type: 'article',
        provenance: 'official',
        title: 'Production Agent Evals',
        author: 'Anthropic',
        raw_summary: 'Production agent evals.',
        metadata_json: {},
        status: 'analyzed',
        published_at: '2026-12-14T08:00:00.000Z',
        fetched_at: '2026-12-14T08:05:00.000Z',
      });
      await insertRow(db, 'item_analyses', {
        id: 7360,
        item_id: 736,
        one_liner: 'Practical evals.',
        title_zh: '生产级 Agent 评测指南',
        title_en: 'Production Agent Evals',
        summary_zh: '系统拆解多轮 Agent 评测体系。',
        summary_en: 'Practical production agent evals.',
        highlights_zh_json: ['多轮评测'],
        highlights_en_json: ['Multi-turn evals'],
        verdict: 'must_read',
        score: 92,
        highlights_json: [],
        fit_scenarios: '适合 Agent 工程团队评估回归。',
        tags_json: ['agent', 'evals'],
        security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
        model_name: 'test-model',
        analyzed_at: '2026-12-14T08:10:00.000Z',
      });
      await insertRow(db, 'items', {
        id: 801,
        source_id: 2,
        canonical_url: 'https://example.com/related-801',
        title: 'Related Signal',
        metadata_json: {},
        status: 'analyzed',
        published_at: '2026-12-14T07:00:00.000Z',
        fetched_at: '2026-12-14T07:00:00.000Z',
      });
      await insertRow(db, 'item_analyses', {
        item_id: 801,
        one_liner: 'Related',
        title_zh: '同分类相关信号',
        verdict: 'must_read',
        score: 86,
        highlights_json: [],
        tags_json: [],
        security_report_json: {},
        model_name: 'test-model',
        analyzed_at: '2026-12-14T07:10:00.000Z',
      });
      await insertRow(db, 'items', {
        id: 888888,
        canonical_url: 'https://example.com/hidden-skip',
        title: 'Hidden Skip Item',
        metadata_json: {},
        status: 'analyzed',
        published_at: '2026-12-14T07:00:00.000Z',
        fetched_at: '2026-12-14T07:00:00.000Z',
      });
      await insertRow(db, 'item_analyses', {
        item_id: 888888,
        one_liner: 'Skip',
        verdict: 'skip',
        score: 25,
        highlights_json: [],
        tags_json: [],
        security_report_json: {},
        model_name: 'test-model',
        analyzed_at: '2026-12-14T07:10:00.000Z',
      });
      const counting = createCountingD1(db);

      const env: WorkerEnv = {
        ASSETS: { fetch: assetsFetch } as unknown as Fetcher,
        FATHOM_FRONTEND_BASE_URL: 'https://radar.manbangbang.com',
        DB: counting.db,
      };

      const assertAllSecurityHeaders = (res: Response) => {
        expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
        expect(res.headers.get('X-Frame-Options')).toBe('DENY');
        expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
        expect(res.headers.get('Permissions-Policy')).toBe(
          'camera=(), microphone=(), geolocation=()'
        );
      };

      // 1. 首次匿名请求回源，保留四项安全响应头并写入边缘缓存
      const res1 = await app.fetch(new Request('https://radar.manbangbang.com/items/736'), env);
      expect(res1.status).toBe(200);
      expect(res1.headers.get('X-Fathom-Cache')).toBe('MISS');
      expect(res1.headers.get('Cache-Control')).toBe('no-store');
      expect(res1.headers.get('Vary')).toBe('Authorization, Cookie');
      assertAllSecurityHeaders(res1);
      const html1 = await res1.text();
      expect(html1).toContain('[92分] 生产级 Agent 评测指南 — Fathom');
      expect(html1).toContain('能用来干嘛 · 适用场景');
      expect(html1).toContain('<a href="/items/801">同分类相关信号</a>');
      expect(html1).toContain('/assets/index-BUNDLEV1.js');
      const queriesAfterFirst = counting.getCount();
      expect(queriesAfterFirst).toBeGreaterThanOrEqual(3); // item lookup + related items + resonance lookup
      expect(mockCache.put).toHaveBeenCalledTimes(2);
      expect([...mockCache.store.keys()].map(key => new URL(key).pathname).sort())
        .toEqual(['/.fathom/related-v1', '/items/736']);

      // 2. 命中时只查询版本，保留四项安全响应头
      const res2 = await app.fetch(new Request('https://radar.manbangbang.com/items/736'), env);
      expect(res2.status).toBe(200);
      expect(res2.headers.get('X-Fathom-Cache')).toBe('HIT');
      expect(res2.headers.get('Cache-Control')).toBe('no-store');
      assertAllSecurityHeaders(res2);
      expect(await res2.text()).toBe(html1);
      expect(counting.getCount()).toBe(queriesAfterFirst + 1);

      // 3. Redeploy with new SPA index.html asset hash -> automatically invalidates cache (MISS) & serves v2 bundle
      assetsFetch.mockImplementationOnce(async () => {
        return new Response(v2Html, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8', ETag: '"deploy-v2"' },
        });
      });
      const res3 = await app.fetch(new Request('https://radar.manbangbang.com/items/736'), env);
      expect(res3.status).toBe(200);
      expect(res3.headers.get('X-Fathom-Cache')).toBe('MISS');
      assertAllSecurityHeaders(res3);
      const html3 = await res3.text();
      expect(html3).toContain('/assets/index-BUNDLEV2.js');
      expect(counting.getCount()).toBeGreaterThan(queriesAfterFirst);

      // 4. Non-existent item ID -> real HTTP 404 with noindex, follow + semantic nav links, no-store, never cached
      const putCountBeforeMissing = mockCache.put.mock.calls.length;
      const missingRes = await app.fetch(
        new Request('https://radar.manbangbang.com/items/999999'),
        env
      );
      expect(missingRes.status).toBe(404);
      expect(missingRes.headers.get('X-Fathom-Cache')).toBe('BYPASS');
      expect(missingRes.headers.get('Cache-Control')).toBe('no-store');
      assertAllSecurityHeaders(missingRes);
      const missingHtml = await missingRes.text();
      expect(missingHtml).toContain('<meta name="robots" content="noindex, follow" />');
      expect(missingHtml).toContain('<title>404 — 未找到该信号 · Fathom</title>');
      expect(missingHtml).not.toContain('rel="canonical"');
      expect(missingHtml).toContain('<a href="/">实时信号雷达</a>');
      expect(missingHtml).toContain('<a href="/weekly">本周必读 Top 10</a>');
      expect(missingHtml).toContain('<a href="/models">新模型速览</a>');
      expect(missingHtml).toContain('<a href="/digest">每日简报</a>');
      expect(missingHtml).toContain('<a href="/sources">信源目录</a>');
      expect(mockCache.put).toHaveBeenCalledTimes(putCountBeforeMissing);

      // 4b. Skip-verdict item -> also real HTTP 404 with noindex, follow and never cached
      const skipRes = await app.fetch(
        new Request('https://radar.manbangbang.com/items/888888'),
        env
      );
      expect(skipRes.status).toBe(404);
      expect(skipRes.headers.get('Cache-Control')).toBe('no-store');
      const skipHtml = await skipRes.text();
      expect(skipHtml).toContain('<meta name="robots" content="noindex, follow" />');
      expect(skipHtml).toContain('<a href="/digest">每日简报</a>');
      expect(mockCache.put).toHaveBeenCalledTimes(putCountBeforeMissing);

      // 5. Authenticated request bypasses edge cache cleanly
      const authRes = await app.fetch(
        new Request('https://radar.manbangbang.com/items/736', {
          headers: { Cookie: 'fathom_session=secret-token' },
        }),
        env
      );
      expect(authRes.status).toBe(200);
      expect(authRes.headers.get('X-Fathom-Cache')).toBe('BYPASS');
      expect(authRes.headers.get('Cache-Control')).toBe('private, no-store');
      assertAllSecurityHeaders(authRes);
      expect(mockCache.put).toHaveBeenCalledTimes(putCountBeforeMissing);
    });
  });

  describe('/weekly ItemList JSON-LD & semantic pre-render', () => {
    it('injects Weekly Top 10 title, canonical, ItemList JSON-LD, and semantic <ol> links', () => {
      const weekly: WeeklyTopResponse = {
        days: 7,
        limit: 10,
        pack: null,
        weekStart: '2026-12-08T00:00:00.000Z',
        weekEnd: '2026-12-15T00:00:00.000Z',
        generatedAt: '2026-12-15T00:00:00.000Z',
        totalSignals: 240,
        mustReadCount: 18,
        analyzedCount: 220,
        packBreakdown: [{ packCode: 'ai_agent', count: 120 }],
        items: [makeSampleWeeklyCard(1), makeSampleWeeklyCard(2)],
      };

      const html = injectWeeklySeoHtml(SAMPLE_INDEX_HTML, weekly, 'https://radar.manbangbang.com');

      expect(html).toContain(
        '<title>本周必读 Top 10（12.08–12.15）— Fathom AI 工程与开发者信号雷达</title>'
      );
      expect(html).toContain('<link rel="canonical" href="https://radar.manbangbang.com/weekly" />');
      expect(html).toContain('<meta property="og:url" content="https://radar.manbangbang.com/weekly" />');

      const blocks = extractJsonLdBlocks(html);
      const itemList = blocks.find((b) => b['@type'] === 'ItemList') as {
        numberOfItems: number;
        itemListElement: Array<{ position: number; name: string; url: string }>;
      };
      expect(itemList).toBeDefined();
      expect(itemList.numberOfItems).toBe(2);
      expect(itemList.itemListElement).toEqual([
        {
          '@type': 'ListItem',
          position: 1,
          name: '开源 AI 引擎 #1',
          url: 'https://radar.manbangbang.com/items/1',
        },
        {
          '@type': 'ListItem',
          position: 2,
          name: '开源 AI 引擎 #2',
          url: 'https://radar.manbangbang.com/items/2',
        },
      ]);

      expect(html).toContain('<div id="root"><main');
      expect(html).toContain('<h1>本周 AI 工程必读 Top 10</h1>');
      expect(html).toContain('<ol>');
      expect(html).toContain('<a href="/items/1">开源 AI 引擎 #1</a>');
      expect(html).toContain('<a href="/items/2">开源 AI 引擎 #2</a>');
      expect(html).toContain('这是第 1 条高分 AI 工程信号的大白话中文摘要。');
    });

    it('serves edge-cached GET /weekly HTML and falls back gracefully on DB failure', async () => {
      expect(resolveCachePolicy('/weekly')).toEqual({
        maxAge: 300,
        sMaxAge: 3600,
        swr: 7200,
      });

      const mockCache = createMockEdgeCache();
      Object.defineProperty(globalThis, 'caches', {
        configurable: true,
        value: { default: mockCache.cache },
      });

      const assetsFetch = vi.fn(async () => {
        return new Response(SAMPLE_INDEX_HTML, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      });

      const { db } = createTestD1({ seedSources: false });
      await insertRow(db, 'sources', {
        id: 1,
        pack_code: 'ai_agent',
        source_type: 'rss',
        name: 'GitHub',
        endpoint: 'https://github.com/acme/mcp-kit',
        config_json: {},
        fetch_interval_min: 60,
        enabled: 1,
      });
      const recentIso = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
      await insertRow(db, 'items', {
        id: 501,
        source_id: 1,
        canonical_url: 'https://github.com/acme/mcp-kit',
        content_type: 'repo',
        provenance: 'github_radar',
        title: 'acme/mcp-kit',
        author: 'acme',
        raw_summary: 'MCP kit',
        metadata_json: {},
        status: 'analyzed',
        published_at: recentIso,
        fetched_at: recentIso,
      });
      await insertRow(db, 'item_analyses', {
        id: 99,
        item_id: 501,
        one_liner: 'MCP toolkit',
        title_zh: 'MCP 开发套件',
        title_en: 'MCP Toolkit',
        summary_zh: '轻量级 MCP 开发工具箱。',
        summary_en: 'Lightweight MCP toolkit.',
        highlights_zh_json: ['开箱即用'],
        highlights_en_json: ['Ready to use'],
        verdict: 'must_read',
        score: 94,
        highlights_json: ['Ready to use'],
        fit_scenarios: 'Agent builders',
        tags_json: ['mcp'],
        security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
        model_name: 'deepseek-chat',
        analyzed_at: recentIso,
      });
      const counting = createCountingD1(db);

      const env: WorkerEnv = {
        ASSETS: { fetch: assetsFetch } as unknown as Fetcher,
        FATHOM_FRONTEND_BASE_URL: 'https://radar.manbangbang.com',
        DB: counting.db,
      };

      const res1 = await app.fetch(new Request('https://radar.manbangbang.com/weekly'), env);
      expect(res1.status).toBe(200);
      expect(res1.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
      expect(res1.headers.get('Cache-Control')).toBe('no-store');
      expect(res1.headers.get('X-Fathom-Cache')).toBe('MISS');
      const html = await res1.text();
      expect(html).toContain('MCP 开发套件');
      expect(html).toContain('"@type":"ItemList"');
      expect(html).toContain('<a href="/items/501">MCP 开发套件</a>');

      const callCountAfterFirst = counting.getCount();
      const res2 = await app.fetch(new Request('https://radar.manbangbang.com/weekly'), env);
      expect(res2.status).toBe(200);
      expect(res2.headers.get('X-Fathom-Cache')).toBe('HIT');
      expect(counting.getCount()).toBe(callCountAfterFirst + 1);

      // Redeploy with a new asset bundle hash automatically busts /weekly edge cache
      assetsFetch.mockImplementationOnce(async () => {
        return new Response(
          SAMPLE_INDEX_HTML.replace('/src/main.tsx', '/assets/index-NEWBUNDLE99.js'),
          {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8', ETag: '"new-deploy-v2"' },
          }
        );
      });
      const res3 = await app.fetch(new Request('https://radar.manbangbang.com/weekly'), env);
      expect(res3.status).toBe(200);
      expect(res3.headers.get('X-Fathom-Cache')).toBe('MISS');
      expect(await res3.text()).toContain('/assets/index-NEWBUNDLE99.js');

      // DB failure on a distinct cache key falls back cleanly to plain SPA index.html
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const fallbackRes = await app.fetch(
          new Request('https://radar.manbangbang.com/weekly?pack=ai_engineering'),
          { ...env, DB: createFailingD1('simulated D1 unavailable') }
        );
        expect(fallbackRes.status).toBe(200);
        expect(await fallbackRes.text()).toBe(SAMPLE_INDEX_HTML);
      } finally {
        warnSpy.mockRestore();
      }
    });
  });

  describe('dynamic /llms.txt (llmstxt.org)', () => {
    it('builds valid llmstxt.org Markdown with sanitized single-line bullets and crisp size', () => {
      const md = buildLlmsTxt(
        'https://radar.manbangbang.com/',
        [
          {
            id: 901,
            title: 'Raw Agent\nTitle\t[RFC]',
            titleZh: '生产级 Agent\r\n评测指南\u0000 [v2]',
            summaryZh: '第一行摘要\n第二行摘要\t含控制字符\u0007。',
            summaryEn: 'Line 1 summary\r\nLine 2 summary.',
            score: 94.4,
            sourceName: 'Anthropic\nEngineering',
            canonicalUrl: 'https://www.anthropic.com/engineering/agent-evals',
          },
          {
            id: 902,
            title: 'Unsafe URL Signal',
            titleZh: null,
            summaryZh: null,
            summaryEn: 'English-only concise summary.',
            score: 82,
            sourceName: 'Show HN',
            canonicalUrl: 'javascript:alert(1)',
          },
          {
            id: 901, // duplicate ID ignored
            title: 'Duplicate',
            score: 50,
          },
        ],
        {
          totalSources: 56,
          totalWeeklySignals: 312,
          mustReadWeekly: 24,
        }
      );

      expect(md.startsWith('# Fathom — AI 工程与开发者信号雷达 (AI Engineering & Developer Signal Radar)')).toBe(true);
      expect(md).toContain('\n> Free bilingual (zh-CN / EN) curated AI engineering & developer signal radar tracking 56 first-party AI labs');
      expect(md).toContain('Live Radar Snapshot: 56 active sources · 312 signals tracked in the past 7 days · 24 must-read signals.');
      expect(md).toContain('## Core Pages');
      expect(md).toContain('- [Home Radar Feed (24h Top Signals)](https://radar.manbangbang.com/):');
      expect(md).toContain('- [Weekly Top 10 Must-Read](https://radar.manbangbang.com/weekly):');
      expect(md).toContain('- [新模型速览 / New Models Quick Guide](https://radar.manbangbang.com/models):');
      expect(md).toContain('- [Daily Digest](https://radar.manbangbang.com/digest):');
      expect(md).toContain('- [Sources & OPML](https://radar.manbangbang.com/sources):');
      expect(md).toContain('## Machine-Readable Feeds & Discovery');
      expect(md).toContain('- [Curated RSS 2.0 Feed](https://radar.manbangbang.com/api/feed.xml):');
      expect(md).toContain('- [Dynamic XML Sitemap](https://radar.manbangbang.com/sitemap.xml):');
      expect(md).toContain('- [Curated AI Models JSON API](https://radar.manbangbang.com/api/models):');
      expect(md).toContain('- [Weekly Top 10 JSON API](https://radar.manbangbang.com/api/digests/weekly):');
      expect(md).toContain('- [Public Signal Stream JSON API](https://radar.manbangbang.com/api/items?days=1&excludeSkip=true&limit=20):');
      expect(md).not.toContain('ljbclannad/fathom');
      expect(md).not.toContain('Open-source');
      expect(md).toContain("## This Week's Top 10 Must-Read Signals (Live)");

      const lines = md.split('\n');
      const bullet01 = lines.find((line) => line.startsWith('- [01. '));
      expect(bullet01).toBeDefined();
      expect(bullet01).toContain(
        '- [01. 生产级 Agent 评测指南 (v2) (94/100)](https://radar.manbangbang.com/items/901): 第一行摘要 第二行摘要 含控制字符。 / Line 1 summary Line 2 summary. (Source: Anthropic Engineering | Original: https://www.anthropic.com/engineering/agent-evals)'
      );
      expect(bullet01).not.toMatch(/[\u0000-\u001F\u007F]/);

      const bullet02 = lines.find((line) => line.startsWith('- [02. '));
      expect(bullet02).toBeDefined();
      expect(bullet02).toContain(
        '- [02. Unsafe URL Signal (82/100)](https://radar.manbangbang.com/items/902): English-only concise summary. (Source: Show HN)'
      );
      expect(bullet02).not.toContain('javascript:');

      expect(lines.find((line) => line.startsWith('- [03. '))).toBeUndefined();

      // Empty items fallback still emits valid llmstxt.org sections
      const emptyMd = buildLlmsTxt('https://radar.manbangbang.com', [], {
        totalSources: 0,
        totalWeeklySignals: 0,
        mustReadWeekly: 0,
      });
      expect(emptyMd).toContain('tracking 50+ first-party AI labs');
      expect(emptyMd).toContain("## This Week's Top 10 Must-Read Signals (Live)");
      expect(emptyMd).toContain('- [Browse Weekly Top 10](https://radar.manbangbang.com/weekly):');
    });

    it('serves edge-cached GET /llms.txt (MISS -> HIT) and falls back cleanly with 200 on DB error', async () => {
      expect(resolveCachePolicy('/llms.txt')).toEqual({
        maxAge: 600,
        sMaxAge: 3600,
        swr: 7200,
      });

      const mockCache = createMockEdgeCache();
      Object.defineProperty(globalThis, 'caches', {
        configurable: true,
        value: { default: mockCache.cache },
      });

      const { db } = createTestD1({ seedSources: false });
      for (let idx = 0; idx < 58; idx++) {
        await insertRow(db, 'sources', {
          id: idx + 1,
          pack_code: 'ai_agent',
          source_type: 'rss',
          name: `Source ${idx + 1}`,
          endpoint: `https://source-${idx + 1}.example/feed`,
          config_json: {},
          fetch_interval_min: 60,
          enabled: 1,
        });
      }
      const recentIso = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
      await insertRow(db, 'items', {
        id: 612,
        source_id: 1,
        canonical_url: 'https://github.com/acme/agent-router',
        content_type: 'repo',
        provenance: 'github_radar',
        title: 'acme/agent-router',
        author: 'acme',
        raw_summary: 'Fast agent router',
        metadata_json: {},
        status: 'analyzed',
        published_at: recentIso,
        fetched_at: recentIso,
      });
      await insertRow(db, 'item_analyses', {
        id: 101,
        item_id: 612,
        one_liner: 'Agent router',
        title_zh: '轻量 Agent 路由器',
        title_en: 'Lightweight Agent Router',
        summary_zh: '面向生产环境的低延迟多 Agent 路由框架。',
        summary_en: 'Low-latency multi-agent routing framework for production.',
        highlights_zh_json: ['低延迟'],
        highlights_en_json: ['Low latency'],
        verdict: 'must_read',
        score: 91,
        highlights_json: ['Low latency'],
        fit_scenarios: 'AI engineers',
        tags_json: ['agent'],
        security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
        model_name: 'deepseek-chat',
        analyzed_at: recentIso,
      });
      const counting = createCountingD1(db);

      const env: WorkerEnv = {
        ASSETS: { fetch: vi.fn() } as unknown as Fetcher,
        FATHOM_FRONTEND_BASE_URL: 'https://radar.manbangbang.com',
        DB: counting.db,
      };

      const res1 = await app.fetch(new Request('https://radar.manbangbang.com/llms.txt'), env);
      expect(res1.status).toBe(200);
      expect(res1.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
      expect(res1.headers.get('Cache-Control')).toBe('no-store');
      expect(res1.headers.get('X-Fathom-Cache')).toBe('MISS');
      expect(res1.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res1.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');

      const body1 = await res1.text();
      expect(body1).toContain('# Fathom — AI 工程与开发者信号雷达');
      expect(body1).not.toContain('ljbclannad/fathom');
      expect(body1).toContain('58 active sources');
      expect(body1).toContain('- [01. 轻量 Agent 路由器 (91/100)](https://radar.manbangbang.com/items/612):');
      const callsAfterMiss = counting.getCount();

      // 再次请求只查询版本，并保留安全响应头
      const res2 = await app.fetch(new Request('https://radar.manbangbang.com/llms.txt'), env);
      expect(res2.status).toBe(200);
      expect(res2.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
      expect(res2.headers.get('X-Fathom-Cache')).toBe('HIT');
      expect(res2.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res2.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
      expect(await res2.text()).toBe(body1);
      expect(counting.getCount()).toBe(callsAfterMiss + 1);

      // Transient DB failure on an uncached key still returns HTTP 200 static sections and does not pin in edge cache
      mockCache.store.clear();
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const fallbackRes = await app.fetch(
          new Request('https://radar.manbangbang.com/llms.txt'),
          { ...env, DB: createFailingD1('simulated D1 timeout') }
        );
        expect(fallbackRes.status).toBe(200);
        expect(fallbackRes.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
        expect(fallbackRes.headers.get('X-Fathom-Cache')).toBe('BYPASS');
        expect(mockCache.store.size).toBe(0);

        const fallbackBody = await fallbackRes.text();
        expect(fallbackBody).toContain('# Fathom — AI 工程与开发者信号雷达');
        expect(fallbackBody).toContain('## Core Pages');
        expect(fallbackBody).toContain('## Machine-Readable Feeds & Discovery');
        expect(fallbackBody).toContain("## This Week's Top 10 Must-Read Signals (Live)");
      } finally {
        warnSpy.mockRestore();
      }
    });
  });

  describe('home `/` SSR pre-render, 24h fallback, XSS safety, and edge cache', () => {
    it('classifies default vs non-default homepage query strings cleanly', () => {
      expect(isDefaultHomeSeoRequest('https://radar.manbangbang.com/')).toBe(true);
      expect(
        isDefaultHomeSeoRequest('https://radar.manbangbang.com/?utm_source=hn&utm_medium=social&ref=weekly')
      ).toBe(true);
      expect(isDefaultHomeSeoRequest('https://radar.manbangbang.com/?fbclid=abc123&gclid=xyz')).toBe(true);
      expect(isDefaultHomeSeoRequest('https://radar.manbangbang.com/?q=mcp')).toBe(false);
      expect(isDefaultHomeSeoRequest('https://radar.manbangbang.com/?pack=ai_agent')).toBe(false);
      expect(isDefaultHomeSeoRequest('https://radar.manbangbang.com/?days=7')).toBe(false);
      expect(isDefaultHomeSeoRequest('https://radar.manbangbang.com/?sourceId=12')).toBe(false);
      expect(isDefaultHomeSeoRequest('https://radar.manbangbang.com/?sort=latest')).toBe(false);
      expect(isDefaultHomeSeoRequest('https://radar.manbangbang.com/?tag=agent')).toBe(false);
      expect(isDefaultHomeSeoRequest('https://radar.manbangbang.com/?verdict=must_read')).toBe(false);
    });

    it('preserves existing head meta/WebSite JSON-LD, injects ItemList JSON-LD & semantic pre-render with strict XSS escaping', () => {
      const data: HomeSeoData = {
        windowDays: 1,
        items: [
          {
            id: 901,
            title: 'Production Agent Evals',
            titleZh: '生产级 Agent 评测指南',
            titleEn: 'Production Agent Evals',
            summaryZh: '系统拆解多轮 Agent 评测体系与上下文预算控制。',
            summaryEn: 'A practical guide to production agent evaluations.',
            oneLiner: 'Practical evals guide.',
            rawSummary: null,
            sourceName: 'Anthropic Engineering',
            score: 94,
            publishedAt: '2026-12-19T06:00:00.000Z',
          },
          {
            id: 902,
            title: 'XSS </script><script>alert(1)</script> $&',
            titleZh: '安全测试 <img onerror=alert(1)> </script> $1',
            titleEn: null,
            summaryZh: '含 <b>标签</b> & "引号" 与 </script> 的摘要',
            summaryEn: null,
            oneLiner: null,
            rawSummary: null,
            sourceName: 'HN <script>bad()</script>',
            score: 86,
            publishedAt: '2026-12-19T05:00:00.000Z',
          },
        ],
      };

      const html = injectHomeSeoHtml(SAMPLE_INDEX_HTML, data, 'https://radar.manbangbang.com');

      // Preserves existing <title>, <meta>, canonical, and WebSite JSON-LD
      expect(html).toContain('<title>Fathom — AI 工程与开发者信号雷达 · 双语验货与精选 RSS</title>');
      expect(html).toContain('<link rel="canonical" href="https://radar.manbangbang.com/" />');
      expect(html).toContain('免费、无广告的 AI 工程与开发者信号雷达');

      const blocks = extractJsonLdBlocks(html);
      expect(blocks.find((b) => b['@type'] === 'WebSite')).toBeDefined();
      const itemList = blocks.find((b) => b['@type'] === 'ItemList') as {
        numberOfItems: number;
        url: string;
        itemListElement: Array<{ position: number; name: string; url: string }>;
      };
      expect(itemList).toBeDefined();
      expect(itemList.url).toBe('https://radar.manbangbang.com/');
      expect(itemList.numberOfItems).toBe(2);
      expect(itemList.itemListElement[0]).toEqual({
        '@type': 'ListItem',
        position: 1,
        name: '生产级 Agent 评测指南',
        url: 'https://radar.manbangbang.com/items/901',
      });

      // Semantic HTML inside #root with internal links & item metadata
      expect(html).toContain('<div id="root"><main');
      expect(html).toContain('<h1>Fathom — AI 工程与开发者信号雷达</h1>');
      expect(html).toContain('<h2>近 24 小时高分信号</h2>');
      expect(html).toContain(
        '<a href="/items/901">生产级 Agent 评测指南</a>（AI 评分 94/100 · 来源：Anthropic Engineering）'
      );
      expect(html).toContain('<p>系统拆解多轮 Agent 评测体系与上下文预算控制。</p>');

      // Required site navigation internal links
      expect(html).toContain('<a href="/weekly">本周必读 Top 10</a>');
      expect(html).toContain('<a href="/models">新模型速览</a>');
      expect(html).toContain('<a href="/digest">每日简报</a>');
      expect(html).toContain('<a href="/sources">信源目录</a>');
      expect(html).toContain('<a href="/api/feed.xml">RSS 订阅</a>');

      // XSS escaping & brand compliance
      expect(html).not.toContain('<script>alert(1)</script>');
      expect(html).not.toContain('<script>bad()</script>');
      expect(html).not.toContain('<img onerror=alert(1)>');
      expect(html).toContain('&lt;img onerror=alert(1)&gt; &lt;/script&gt; $1');
      expect(html).toContain('来源：HN &lt;script&gt;bad()&lt;/script&gt;');
      expect(html).toContain('含 &lt;b&gt;标签&lt;/b&gt; &amp; &quot;引号&quot; 与 &lt;/script&gt; 的摘要');
      expect(html).not.toContain('开源');
      expect(html.toLowerCase()).not.toContain('ljbclannad');
    });

    it('uses 1 lean 24h query when 24h has enough signals, and falls back to 7d without duplicates when 24h is sparse', async () => {
      const now = Date.now();
      const recentIso = (hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString();

      // 1. Sufficient 24h items (>= 8) -> single 24h window query
      const fast = createTestD1({ seedSources: false }).db;
      for (let idx = 0; idx < 10; idx++) {
        await seedSeoItem(fast, {
          id: 100 + idx,
          title: `Signal ${100 + idx}`,
          titleZh: `信号 #${100 + idx}`,
          titleEn: `Signal #${100 + idx}`,
          summaryZh: `摘要 #${100 + idx}`,
          summaryEn: `Summary #${100 + idx}`,
          oneLiner: `One liner #${100 + idx}`,
          score: 95 - idx,
          publishedAt: recentIso(2),
        });
      }
      const fastResult = await queryHomeSeoItems(fast, 20);
      expect(fastResult.windowDays).toBe(1);
      expect(fastResult.items).toHaveLength(10);

      // 2. Sparse 24h (2 items) -> falls back to 7d and merges without duplicate IDs
      const fallback = createTestD1({ seedSources: false }).db;
      await seedSeoItem(fallback, {
        id: 201,
        title: 'Signal 201',
        titleZh: '信号 #201',
        titleEn: 'Signal #201',
        summaryZh: '摘要 #201',
        summaryEn: 'Summary #201',
        oneLiner: 'One liner #201',
        score: 92,
        publishedAt: recentIso(2),
      });
      await seedSeoItem(fallback, {
        id: 202,
        title: 'Signal 202',
        titleZh: '信号 #202',
        titleEn: 'Signal #202',
        summaryZh: '摘要 #202',
        summaryEn: 'Summary #202',
        oneLiner: 'One liner #202',
        score: 88,
        publishedAt: recentIso(3),
      });
      for (const [id, score] of [
        [203, 95],
        [204, 90],
        [205, 87],
        [206, 86],
        [207, 85],
        [208, 84],
      ] as const) {
        await seedSeoItem(fallback, {
          id,
          title: `Signal ${id}`,
          titleZh: `信号 #${id}`,
          titleEn: `Signal #${id}`,
          summaryZh: `摘要 #${id}`,
          summaryEn: `Summary #${id}`,
          oneLiner: `One liner #${id}`,
          score,
          publishedAt: recentIso(48),
        });
      }
      const fallbackResult = await queryHomeSeoItems(fallback, 20);
      expect(fallbackResult.windowDays).toBe(7);
      expect(fallbackResult.items.map((item) => item.id)).toEqual([
        201, 202, 203, 204, 205, 206, 207, 208,
      ]);
    });

    it('serves edge-cached GET / HTML (MISS -> HIT including utm params), busts on asset hash change, bypasses filter params/auth, and falls back on DB error', async () => {
      expect(resolveCachePolicy('/')).toEqual({
        maxAge: 300,
        sMaxAge: 1800,
        swr: 3600,
      });

      const mockCache = createMockEdgeCache();
      Object.defineProperty(globalThis, 'caches', {
        configurable: true,
        value: { default: mockCache.cache },
      });

      const v1Html = SAMPLE_INDEX_HTML.replace('/src/main.tsx', '/assets/index-HOMEV1.js');
      const v2Html = SAMPLE_INDEX_HTML.replace('/src/main.tsx', '/assets/index-HOMEV2.js');

      const assetsFetch = vi.fn(async () => {
        return new Response(v1Html, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8', ETag: '"home-v1"' },
        });
      });

      const { db } = createTestD1({ seedSources: false });
      const recentIso = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
      for (let idx = 0; idx < 8; idx++) {
        await seedSeoItem(db, {
          id: 500 + idx,
          title: `Signal ${idx}`,
          sourceName: 'OpenAI Engineering',
          titleZh: `首页高分信号 #${idx + 1}`,
          titleEn: `Top Home Signal #${idx + 1}`,
          summaryZh: `第 ${idx + 1} 条首页预渲染摘要。`,
          summaryEn: `Home SSR summary #${idx + 1}.`,
          oneLiner: `One liner #${idx + 1}`,
          score: 95 - idx,
          publishedAt: recentIso,
        });
      }
      const counting = createCountingD1(db);

      const env: WorkerEnv = {
        ASSETS: { fetch: assetsFetch } as unknown as Fetcher,
        FATHOM_FRONTEND_BASE_URL: 'https://radar.manbangbang.com',
        DB: counting.db,
      };

      // 1. First anonymous GET / -> MISS, injects SSR items & nav links, caches under canonical "/"
      const res1 = await app.fetch(new Request('https://radar.manbangbang.com/'), env);
      expect(res1.status).toBe(200);
      expect(res1.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
      expect(res1.headers.get('X-Fathom-Cache')).toBe('MISS');
      expect(res1.headers.get('Cache-Control')).toBe('no-store');
      expect(res1.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res1.headers.get('X-Frame-Options')).toBe('DENY');
      expect(res1.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
      expect(res1.headers.get('Permissions-Policy')).toBe(
        'camera=(), microphone=(), geolocation=()'
      );
      const html1 = await res1.text();
      expect(html1).toContain('<a href="/items/500">首页高分信号 #1</a>');
      expect(html1).toContain('<a href="/weekly">本周必读 Top 10</a>');
      expect(html1).toContain('<a href="/models">新模型速览</a>');
      expect(html1).toContain('<a href="/digest">每日简报</a>');
      expect(html1).toContain('<a href="/sources">信源目录</a>');
      expect(html1).toContain('<a href="/api/feed.xml">RSS 订阅</a>');
      expect(html1).toContain('/assets/index-HOMEV1.js');
      const callsAfterFirst = counting.getCount();
      expect(callsAfterFirst).toBeGreaterThan(0);

      // 2. 追踪参数不影响命中，只查询版本
      const res2 = await app.fetch(
        new Request('https://radar.manbangbang.com/?utm_source=twitter&ref=launch'),
        env
      );
      expect(res2.status).toBe(200);
      expect(res2.headers.get('X-Fathom-Cache')).toBe('HIT');
      expect(await res2.text()).toBe(html1);
      expect(counting.getCount()).toBe(callsAfterFirst + 1);

      // 3. Filter/search query params (?q=mcp) bypass SSR DB query & return SPA shell cleanly
      const filteredRes = await app.fetch(
        new Request('https://radar.manbangbang.com/?q=mcp'),
        env
      );
      expect(filteredRes.status).toBe(200);
      expect(filteredRes.headers.get('X-Fathom-Cache')).toBe('BYPASS');
      expect(filteredRes.headers.get('X-Frame-Options')).toBe('DENY');
      expect(await filteredRes.text()).toBe(v1Html);
      expect(counting.getCount()).toBe(callsAfterFirst + 1);

      // 4. Authenticated request bypasses edge cache cleanly
      const putCountBeforeAuth = mockCache.put.mock.calls.length;
      const authRes = await app.fetch(
        new Request('https://radar.manbangbang.com/', {
          headers: { Cookie: 'fathom_session=secret-token' },
        }),
        env
      );
      expect(authRes.status).toBe(200);
      expect(authRes.headers.get('X-Fathom-Cache')).toBe('BYPASS');
      expect(authRes.headers.get('Cache-Control')).toBe('private, no-store');
      expect(mockCache.put).toHaveBeenCalledTimes(putCountBeforeAuth);

      // 5. Redeploy with new asset hash busts cache (MISS) & serves v2 bundle
      assetsFetch.mockImplementationOnce(async () => {
        return new Response(v2Html, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8', ETag: '"home-v2"' },
        });
      });
      const res3 = await app.fetch(new Request('https://radar.manbangbang.com/'), env);
      expect(res3.status).toBe(200);
      expect(res3.headers.get('X-Fathom-Cache')).toBe('MISS');
      expect(await res3.text()).toContain('/assets/index-HOMEV2.js');

      // 6. DB failure on uncached key falls back cleanly to plain SPA HTML without caching
      mockCache.store.clear();
      const putCountBeforeErr = mockCache.put.mock.calls.length;
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const fallbackRes = await app.fetch(
          new Request('https://radar.manbangbang.com/'),
          { ...env, DB: createFailingD1('simulated D1 unavailable') }
        );
        expect(fallbackRes.status).toBe(200);
        expect(fallbackRes.headers.get('X-Fathom-Cache')).toBe('BYPASS');
        expect(fallbackRes.headers.get('Cache-Control')).toBe('public, max-age=30');
        expect(await fallbackRes.text()).toBe(v1Html);
        expect(mockCache.put).toHaveBeenCalledTimes(putCountBeforeErr);
      } finally {
        warnSpy.mockRestore();
      }
    });
  });

  describe('/digest and /sources SSR pre-render, JSON-LD, XSS safety, and edge cache', () => {
    it('injects /digest CollectionPage JSON-LD, semantic highlights, canonical, XSS escaping, and handles empty list', () => {
      const digests: DigestSeoEntry[] = [
        {
          id: 12,
          digestDate: '2026-12-22',
          title: 'Fathom Daily Signal Digest — 2026-12-22',
          itemCount: 38,
          mustReadCount: 6,
          topItems: [
            {
              itemId: 901,
              title: 'Raw Agent Evals',
              titleZh: '多轮 Agent 评测实战',
              titleEn: 'Multi-turn Agent Evals',
              sourceName: 'Anthropic Engineering',
              packCode: 'ai_agent',
              verdict: 'must_read',
              score: 93,
              oneLiner: '拆解生产级多轮评测体系。',
            },
            {
              itemId: 902,
              title: 'XSS Title',
              titleZh: '安全测试 <script>alert(1)</script>',
              titleEn: null,
              sourceName: 'HN <img onerror=x>',
              packCode: 'oss_design',
              verdict: 'skim',
              score: 79,
              oneLiner: '含 <b>标签</b> 的摘要。',
            },
          ],
        },
      ];

      const html = injectDigestSeoHtml(SAMPLE_INDEX_HTML, digests, 'https://radar.manbangbang.com');
      expect(html).toContain('<title>每日 AI 信号简报（2026-12-22）— Fathom AI 工程与开发者信号雷达</title>');
      expect(html).toContain('<link rel="canonical" href="https://radar.manbangbang.com/digest" />');
      expect(html).toContain('<h1>每日 AI 信号简报</h1>');
      expect(html).toContain('<a href="/items/901">多轮 Agent 评测实战</a>');
      expect(html).toContain('<a href="/items/902">安全测试 &lt;script&gt;alert(1)&lt;/script&gt;</a>');
      expect(html).toContain('来源：HN &lt;img onerror=x&gt;');
      expect(html).not.toContain('<script>alert(1)</script>');
      expect(html).not.toContain('<img onerror=x>');
      expect(html).toContain('<a href="/">实时信号雷达</a>');
      expect(html).toContain('<a href="/weekly">本周必读 Top 10</a>');
      expect(html).toContain('<a href="/models">新模型速览</a>');
      expect(html).toContain('<a href="/sources">信源目录</a>');
      expect(html).not.toContain('开源');
      expect(html.toLowerCase()).not.toContain('ljbclannad');

      const blocks = extractJsonLdBlocks(html);
      const collection = blocks.find((b) => b['@type'] === 'CollectionPage') as {
        url: string;
        mainEntity: { '@type': string; numberOfItems: number };
      };
      expect(collection).toBeDefined();
      expect(collection.url).toBe('https://radar.manbangbang.com/digest');
      expect(collection.mainEntity['@type']).toBe('ItemList');
      expect(collection.mainEntity.numberOfItems).toBe(2);

      const emptyHtml = injectDigestSeoHtml(SAMPLE_INDEX_HTML, [], 'https://radar.manbangbang.com');
      expect(emptyHtml).toContain('每日简报正在生成');
      expect(emptyHtml).toContain('<link rel="canonical" href="https://radar.manbangbang.com/digest" />');
    });

    it('injects /sources CollectionPage JSON-LD, grouped active sources, canonical, XSS escaping, and zero forbidden copy', () => {
      const sources: SourceSeoEntry[] = [
        {
          id: 1,
          name: 'Anthropic Engineering',
          packCode: 'ai_engineering',
          sourceType: 'rss',
          endpoint: 'https://www.anthropic.com/engineering/rss.xml',
        },
        {
          id: 2,
          name: 'GitHub MCP Radar <script>bad()</script>',
          packCode: 'ai_agent',
          sourceType: 'github_search',
          endpoint: 'javascript:alert(1)',
        },
        {
          id: 3,
          name: 'Show HN Launches',
          packCode: 'oss_design',
          sourceType: 'hn',
          endpoint: 'https://hn.algolia.com/api/v1/search_by_date',
        },
      ];

      const html = injectSourcesSeoHtml(SAMPLE_INDEX_HTML, sources, 'https://radar.manbangbang.com');
      expect(html).toContain('<title>信源目录与精选 RSS — Fathom AI 工程与开发者信号雷达</title>');
      expect(html).toContain('<link rel="canonical" href="https://radar.manbangbang.com/sources" />');
      expect(html).toContain('<h1>信源目录与精选 RSS</h1>');
      expect(html).toContain('AI 智能体与技能（1）');
      expect(html).toContain('AI 工程前沿（1）');
      expect(html).toContain('Show HN 与开发者新品（1）');
      expect(html).toContain('GitHub MCP Radar &lt;script&gt;bad()&lt;/script&gt;（GitHub 雷达）');
      expect(html).not.toContain('<script>bad()</script>');
      expect(html).not.toContain('javascript:alert(1)');
      expect(html).toContain('<a href="/">实时信号雷达</a>');
      expect(html).toContain('<a href="/weekly">本周必读 Top 10</a>');
      expect(html).toContain('<a href="/models">新模型速览</a>');
      expect(html).toContain('<a href="/digest">每日简报</a>');
      expect(html).not.toContain('开源');
      expect(html.toLowerCase()).not.toContain('ljbclannad');

      const blocks = extractJsonLdBlocks(html);
      const collection = blocks.find((b) => b['@type'] === 'CollectionPage') as {
        url: string;
        mainEntity: {
          '@type': string;
          numberOfItems: number;
          itemListElement: Array<{ url: string }>;
        };
      };
      expect(collection).toBeDefined();
      expect(collection.url).toBe('https://radar.manbangbang.com/sources');
      expect(collection.mainEntity.numberOfItems).toBe(3);
      expect(collection.mainEntity.itemListElement[1].url).toBe('https://radar.manbangbang.com/sources');
    });

    it('serves edge-cached GET /digest and GET /sources with asset versioning, auth bypass, and DB error fallback', async () => {
      const mockCache = createMockEdgeCache();
      Object.defineProperty(globalThis, 'caches', {
        configurable: true,
        value: { default: mockCache.cache },
      });

      const v1Html = SAMPLE_INDEX_HTML.replace('/src/main.tsx', '/assets/index-DSV1.js');
      const v2Html = SAMPLE_INDEX_HTML.replace('/src/main.tsx', '/assets/index-DSV2.js');

      const assetsFetch = vi.fn(async () => {
        return new Response(v1Html, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8', ETag: '"ds-v1"' },
        });
      });

      const { db } = createTestD1({ seedSources: false });
      await insertRow(db, 'daily_digests', {
        id: 1,
        digest_date: '2026-12-22',
        title: 'Daily Digest',
        summary_markdown: 'Digest summary',
        item_count: 24,
        must_read_count: 5,
        top_items_json: [
          {
            itemId: 501,
            title: 'Agent Harness Guide',
            titleZh: 'Agent 脚手架实战',
            sourceName: 'GitHub',
            verdict: 'must_read',
            score: 91,
            oneLiner: '高分实战总结。',
          },
        ],
        created_at: '2026-12-22T08:00:00.000Z',
      });
      await insertRow(db, 'sources', {
        id: 10,
        pack_code: 'ai_engineering',
        source_type: 'rss',
        name: 'OpenAI Blog',
        endpoint: 'https://openai.com/blog/rss.xml',
        config_json: {},
        fetch_interval_min: 60,
        enabled: 1,
      });
      const counting = createCountingD1(db);

      const env: WorkerEnv = {
        ASSETS: { fetch: assetsFetch } as unknown as Fetcher,
        FATHOM_FRONTEND_BASE_URL: 'https://radar.manbangbang.com',
        DB: counting.db,
      };

      // /digest: MISS -> HIT (with utm params) -> asset bust MISS -> auth BYPASS
      const d1 = await app.fetch(new Request('https://radar.manbangbang.com/digest'), env);
      expect(d1.status).toBe(200);
      expect(d1.headers.get('X-Fathom-Cache')).toBe('MISS');
      expect(d1.headers.get('Cache-Control')).toBe('no-store');
      expect(d1.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(d1.headers.get('X-Frame-Options')).toBe('DENY');
      const d1Html = await d1.text();
      expect(d1Html).toContain('<a href="/items/501">Agent 脚手架实战</a>');
      expect(d1Html).toContain('<link rel="canonical" href="https://radar.manbangbang.com/digest" />');

      const d2 = await app.fetch(new Request('https://radar.manbangbang.com/digest?utm_source=x'), env);
      expect(d2.status).toBe(200);
      expect(d2.headers.get('X-Fathom-Cache')).toBe('HIT');
      expect(await d2.text()).toBe(d1Html);

      const s1 = await app.fetch(new Request('https://radar.manbangbang.com/sources'), env);
      expect(s1.status).toBe(200);
      expect(s1.headers.get('X-Fathom-Cache')).toBe('MISS');
      expect(s1.headers.get('Cache-Control')).toBe('no-store');
      expect(s1.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
      const s1Html = await s1.text();
      expect(s1Html).toContain('OpenAI Blog（RSS 博客）');
      expect(s1Html).toContain('<link rel="canonical" href="https://radar.manbangbang.com/sources" />');

      const s2 = await app.fetch(new Request('https://radar.manbangbang.com/sources'), env);
      expect(s2.status).toBe(200);
      expect(s2.headers.get('X-Fathom-Cache')).toBe('HIT');
      expect(await s2.text()).toBe(s1Html);

      assetsFetch.mockImplementationOnce(async () => {
        return new Response(v2Html, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8', ETag: '"ds-v2"' },
        });
      });
      const d3 = await app.fetch(new Request('https://radar.manbangbang.com/digest'), env);
      expect(d3.status).toBe(200);
      expect(d3.headers.get('X-Fathom-Cache')).toBe('MISS');
      expect(await d3.text()).toContain('/assets/index-DSV2.js');

      const dAuth = await app.fetch(
        new Request('https://radar.manbangbang.com/digest', {
          headers: { Cookie: 'fathom_session=secret' },
        }),
        env
      );
      expect(dAuth.status).toBe(200);
      expect(dAuth.headers.get('X-Fathom-Cache')).toBe('BYPASS');
      expect(dAuth.headers.get('Cache-Control')).toBe('private, no-store');

      // DB error falls back cleanly to SPA shell with short TTL and does not cache
      mockCache.store.clear();
      const putCountBeforeErr = mockCache.put.mock.calls.length;
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const sErr = await app.fetch(
          new Request('https://radar.manbangbang.com/sources'),
          { ...env, DB: createFailingD1('simulated D1 unavailable') }
        );
        expect(sErr.status).toBe(200);
        expect(sErr.headers.get('X-Fathom-Cache')).toBe('BYPASS');
        expect(sErr.headers.get('Cache-Control')).toBe('public, max-age=30');
        expect(await sErr.text()).toBe(v1Html);
        expect(mockCache.put).toHaveBeenCalledTimes(putCountBeforeErr);
      } finally {
        warnSpy.mockRestore();
      }
    });
  });
});
