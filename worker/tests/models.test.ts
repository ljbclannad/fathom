import { afterEach, describe, expect, it, vi } from 'vitest';
import * as db from '../src/db';
import type { SqlClient } from '../src/db';
import { MODEL_CATALOG, MODEL_CATALOG_UPDATED_AT, queryModelCatalog } from '../src/lib/modelsCatalog';
import { app } from '../src/index';
import { buildCanonicalCacheKey, resolveCachePolicy } from '../src/lib/edgeCache';
import { injectModelsSeoHtml } from '../src/seo';
import type { ModelCatalogItem, ModelCatalogResponse, WorkerEnv } from '../src/types';

function modelItemToDbRow(
  model: ModelCatalogItem,
  index: number,
  source = 'curated',
  updatedAt = `${MODEL_CATALOG_UPDATED_AT}T00:00:00.000Z`
): Record<string, unknown> {
  return {
    slug: model.slug,
    name: model.name,
    vendor: model.vendor,
    vendor_badge: model.vendorBadge,
    vendor_color: model.vendorColor,
    released_at: model.releasedAt,
    is_new: model.isNew,
    category: model.category,
    categories_json: model.categories,
    access_type: model.accessType,
    has_free_tier: model.hasFreeTier,
    pricing_tier: model.pricingTier,
    official_url: model.officialUrl,
    platforms_json: model.platforms,
    related_item_id: model.relatedItemId,
    tagline_zh: model.taglineZh,
    tagline_en: model.taglineEn,
    what_it_does_zh: model.whatItDoesZh,
    what_it_does_en: model.whatItDoesEn,
    highlights_zh_json: model.highlightsZh,
    highlights_en_json: model.highlightsEn,
    how_to_use_zh: model.howToUseZh,
    how_to_use_en: model.howToUseEn,
    price_summary_zh: model.priceSummaryZh,
    price_summary_en: model.priceSummaryEn,
    price_detail_zh: model.priceDetailZh,
    price_detail_en: model.priceDetailEn,
    best_for_zh: model.bestForZh,
    best_for_en: model.bestForEn,
    source,
    sort_order: 101 + index,
    created_at: updatedAt,
    updated_at: updatedAt,
  };
}

function createSeededCatalogSql(): SqlClient {
  const rows = MODEL_CATALOG.map((model, idx) => modelItemToDbRow(model, idx));
  const taggedSql = vi.fn(async (strings: TemplateStringsArray) => {
    const text = strings.join(' ');
    if (text.includes('FROM model_catalog_entries')) {
      return rows;
    }
    if (text.includes('FROM model_catalog_refresh_runs')) {
      return [{ run_date: MODEL_CATALOG_UPDATED_AT }];
    }
    return [];
  });
  return Object.assign(taggedSql, { query: vi.fn(async () => []) }) as unknown as SqlClient;
}

const FORBIDDEN_JARGON: RegExp[] = [
  /\bMoE\b/i,
  /SWE-Bench/i,
  /Context Window/i,
  /\bTTFT\b/i,
  /\bFP8\b/i,
  /PreToolUse/i,
  /Agent Harness/i,
  /\bMCP\b/i,
  /\bSSRF\b/i,
  /API throughput/i,
  /tokens\/sec/i,
  /implicit context caching/i,
  /ljbclannad\/fathom/i,
];

const SAMPLE_INDEX_HTML = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <title>Fathom — AI 工程与开发者信号雷达</title>
    <meta name="description" content="默认描述" />
    <link rel="canonical" href="https://radar.manbangbang.com/" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="https://radar.manbangbang.com/" />
    <meta property="og:title" content="Fathom" />
    <meta property="og:description" content="默认描述" />
    <meta name="twitter:title" content="Fathom" />
    <meta name="twitter:description" content="默认描述" />
    <script type="module" crossorigin src="/assets/index-ABC12345.js"></script>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>`;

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

function extractJsonLdBlocks(html: string): Record<string, unknown>[] {
  const regex = /<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  const blocks: Record<string, unknown>[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    blocks.push(JSON.parse(match[1]) as Record<string, unknown>);
  }
  return blocks;
}

function createTestEnv(assetsFetch?: ReturnType<typeof vi.fn>): WorkerEnv {
  return {
    ASSETS: {
      fetch:
        assetsFetch ??
        vi.fn(async () =>
          new Response(SAMPLE_INDEX_HTML, {
            status: 200,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              ETag: '"etag-v1"',
            },
          })
        ),
    } as unknown as Fetcher,
    DATABASE_URL: 'postgresql://user:pass@localhost/neondb',
    FATHOM_FRONTEND_BASE_URL: 'https://radar.manbangbang.com',
  };
}

describe('Consumer-friendly New Models Quick Guide (/api/models & /models SEO)', () => {
  const originalCachesDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'caches');

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalCachesDescriptor) {
      Object.defineProperty(globalThis, 'caches', originalCachesDescriptor);
    } else {
      delete (globalThis as Record<string, unknown>).caches;
    }
  });

  describe('Curated model catalog & filtering', () => {
    it('contains 12 complete bilingual models with zero geek jargon and consistent category counts', () => {
      const catalog = queryModelCatalog();
      expect(catalog.updatedAt).toBe('2026-12-18');
      expect(catalog.total).toBe(12);
      expect(catalog.newCount).toBe(5);
      expect(catalog.models).toHaveLength(12);
      expect(catalog.categories).toHaveLength(5);

      const slugs = new Set(catalog.models.map((m) => m.slug));
      expect(slugs.size).toBe(12);

      for (const model of catalog.models) {
        expect(model.name.trim().length).toBeGreaterThan(0);
        expect(model.vendor.trim().length).toBeGreaterThan(0);
        expect(model.vendorBadge.trim().length).toBeGreaterThan(0);
        expect(model.vendorColor.trim().length).toBeGreaterThan(0);
        expect(model.releasedAt).toMatch(/^\d{4}-\d{2}$/);
        expect(model.categories).toContain(model.category);
        expect(model.officialUrl).toMatch(/^https:\/\//);
        expect(model.platforms.length).toBeGreaterThan(0);
        expect(model.hasFreeTier).toBe(
          model.pricingTier === 'free' || model.pricingTier === 'freemium'
        );

        expect(model.taglineZh.trim().length).toBeGreaterThan(0);
        expect(model.taglineEn.trim().length).toBeGreaterThan(0);
        expect(model.whatItDoesZh.trim().length).toBeGreaterThan(0);
        expect(model.whatItDoesEn.trim().length).toBeGreaterThan(0);
        expect(model.highlightsZh).toHaveLength(3);
        expect(model.highlightsEn).toHaveLength(3);
        expect(model.howToUseZh.trim().length).toBeGreaterThan(0);
        expect(model.howToUseEn.trim().length).toBeGreaterThan(0);
        expect(model.priceSummaryZh.trim().length).toBeGreaterThan(0);
        expect(model.priceSummaryEn.trim().length).toBeGreaterThan(0);
        expect(model.priceDetailZh.trim().length).toBeGreaterThan(0);
        expect(model.priceDetailEn.trim().length).toBeGreaterThan(0);
        expect(model.bestForZh.trim().length).toBeGreaterThan(0);
        expect(model.bestForEn.trim().length).toBeGreaterThan(0);

        const consumerCopy = [
          model.name,
          model.taglineZh,
          model.taglineEn,
          model.whatItDoesZh,
          model.whatItDoesEn,
          ...model.highlightsZh,
          ...model.highlightsEn,
          model.howToUseZh,
          model.howToUseEn,
          model.priceSummaryZh,
          model.priceSummaryEn,
          model.priceDetailZh,
          model.priceDetailEn,
          model.bestForZh,
          model.bestForEn,
        ].join('\n');

        for (const forbidden of FORBIDDEN_JARGON) {
          expect(consumerCopy, `${model.slug} must not match ${forbidden}`).not.toMatch(forbidden);
        }
      }

      // Every category tab count matches filtering by that category
      for (const cat of catalog.categories) {
        const filtered = queryModelCatalog({ category: cat.code });
        expect(filtered.total).toBe(cat.count);
      }

      // Linked late-2026 Fathom signal IDs match verified entries
      const bySlug = new Map(MODEL_CATALOG.map((m) => [m.slug, m]));
      expect(bySlug.get('gemini-live-duplex-1')?.relatedItemId).toBe(1328);
      expect(bySlug.get('openai-skydive')?.relatedItemId).toBe(1057);
      expect(bySlug.get('qwen-image-2-1')?.relatedItemId).toBe(945);
      expect(bySlug.get('gemini-4-neon')?.relatedItemId).toBe(234);
    });

    it('supports category, access, freeOnly, newOnly, and case-insensitive bilingual q search', () => {
      const directCn = queryModelCatalog({ access: 'direct_cn' });
      expect(directCn.total).toBe(6);
      expect(directCn.models.every((m) => m.accessType === 'direct_cn')).toBe(true);

      const overseas = queryModelCatalog({ access: 'overseas' });
      expect(overseas.total).toBe(6);
      expect(overseas.models.every((m) => m.accessType === 'overseas')).toBe(true);

      const freeOnly = queryModelCatalog({ freeOnly: 'true' });
      expect(freeOnly.total).toBe(11);
      expect(freeOnly.models.some((m) => m.slug === 'openai-skydive')).toBe(false);

      const newOnly = queryModelCatalog({ newOnly: 'true' });
      expect(newOnly.total).toBe(5);
      expect(newOnly.newCount).toBe(5);
      expect(newOnly.models.map((m) => m.slug)).toEqual([
        'gemini-live-duplex-1',
        'openai-skydive',
        'qwen-image-2-1',
        'gemini-4-neon',
        'deepseek',
      ]);

      const voice = queryModelCatalog({ category: 'voice_realtime' });
      expect(voice.models.map((m) => m.slug)).toEqual(['gemini-live-duplex-1', 'doubao']);

      const multiWord = queryModelCatalog({ q: '  Google  语音  ' });
      expect(multiWord.total).toBe(1);
      expect(multiWord.models[0].slug).toBe('gemini-live-duplex-1');

      const englishSearch = queryModelCatalog({ q: 'PDFs' });
      expect(englishSearch.total).toBe(1);
      expect(englishSearch.models[0].slug).toBe('kimi');

      const combined = queryModelCatalog({
        category: 'image_video',
        access: 'direct_cn',
        freeOnly: 'true',
        newOnly: 'true',
        q: '海报',
      });
      expect(combined.total).toBe(1);
      expect(combined.models[0].slug).toBe('qwen-image-2-1');
    });
  });

  describe('GET /api/models HTTP endpoint & edge caching', () => {
    it('serves GET /api/models with Cache-Control, canonical cache key, MISS -> HIT, and auth bypass', async () => {
      expect(resolveCachePolicy('/api/models')).toEqual({
        maxAge: 300,
        sMaxAge: 3600,
        swr: 7200,
      });
      expect(
        resolveCachePolicy('/api/models', new URLSearchParams(`q=${'a'.repeat(81)}`))
      ).toBeNull();

      const key1 = buildCanonicalCacheKey(
        'https://radar.manbangbang.com/api/models?newOnly=true&access=direct_cn&q=  Qwen '
      );
      const key2 = buildCanonicalCacheKey(
        'https://radar.manbangbang.com/api/models?access=direct_cn&q=qwen&newOnly=true'
      );
      expect(key1.url).toBe(key2.url);

      const mockCache = createMockEdgeCache();
      Object.defineProperty(globalThis, 'caches', {
        configurable: true,
        value: { default: mockCache.cache },
      });
      vi.spyOn(db, 'getSql').mockReturnValue(createSeededCatalogSql());

      const env = createTestEnv();

      const res1 = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models?newOnly=true&access=direct_cn'),
        env
      );
      expect(res1.status).toBe(200);
      expect(res1.headers.get('Cache-Control')).toBe(
        'public, max-age=300, s-maxage=3600, stale-while-revalidate=7200'
      );
      expect(res1.headers.get('X-Fathom-Cache')).toBe('MISS');

      const body1 = (await res1.json()) as ModelCatalogResponse;
      expect(body1.total).toBe(2);
      expect(body1.models.map((m) => m.slug)).toEqual(['qwen-image-2-1', 'deepseek']);

      // Reordered query params hit the same canonical edge cache entry
      const res2 = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models?access=direct_cn&newOnly=true'),
        env
      );
      expect(res2.status).toBe(200);
      expect(res2.headers.get('X-Fathom-Cache')).toBe('HIT');
      const body2 = (await res2.json()) as ModelCatalogResponse;
      expect(body2).toEqual(body1);

      // Authenticated requests strictly bypass edge cache
      const authRes = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models?access=direct_cn&newOnly=true', {
          headers: { Authorization: 'Bearer some-token' },
        }),
        env
      );
      expect(authRes.status).toBe(200);
      expect(authRes.headers.get('X-Fathom-Cache')).toBe('BYPASS');
      expect(authRes.headers.get('Cache-Control')).toBe('private, no-store');
    });
  });

  describe('GET /models SEO pre-render, JSON-LD, security headers & asset-hash cache', () => {
    it('injects plain-language title, meta tags, ItemList JSON-LD, and semantic #root HTML', () => {
      const catalog = queryModelCatalog();
      const html = injectModelsSeoHtml(SAMPLE_INDEX_HTML, catalog, 'https://radar.manbangbang.com');

      expect(html).toContain(
        '<title>新模型速览（2026）— 主流 AI 模型能做什么、怎么用、什么价格 · Fathom</title>'
      );
      expect(html).toContain('<link rel="canonical" href="https://radar.manbangbang.com/models" />');
      expect(html).toContain('<meta property="og:url" content="https://radar.manbangbang.com/models" />');
      expect(html).toContain('<div id="root"><main');
      expect(html).toContain('<h1>新模型速览 — 主流 AI 模型大白话指南</h1>');
      expect(html).toContain('Gemini Live &amp; Duplex 1');
      expect(html).toContain('Qwen-Image-2.1');
      expect(html).toContain('国内直连');
      expect(html).toContain('需海外网络');

      for (const forbidden of FORBIDDEN_JARGON) {
        expect(html).not.toMatch(forbidden);
      }

      const jsonLdBlocks = extractJsonLdBlocks(html);
      const itemList = jsonLdBlocks.find((b) => b['@type'] === 'ItemList');
      expect(itemList).toBeDefined();
      expect(itemList).toMatchObject({
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        url: 'https://radar.manbangbang.com/models',
        numberOfItems: 12,
      });
      const elements = itemList?.itemListElement as Array<Record<string, unknown>>;
      expect(elements).toHaveLength(12);
      expect(elements[0]).toMatchObject({
        '@type': 'ListItem',
        position: 1,
        url: 'https://aistudio.google.com/',
      });
    });

    it('serves GET /models with security headers and asset-hash-versioned edge cache (MISS -> HIT -> new bundle MISS)', async () => {
      const mockCache = createMockEdgeCache();
      Object.defineProperty(globalThis, 'caches', {
        configurable: true,
        value: { default: mockCache.cache },
      });
      vi.spyOn(db, 'getSql').mockReturnValue(createSeededCatalogSql());

      const assetsFetch = vi.fn(async () =>
        new Response(SAMPLE_INDEX_HTML, {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            ETag: '"etag-v1"',
          },
        })
      );
      const env = createTestEnv(assetsFetch);

      const res1 = await app.fetch(new Request('https://radar.manbangbang.com/models'), env);
      expect(res1.status).toBe(200);
      expect(res1.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
      expect(res1.headers.get('Cache-Control')).toBe(
        'public, max-age=300, s-maxage=3600, stale-while-revalidate=7200'
      );
      expect(res1.headers.get('X-Fathom-Cache')).toBe('MISS');
      expect(res1.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res1.headers.get('X-Frame-Options')).toBe('DENY');
      expect(res1.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
      expect(res1.headers.get('Permissions-Policy')).toBe(
        'camera=(), microphone=(), geolocation=()'
      );
      const html1 = await res1.text();
      expect(html1).toContain('/assets/index-ABC12345.js');
      expect(html1).toContain('<h1>新模型速览 — 主流 AI 模型大白话指南</h1>');

      // 2nd request hits edge cache and preserves all security headers
      const res2 = await app.fetch(new Request('https://radar.manbangbang.com/models'), env);
      expect(res2.status).toBe(200);
      expect(res2.headers.get('X-Fathom-Cache')).toBe('HIT');
      expect(res2.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res2.headers.get('X-Frame-Options')).toBe('DENY');
      expect(res2.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
      expect(res2.headers.get('Permissions-Policy')).toBe(
        'camera=(), microphone=(), geolocation=()'
      );

      // Redeploy with new bundle ETag/hash invalidates old edge cache key cleanly
      const updatedIndexHtml = SAMPLE_INDEX_HTML.replace(
        '/assets/index-ABC12345.js',
        '/assets/index-NEWBUNDLE99.js'
      );
      assetsFetch.mockImplementationOnce(async () =>
        new Response(updatedIndexHtml, {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            ETag: '"etag-v2"',
          },
        })
      );

      const res3 = await app.fetch(new Request('https://radar.manbangbang.com/models'), env);
      expect(res3.status).toBe(200);
      expect(res3.headers.get('X-Fathom-Cache')).toBe('MISS');
      expect(await res3.text()).toContain('/assets/index-NEWBUNDLE99.js');
    });
  });
});
