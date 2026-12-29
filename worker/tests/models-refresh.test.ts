import { afterEach, describe, expect, it, vi } from 'vitest';
import { signJwt } from '../src/auth';
import * as db from '../src/db';
import type { SqlClient } from '../src/db';
import workerEntry, { app, DAILY_MODELS_REFRESH_CRON, MAIN_FETCH_CRON } from '../src/index';
import {
  computeRollingIsNew,
  MODEL_CATALOG,
  MODEL_CATALOG_UPDATED_AT,
} from '../src/lib/modelsCatalog';
import {
  deduplicateDiscoveryCandidates,
  fetchOpenRouterCandidates,
  runDailyModelsRefresh,
  validateAndSanitizeLlmModel,
  type ModelDiscoveryCandidate,
} from '../src/lib/modelsRefresh';
import { loadModelCatalog } from '../src/lib/modelsStore';
import type { ModelCatalogItem, ModelCatalogResponse, ModelsRefreshRunSummary, WorkerEnv } from '../src/types';

const SAMPLE_INDEX_HTML = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <title>Fathom</title>
    <meta name="description" content="默认描述" />
    <link rel="canonical" href="https://radar.manbangbang.com/" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="https://radar.manbangbang.com/" />
    <meta property="og:title" content="Fathom" />
    <meta property="og:description" content="默认描述" />
    <meta name="twitter:title" content="Fathom" />
    <meta name="twitter:description" content="默认描述" />
    <script type="module" crossorigin src="/assets/index-XYZ98765.js"></script>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>`;

function modelItemToRow(
  model: ModelCatalogItem,
  overrides: Record<string, unknown> = {}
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
    source: 'curated',
    sort_order: 101,
    created_at: `${MODEL_CATALOG_UPDATED_AT}T00:00:00.000Z`,
    updated_at: `${MODEL_CATALOG_UPDATED_AT}T00:00:00.000Z`,
    ...overrides,
  };
}

function makeValidLlmModel(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    slug: 'deepseek-v4',
    name: 'DeepSeek-V4',
    vendor: 'DeepSeek',
    vendorBadge: 'D',
    vendorColor: 'indigo',
    releasedAt: '2026-12',
    category: 'chat',
    categories: ['chat', 'coding'],
    accessType: 'direct_cn',
    pricingTier: 'free',
    officialUrl: 'https://chat.deepseek.com/',
    platforms: ['web', 'mobile', 'api'],
    relatedItemId: 2001,
    taglineZh: '新一代国产推理与编程主力，国内打开网页就能免费用',
    taglineEn: 'Next-gen reasoning and coding assistant free on web and mobile',
    whatItDoesZh: 'DeepSeek 最新主力模型，把复杂推理、长文分析和代码修改速度都提升了一大截。',
    whatItDoesEn: "DeepSeek's newest flagship assistant with faster reasoning, long-doc reading, and coding help.",
    highlightsZh: ['国内网页和手机端直接免费使用', '深度思考更稳更清晰', '写代码和排查报错速度更快'],
    highlightsEn: ['Free to use directly on web and mobile', 'Steadier step-by-step reasoning', 'Faster coding and debugging help'],
    howToUseZh: '打开 chat.deepseek.com 或 DeepSeek App 即可直接免费使用。',
    howToUseEn: 'Open chat.deepseek.com or the DeepSeek app to start for free.',
    priceSummaryZh: '网页与 App 免费 · 接口按量计费',
    priceSummaryEn: 'Free on web & app · Pay-per-use API',
    priceDetailZh: '个人日常对话免费，开发者接口按实际调用量计费。',
    priceDetailEn: 'Free for everyday personal chats; developer API uses metered billing.',
    bestForZh: '需要免费强推理和编程辅助的日常用户与开发者',
    bestForEn: 'Everyday users and developers needing free strong reasoning and coding help',
    ...overrides,
  };
}

function createTestEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ASSETS: {
      fetch: vi.fn(async () =>
        new Response(SAMPLE_INDEX_HTML, {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            ETag: '"etag-models-v1"',
          },
        })
      ),
    } as unknown as Fetcher,
    DATABASE_URL: 'postgresql://user:pass@localhost/neondb',
    FATHOM_AUTH_JWT_SECRET: 'test-jwt-secret-with-at-least-32-chars',
    FATHOM_FRONTEND_BASE_URL: 'https://radar.manbangbang.com',
    FATHOM_LLM_BASE_URL: 'https://api.deepseek.test/v1',
    FATHOM_LLM_MODEL: 'deepseek-chat',
    FATHOM_LLM_API_KEY: 'test-deepseek-secret-key',
    ...overrides,
  };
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

describe('Daily /models automated refresh & Neon persistence', () => {
  const originalCachesDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'caches');

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalCachesDescriptor) {
      Object.defineProperty(globalThis, 'caches', originalCachesDescriptor);
    } else {
      delete (globalThis as Record<string, unknown>).caches;
    }
  });

  describe('Neon auto-seeding, dynamic reads, rolling isNew, and static fallbacks', () => {
    it('auto-seeds all 12 curated models in one query when table is empty and computes rolling isNew & dynamic updatedAt', async () => {
      const storeRows: Record<string, unknown>[] = [];
      let seedInsertCount = 0;

      const taggedSql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join(' ');
        if (text.includes('SELECT COUNT(*)::int AS cnt FROM model_catalog_entries')) {
          return [{ cnt: storeRows.length }];
        }
        if (text.includes('INSERT INTO model_catalog_entries') && text.includes('jsonb_to_recordset')) {
          seedInsertCount++;
          const records = JSON.parse(String(values[0])) as Record<string, unknown>[];
          for (const rec of records) {
            storeRows.push({ ...rec });
          }
          return records.map((r) => ({ slug: r.slug }));
        }
        if (text.includes('SELECT * FROM model_catalog_entries')) {
          return storeRows;
        }
        if (text.includes('FROM model_catalog_refresh_runs')) {
          return [{ run_date: '2026-12-25' }];
        }
        return [];
      });

      const mockSql = Object.assign(taggedSql, { query: vi.fn() }) as unknown as SqlClient;

      // Read at 2026-12-25: 2026-12 and 2026-11 launches remain new; evergreen curated stay false
      const decResult = await loadModelCatalog(createTestEnv(), {}, {
        nowMs: Date.parse('2026-12-25T02:00:00.000Z'),
        sqlOverride: mockSql,
      });
      expect(decResult.fromFallback).toBe(false);
      expect(seedInsertCount).toBe(1);
      expect(decResult.response.total).toBe(12);
      expect(decResult.response.newCount).toBe(5);
      expect(decResult.response.updatedAt).toBe('2026-12-25');
      expect(decResult.response.models.map((m) => m.slug)).toEqual(
        MODEL_CATALOG.map((m) => m.slug)
      );

      // Re-reading at 2027-03-01 rolls 2026-12 and 2026-11 curated launches off to isNew=false
      const marResult = await loadModelCatalog(createTestEnv(), {}, {
        nowMs: Date.parse('2027-03-01T02:00:00.000Z'),
        sqlOverride: mockSql,
      });
      expect(seedInsertCount).toBe(1); // does not re-seed non-empty table
      expect(marResult.response.total).toBe(12);
      expect(marResult.response.newCount).toBe(0);
      expect(marResult.response.models.every((m) => !m.isNew)).toBe(true);

      // Direct unit check on evergreen vs auto-discovered rolling window
      expect(computeRollingIsNew('2026-12', false, 'curated', Date.parse('2026-12-25T00:00:00Z'))).toBe(false);
      expect(computeRollingIsNew('2026-12', true, 'curated', Date.parse('2026-12-25T00:00:00Z'))).toBe(true);
      expect(computeRollingIsNew('2026-11', true, 'auto_item', Date.parse('2026-12-25T00:00:00Z'))).toBe(true);
      expect(computeRollingIsNew('2026-10', true, 'auto_item', Date.parse('2026-12-25T00:00:00Z'))).toBe(false);
    });

    it('creates schema and seeds on undefined-table error (42P01)', async () => {
      let tableExists = false;
      const ddlQueries: string[] = [];
      const rows: Record<string, unknown>[] = [];

      const taggedSql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join(' ');
        if (text.includes('CREATE TABLE IF NOT EXISTS')) {
          ddlQueries.push(text);
          if (text.includes('model_catalog_entries')) tableExists = true;
          return [];
        }
        if (text.includes('SELECT * FROM model_catalog_entries')) {
          if (!tableExists) {
            const err = Object.assign(new Error('relation "model_catalog_entries" does not exist'), {
              code: '42P01',
            });
            throw err;
          }
          return rows;
        }
        if (text.includes('SELECT COUNT(*)::int AS cnt FROM model_catalog_entries')) {
          return [{ cnt: rows.length }];
        }
        if (text.includes('jsonb_to_recordset')) {
          const parsed = JSON.parse(String(values[0])) as Record<string, unknown>[];
          rows.push(...parsed);
          return parsed.map((r) => ({ slug: r.slug }));
        }
        if (text.includes('FROM model_catalog_refresh_runs')) {
          return [];
        }
        return [];
      });

      const mockSql = Object.assign(taggedSql, { query: vi.fn() }) as unknown as SqlClient;
      const res = await loadModelCatalog(createTestEnv(), {}, { sqlOverride: mockSql });

      expect(res.fromFallback).toBe(false);
      expect(ddlQueries.length).toBeGreaterThanOrEqual(2);
      expect(res.response.total).toBe(12);
      expect(res.response.updatedAt).toBe(MODEL_CATALOG_UPDATED_AT);
    });

    it('falls back gracefully to static MODEL_CATALOG with BYPASS cache headers when DATABASE_URL is missing or DB throws', async () => {
      // Missing DATABASE_URL
      const envNoDb = createTestEnv({ DATABASE_URL: '' });
      const apiFallback1 = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models'),
        envNoDb
      );
      expect(apiFallback1.status).toBe(200);
      expect(apiFallback1.headers.get('X-Fathom-Cache')).toBe('BYPASS');
      expect(apiFallback1.headers.get('Cache-Control')).toBe('public, max-age=30');
      const body1 = (await apiFallback1.json()) as ModelCatalogResponse;
      expect(body1.total).toBe(12);
      expect(body1.updatedAt).toBe(MODEL_CATALOG_UPDATED_AT);

      const ssrFallback1 = await app.fetch(
        new Request('https://radar.manbangbang.com/models'),
        envNoDb
      );
      expect(ssrFallback1.status).toBe(200);
      expect(ssrFallback1.headers.get('X-Fathom-Cache')).toBe('BYPASS');
      expect(ssrFallback1.headers.get('Cache-Control')).toBe('public, max-age=30');
      expect(await ssrFallback1.text()).toContain('新模型速览 — 主流 AI 模型大白话指南');

      // Throwing DB connection
      const throwingSql = Object.assign(
        vi.fn(async () => {
          throw new Error('Neon connection timeout');
        }),
        { query: vi.fn() }
      ) as unknown as SqlClient;
      vi.spyOn(db, 'getSql').mockReturnValue(throwingSql);
      vi.spyOn(console, 'warn').mockImplementation(() => {});

      const envWithDb = createTestEnv();
      const apiFallback2 = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models'),
        envWithDb
      );
      expect(apiFallback2.status).toBe(200);
      expect(apiFallback2.headers.get('X-Fathom-Cache')).toBe('BYPASS');
      expect(((await apiFallback2.json()) as ModelCatalogResponse).total).toBe(12);

      const ssrFallback2 = await app.fetch(
        new Request('https://radar.manbangbang.com/models'),
        envWithDb
      );
      expect(ssrFallback2.status).toBe(200);
      expect(ssrFallback2.headers.get('X-Fathom-Cache')).toBe('BYPASS');

      // Static fallback also recomputes rolling isNew badges (expired launches drop off)
      const futureMs = Date.parse('2027-03-01T00:00:00.000Z');
      const noDbFuture = await loadModelCatalog(envNoDb, {}, { nowMs: futureMs });
      expect(noDbFuture.fromFallback).toBe(true);
      expect(noDbFuture.response.newCount).toBe(0);
      expect(noDbFuture.response.models.every((m) => !m.isNew)).toBe(true);

      const dbErrFuture = await loadModelCatalog(envWithDb, {}, {
        nowMs: futureMs,
        sqlOverride: throwingSql,
      });
      expect(dbErrFuture.fromFallback).toBe(true);
      expect(dbErrFuture.response.newCount).toBe(0);
      expect(dbErrFuture.response.models.every((m) => !m.isNew)).toBe(true);
    });
  });

  describe('Incremental discovery, zero-candidate LLM skip, and DeepSeek synthesis', () => {
    it('skips LLM completely when no new candidates exist and records ok run_date so updatedAt stays fresh', async () => {
      const recordedRuns: Record<string, unknown>[] = [];
      const nowMs = Date.parse('2026-12-25T01:10:00.000Z');
      const seededRows = MODEL_CATALOG.map((m, idx) => modelItemToRow(m, { sort_order: 101 + idx }));

      const taggedSql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join(' ');
        if (text.includes('SELECT COUNT(*)::int AS cnt FROM model_catalog_entries')) {
          return [{ cnt: seededRows.length }];
        }
        if (text.includes('SELECT slug, name, related_item_id, source')) {
          return seededRows;
        }
        if (text.includes('FROM items i') && text.includes('INNER JOIN item_analyses')) {
          // Only already-linked item 1328 & a non-launch tutorial item
          return [
            {
              id: 1328,
              title: 'Introducing Gemini Live & Duplex 1',
              canonical_url: 'https://blog.google/gemini-live',
              published_at: '2026-12-20T00:00:00.000Z',
              source_name: 'Google DeepMind',
              score: 92,
            },
            {
              id: 1999,
              title: 'OpenAI Python SDK tutorial: how to build an MCP server wrapper',
              canonical_url: 'https://example.com/tutorial',
              published_at: '2026-12-21T00:00:00.000Z',
              source_name: 'Blog',
              score: 80,
            },
          ];
        }
        if (text.includes('INSERT INTO model_catalog_refresh_runs')) {
          recordedRuns.push({
            runDate: values[0],
            status: values[1],
            discoveredItems: values[2],
            discoveredOpenRouter: values[3],
            deduped: values[4],
            inserted: values[5],
            updated: values[6],
            rejected: values[7],
            llmCalled: values[8],
          });
          return [];
        }
        return [];
      });
      const mockSql = Object.assign(taggedSql, { query: vi.fn() }) as unknown as SqlClient;

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('openrouter.ai/api/v1/models')) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: 'openai/gpt-5:free',
                  name: 'OpenAI: GPT-5 (free)',
                  created: Math.floor(nowMs / 1000) - 86400,
                },
                {
                  id: 'obscure-lab/tiny-model-v1',
                  name: 'Obscure Tiny',
                  created: Math.floor(nowMs / 1000) - 86400,
                },
                {
                  id: 'openai/text-embedding-4',
                  name: 'OpenAI: Embedding 4',
                  created: Math.floor(nowMs / 1000) - 86400,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        throw new Error(`LLM or unexpected external fetch MUST NOT be called: ${url}`);
      });

      const summary = await runDailyModelsRefresh(createTestEnv(), {
        nowMs,
        sqlOverride: mockSql,
      });

      expect(summary.status).toBe('ok');
      expect(summary.llmCalled).toBe(false);
      expect(summary.dedupedCandidates).toBe(0);
      expect(summary.insertedCount).toBe(0);
      expect(summary.updatedAt).toBe('2026-12-25');
      expect(fetchSpy.mock.calls.some((call) => String(call[0]).includes('/chat/completions'))).toBe(false);
      expect(recordedRuns).toHaveLength(1);
      expect(recordedRuns[0]).toMatchObject({
        runDate: '2026-12-25',
        status: 'ok',
        llmCalled: false,
      });
    });

    it('synthesizes new models via 1 mocked DeepSeek call using FATHOM_LLM_*, merges OpenRouter, respects dedup & 5-upsert cap', async () => {
      const nowMs = Date.parse('2026-12-25T01:10:00.000Z');
      const seededRows = MODEL_CATALOG.map((m, idx) => modelItemToRow(m, { sort_order: 101 + idx }));
      const upsertedSlugs: string[] = [];
      const llmRequests: Array<{ url: string; auth: string | null; model: string }> = [];

      const taggedSql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join(' ');
        if (text.includes('SELECT COUNT(*)::int AS cnt FROM model_catalog_entries')) {
          return [{ cnt: seededRows.length }];
        }
        if (text.includes('SELECT slug, name, related_item_id, source')) {
          return seededRows;
        }
        if (text.includes('FROM items i') && text.includes('INNER JOIN item_analyses')) {
          return [
            {
              id: 2001,
              title: 'Introducing DeepSeek-V4',
              canonical_url: 'https://api-docs.deepseek.com/news/v4',
              published_at: '2026-12-24T08:00:00.000Z',
              source_name: 'DeepSeek',
              title_zh: 'DeepSeek 发布 DeepSeek-V4',
              summary_zh: '新一代主力模型上线，推理和写代码能力全面升级。',
              score: 94,
            },
            {
              id: 2002,
              title: 'Announcing Claude 4.5 Sonnet',
              canonical_url: 'https://www.anthropic.com/news/claude-4-5-sonnet',
              published_at: '2026-12-23T08:00:00.000Z',
              source_name: 'Anthropic',
              score: 93,
            },
            {
              // Duplicate of curated gemini-live-duplex-1 by related_item_id
              id: 1328,
              title: 'Introducing Gemini Live & Duplex 1',
              canonical_url: 'https://blog.google/live-dup',
              published_at: '2026-12-22T08:00:00.000Z',
              source_name: 'Google',
              score: 90,
            },
          ];
        }
        if (text.includes('INSERT INTO model_catalog_entries') && !text.includes('jsonb_to_recordset')) {
          upsertedSlugs.push(String(values[0]));
          return [{ slug: values[0] }];
        }
        if (text.includes('INSERT INTO model_catalog_refresh_runs')) {
          return [];
        }
        return [];
      });
      const mockSql = Object.assign(taggedSql, { query: vi.fn() }) as unknown as SqlClient;

      // Return 6 valid models to prove the 5-upsert hard cap
      const sixValidModels = [
        makeValidLlmModel({ slug: 'deepseek-v4', name: 'DeepSeek-V4', relatedItemId: 2001 }),
        makeValidLlmModel({ slug: 'claude-4-5-sonnet', name: 'Claude 4.5 Sonnet', vendor: 'Anthropic', vendorBadge: 'A', vendorColor: 'amber', accessType: 'overseas', pricingTier: 'freemium', officialUrl: 'https://claude.ai/', relatedItemId: 2002 }),
        makeValidLlmModel({ slug: 'mistral-large-3', name: 'Mistral Large 3', vendor: 'Mistral', vendorBadge: 'M', vendorColor: 'orange', accessType: 'overseas', pricingTier: 'freemium', officialUrl: 'https://chat.mistral.ai/', relatedItemId: null }),
        makeValidLlmModel({ slug: 'glm-5-flash', name: 'GLM-5 Flash', vendor: '智谱 AI', vendorBadge: '智', vendorColor: 'blue', accessType: 'direct_cn', pricingTier: 'free', officialUrl: 'https://chatglm.cn/', relatedItemId: null }),
        makeValidLlmModel({ slug: 'minimax-m2', name: 'MiniMax M2', vendor: 'MiniMax', vendorBadge: 'M', vendorColor: 'rose', accessType: 'direct_cn', pricingTier: 'freemium', officialUrl: 'https://hailuoai.com/', relatedItemId: null }),
        makeValidLlmModel({ slug: 'sixth-extra-model', name: 'Sixth Model', vendor: 'Cohere', vendorBadge: 'C', vendorColor: 'teal', accessType: 'overseas', pricingTier: 'paid', officialUrl: 'https://coral.cohere.com/', relatedItemId: null }),
      ];

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('openrouter.ai/api/v1/models')) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: 'deepseek/deepseek-v4',
                  name: 'DeepSeek: DeepSeek-V4',
                  created: Math.floor(nowMs / 1000) - 2 * 86400,
                  description: 'Next-gen flagship model.',
                  pricing: { prompt: '0.0000002', completion: '0.0000008' },
                  architecture: { modality: 'text->text' },
                },
                {
                  id: 'mistralai/mistral-large-3',
                  name: 'Mistral: Mistral Large 3',
                  created: Math.floor(nowMs / 1000) - 3 * 86400,
                  description: 'Mistral flagship model.',
                },
                {
                  id: 'z-ai/glm-5-flash',
                  name: 'Z.ai: GLM-5 Flash',
                  created: Math.floor(nowMs / 1000) - 4 * 86400,
                  description: 'Fast Chinese chat model.',
                },
                {
                  id: 'minimax/minimax-m2',
                  name: 'MiniMax: M2',
                  created: Math.floor(nowMs / 1000) - 5 * 86400,
                  description: 'Multimodal assistant.',
                },
                {
                  id: 'openai/gpt-old',
                  name: 'OpenAI: Old Model',
                  created: Math.floor(nowMs / 1000) - 40 * 86400, // outside 21d window
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/chat/completions')) {
          const headers = new Headers(init?.headers);
          const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
          llmRequests.push({
            url,
            auth: headers.get('Authorization'),
            model: body.model ?? '',
          });
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: JSON.stringify({ models: sixValidModels }) } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        throw new Error(`Unexpected URL: ${url}`);
      });

      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const summary = await runDailyModelsRefresh(createTestEnv(), {
        nowMs,
        sqlOverride: mockSql,
      });

      expect(llmRequests).toEqual([
        {
          url: 'https://api.deepseek.test/v1/chat/completions',
          auth: 'Bearer test-deepseek-secret-key',
          model: 'deepseek-chat',
        },
      ]);
      expect(summary.status).toBe('ok');
      expect(summary.llmCalled).toBe(true);
      expect(summary.llmModel).toBe('deepseek-chat');
      expect(summary.discoveredItemCandidates).toBe(3); // includes 1328 before dedup
      expect(summary.discoveredOpenRouterCandidates).toBe(4); // excludes old model
      expect(summary.dedupedCandidates).toBe(5); // deepseek-v4 merged + 1328 dropped
      expect(summary.insertedCount).toBe(5);
      expect(summary.rejectedCount).toBe(1); // 6th model dropped
      expect(upsertedSlugs).toEqual([
        'deepseek-v4',
        'claude-4-5-sonnet',
        'mistral-large-3',
        'glm-5-flash',
        'minimax-m2',
      ]);
      expect(summary.totalCatalogModels).toBe(17); // 12 curated preserved + 5 new
    });

    it('treats OpenRouter errors as non-fatal and still processes Neon item candidates', async () => {
      const nowMs = Date.parse('2026-12-25T01:10:00.000Z');
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        return new Response('Service Unavailable', { status: 503 });
      });

      const res = await fetchOpenRouterCandidates(nowMs);
      expect(res.candidates).toEqual([]);
      expect(res.error).toContain('503');

      // Ensure evergreen curated 'deepseek' does NOT falsely block 'DeepSeek-V4'
      const deduped = deduplicateDiscoveryCandidates(
        [
          {
            source: 'auto_item',
            name: 'DeepSeek-V4',
            slugHint: 'deepseek-v4',
            vendorHint: 'DeepSeek',
            releasedAt: '2026-12',
            url: 'https://chat.deepseek.com/',
            relatedItemId: 2001,
            summary: 'New release',
            score: 94,
          },
        ],
        [],
        [
          { slug: 'deepseek', name: 'DeepSeek（深度求索）', relatedItemId: null, source: 'curated' },
          {
            slug: 'qwen-image-2-1',
            name: 'Qwen-Image-2.1（通义画图与改图）',
            relatedItemId: 945,
            source: 'curated',
          },
        ]
      );
      expect(deduped).toHaveLength(1);
      expect(deduped[0].slugHint).toBe('deepseek-v4');
    });

    it('strictly rejects malformed JSON, non-https URLs, invalid enums, missing bilingual copy, forbidden promo text, and curated overwrites', async () => {
      const makeCtx = () => ({
        curatedSlugs: new Set<string>(MODEL_CATALOG.map((m) => m.slug)),
        allowedRelatedItemIds: new Set<number>([2001]),
        seenSlugs: new Set<string>(),
      });

      // Valid entry + hallucinated relatedItemId sanitized to null
      const sanitized = validateAndSanitizeLlmModel(
        makeValidLlmModel({ relatedItemId: 999999 }),
        makeCtx()
      );
      expect(sanitized.valid).toBe(true);
      if (sanitized.valid) {
        expect(sanitized.model.relatedItemId).toBeNull();
      }

      const invalidCases: Array<[string, Record<string, unknown>]> = [
        ['http url', { officialUrl: 'http://example.com/' }],
        ['javascript url', { officialUrl: 'javascript:alert(1)' }],
        ['localhost url', { officialUrl: 'https://localhost:3000/' }],
        ['invalid category', { category: 'crypto' }],
        ['invalid categories entry', { categories: ['chat', 'unknown'] }],
        ['invalid accessType', { accessType: 'vpn' }],
        ['invalid pricingTier', { pricingTier: 'enterprise_only' }],
        ['invalid platform', { platforms: ['web', 'playstation'] }],
        ['invalid vendorColor', { vendorColor: 'neon-pink' }],
        ['missing Chinese chars in Zh field', { taglineZh: 'English only tagline' }],
        ['missing English field', { bestForEn: '' }],
        ['forbidden word 开源', { taglineZh: '这是一个开源的强推理模型' }],
        ['forbidden phrase open-source', { taglineEn: 'An open-source reasoning model' }],
        ['forbidden repo url', { officialUrl: 'https://github.com/ljbclannad/fathom' }],
        ['curated slug overwrite', { slug: 'chatgpt' }],
      ];

      for (const [label, override] of invalidCases) {
        const res = validateAndSanitizeLlmModel(makeValidLlmModel(override), makeCtx());
        expect(res.valid, `Expected rejection for: ${label}`).toBe(false);
      }

      // Malformed JSON from LLM produces 0 inserts without throwing
      const nowMs = Date.parse('2026-12-25T01:10:00.000Z');
      const taggedSql = vi.fn(async (strings: TemplateStringsArray) => {
        const text = strings.join(' ');
        if (text.includes('SELECT COUNT(*)::int AS cnt FROM model_catalog_entries')) {
          return [{ cnt: 12 }];
        }
        if (text.includes('SELECT slug, name, related_item_id, source')) {
          return MODEL_CATALOG.map((m) => modelItemToRow(m));
        }
        if (text.includes('FROM items i')) {
          return [
            {
              id: 2001,
              title: 'Introducing DeepSeek-V4',
              canonical_url: 'https://chat.deepseek.com/news',
              published_at: '2026-12-24T00:00:00.000Z',
              source_name: 'DeepSeek',
              score: 95,
            },
          ];
        }
        return [];
      });
      const mockSql = Object.assign(taggedSql, { query: vi.fn() }) as unknown as SqlClient;

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('openrouter.ai')) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '{not-valid-json' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });

      const badJsonSummary = await runDailyModelsRefresh(createTestEnv(), {
        nowMs,
        sqlOverride: mockSql,
      });
      expect(badJsonSummary.status).toBe('error');
      expect(badJsonSummary.llmCalled).toBe(true);
      expect(badJsonSummary.insertedCount).toBe(0);
      expect(badJsonSummary.errors).toContain('LLM returned invalid JSON');
    });

    it('marks run status as error and keeps updatedAt unchanged when a model upsert partially fails', async () => {
      const nowMs = Date.parse('2026-12-25T01:10:00.000Z');
      const recordedRuns: Array<{ status: unknown; errorMessage: unknown }> = [];
      let upsertAttempt = 0;

      const taggedSql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join(' ');
        if (text.includes('SELECT COUNT(*)::int AS cnt FROM model_catalog_entries')) {
          return [{ cnt: 12 }];
        }
        if (text.includes('SELECT slug, name, related_item_id, source')) {
          return MODEL_CATALOG.map((m) => modelItemToRow(m));
        }
        if (text.includes('FROM items i')) {
          return [
            {
              id: 2001,
              title: 'Introducing DeepSeek-V4',
              canonical_url: 'https://chat.deepseek.com/news',
              published_at: '2026-12-24T00:00:00.000Z',
              source_name: 'DeepSeek',
              score: 95,
            },
          ];
        }
        if (text.includes('INSERT INTO model_catalog_entries') && !text.includes('jsonb_to_recordset')) {
          upsertAttempt++;
          if (upsertAttempt === 2) {
            throw new Error('simulated write failure');
          }
          return [{ slug: values[0] }];
        }
        if (text.includes('INSERT INTO model_catalog_refresh_runs')) {
          recordedRuns.push({
            status: values[1],
            errorMessage: values[10],
          });
          return [];
        }
        return [];
      });
      const mockSql = Object.assign(taggedSql, { query: vi.fn() }) as unknown as SqlClient;

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('openrouter.ai')) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    models: [
                      makeValidLlmModel({ slug: 'deepseek-v4', name: 'DeepSeek-V4', relatedItemId: 2001 }),
                      makeValidLlmModel({
                        slug: 'claude-4-5-sonnet',
                        name: 'Claude 4.5 Sonnet',
                        vendor: 'Anthropic',
                        vendorBadge: 'A',
                        vendorColor: 'amber',
                        accessType: 'overseas',
                        pricingTier: 'freemium',
                        officialUrl: 'https://claude.ai/',
                        relatedItemId: null,
                      }),
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });

      const summary = await runDailyModelsRefresh(createTestEnv(), {
        nowMs,
        sqlOverride: mockSql,
      });

      expect(summary.status).toBe('error');
      expect(summary.insertedCount).toBe(1);
      expect(summary.updatedAt).toBe(MODEL_CATALOG_UPDATED_AT);
      expect(summary.errors.some((e) => e.includes('upsert claude-4-5-sonnet failed'))).toBe(true);
      expect(recordedRuns).toHaveLength(1);
      expect(recordedRuns[0].status).toBe('error');
      expect(String(recordedRuns[0].errorMessage)).toContain('simulated write failure');
    });
  });

  describe('Cron dispatch isolation, admin POST /api/models/refresh, SSR, and /sitemap.xml', () => {
    it('isolates 10 1 * * * strictly to daily models refresh and keeps 0 * * * * on main fetch pipeline', async () => {
      const sqlStatements: string[] = [];
      const taggedSql = vi.fn(async (strings: TemplateStringsArray) => {
        const text = strings.join(' ');
        sqlStatements.push(text);
        if (text.includes('SELECT COUNT(*)::int AS cnt FROM model_catalog_entries')) {
          return [{ cnt: 12 }];
        }
        if (text.includes('SELECT slug, name, related_item_id, source')) {
          return MODEL_CATALOG.map((m) => modelItemToRow(m));
        }
        return [];
      });
      const mockSql = Object.assign(taggedSql, { query: vi.fn(async () => []) }) as unknown as SqlClient;
      vi.spyOn(db, 'getSql').mockReturnValue(mockSql);
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('openrouter.ai')) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        throw new Error(`Unexpected fetch during cron isolation test: ${url}`);
      });

      const pending: Promise<unknown>[] = [];
      const ctx = {
        waitUntil: (p: Promise<unknown>) => {
          pending.push(p);
        },
        passThroughOnException: () => {},
      } as unknown as ExecutionContext;

      // 1) Daily models cron ONLY runs models refresh
      await workerEntry.scheduled(
        {
          cron: DAILY_MODELS_REFRESH_CRON,
          scheduledTime: Date.parse('2026-12-25T01:10:00.000Z'),
          noRetry: () => {},
        } as ScheduledController,
        createTestEnv(),
        ctx
      );
      await Promise.all(pending.splice(0));

      expect(sqlStatements.some((q) => q.includes('model_catalog_refresh_runs'))).toBe(true);
      expect(sqlStatements.some((q) => q.includes('FROM daily_digests'))).toBe(false);
      expect(sqlStatements.some((q) => q.includes('SELECT * FROM sources'))).toBe(false);

      // 2) Main hourly cron stays on digest + fetch pipeline and never touches model_catalog_refresh_runs
      sqlStatements.length = 0;
      const fetchCallsBefore = vi.mocked(globalThis.fetch).mock.calls.length;
      await workerEntry.scheduled(
        {
          cron: MAIN_FETCH_CRON,
          scheduledTime: Date.parse('2026-12-25T02:00:00.000Z'),
          noRetry: () => {},
        } as ScheduledController,
        createTestEnv(),
        ctx
      );
      await Promise.all(pending.splice(0));

      expect(sqlStatements.some((q) => q.includes('FROM daily_digests'))).toBe(true);
      expect(sqlStatements.some((q) => q.includes('SELECT * FROM sources'))).toBe(true);
      expect(sqlStatements.some((q) => q.includes('model_catalog_refresh_runs'))).toBe(false);
      expect(vi.mocked(globalThis.fetch).mock.calls.length).toBe(fetchCallsBefore);
    });

    it('protects POST /api/models/refresh with requireAdmin (401 anon, 403 USER, 200 ADMIN)', async () => {
      const env = createTestEnv();

      const anonRes = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models/refresh', { method: 'POST' }),
        env
      );
      expect(anonRes.status).toBe(401);
      expect(((await anonRes.json()) as { error: string }).error).toBe('AUTH_REQUIRED');

      const userJwt = await signJwt(
        { id: 8, username: 'reader', displayName: 'Reader', avatarUrl: null, role: 'USER' },
        env.FATHOM_AUTH_JWT_SECRET!
      );
      const userRes = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models/refresh', {
          method: 'POST',
          headers: { Authorization: `Bearer ${userJwt.token}` },
        }),
        env
      );
      expect(userRes.status).toBe(403);
      expect(((await userRes.json()) as { error: string }).error).toBe('FORBIDDEN');

      const taggedSql = vi.fn(async (strings: TemplateStringsArray) => {
        const text = strings.join(' ');
        if (text.includes('SELECT COUNT(*)::int AS cnt FROM model_catalog_entries')) {
          return [{ cnt: 12 }];
        }
        if (text.includes('SELECT slug, name, related_item_id, source')) {
          return MODEL_CATALOG.map((m) => modelItemToRow(m));
        }
        return [];
      });
      const mockSql = Object.assign(taggedSql, { query: vi.fn() }) as unknown as SqlClient;
      vi.spyOn(db, 'getSql').mockReturnValue(mockSql);
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('openrouter.ai')) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });

      const adminJwt = await signJwt(
        { id: 1, username: 'admin', displayName: 'Admin', avatarUrl: null, role: 'ADMIN' },
        env.FATHOM_AUTH_JWT_SECRET!
      );
      const adminRes = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models/refresh', {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminJwt.token}` },
        }),
        env
      );
      expect(adminRes.status).toBe(200);
      const summary = (await adminRes.json()) as ModelsRefreshRunSummary;
      expect(summary.status).toBe('ok');
      expect(summary.llmCalled).toBe(false);
    });

    it('renders dynamic DB models and updatedAt in /models SSR and updates /sitemap.xml lastmod dynamically', async () => {
      const dynamicModelRow = modelItemToRow(makeValidLlmModel() as unknown as ModelCatalogItem, {
        source: 'auto_item',
        sort_order: 50,
        is_new: true,
        updated_at: '2026-12-25T01:10:00.000Z',
      });
      const allRows = [dynamicModelRow, ...MODEL_CATALOG.map((m, idx) => modelItemToRow(m, { sort_order: 101 + idx }))];

      const taggedSql = vi.fn(async (strings: TemplateStringsArray) => {
        const text = strings.join(' ');
        if (text.includes('SELECT * FROM model_catalog_entries')) {
          return allRows;
        }
        if (text.includes('FROM model_catalog_refresh_runs')) {
          return [{ run_date: '2026-12-25' }];
        }
        return [];
      });
      const query = vi.fn(async () => [
        { id: 901, updated_at: '2026-12-25T00:30:00.000Z', score: 92 },
      ]);
      const mockSql = Object.assign(taggedSql, { query }) as unknown as SqlClient;
      vi.spyOn(db, 'getSql').mockReturnValue(mockSql);

      const env = createTestEnv();

      const modelsRes = await app.fetch(
        new Request('https://radar.manbangbang.com/models'),
        env
      );
      expect(modelsRes.status).toBe(200);
      const html = await modelsRes.text();
      expect(html).toContain('DeepSeek-V4');
      expect(html).toContain('更新于 2026-12-25');
      expect(html).toContain('共收录 13 款主流与新发模型');
      const jsonLd = extractJsonLdBlocks(html).find((b) => b['@type'] === 'ItemList');
      expect(jsonLd?.numberOfItems).toBe(13);

      const sitemapRes = await app.fetch(
        new Request('https://radar.manbangbang.com/sitemap.xml'),
        env
      );
      expect(sitemapRes.status).toBe(200);
      const xml = await sitemapRes.text();
      expect(xml).toContain(
        '<loc>https://radar.manbangbang.com/models</loc>\n    <lastmod>2026-12-25T00:00:00.000Z</lastmod>'
      );

      // When refresh run lookup fails, sitemap gracefully falls back to MODEL_CATALOG_UPDATED_AT
      const failingTaggedSql = vi.fn(async () => {
        throw new Error('temporary db error');
      });
      vi.spyOn(db, 'getSql').mockReturnValue(
        Object.assign(failingTaggedSql, { query }) as unknown as SqlClient
      );
      const sitemapFallbackRes = await app.fetch(
        new Request('https://radar.manbangbang.com/sitemap.xml'),
        env
      );
      expect(sitemapFallbackRes.status).toBe(200);
      const fallbackXml = await sitemapFallbackRes.text();
      expect(fallbackXml).toContain(
        `<loc>https://radar.manbangbang.com/models</loc>\n    <lastmod>${MODEL_CATALOG_UPDATED_AT}T00:00:00.000Z</lastmod>`
      );
    });
  });
});
