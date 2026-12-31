import { afterEach, describe, expect, it, vi } from 'vitest';
import { signJwt } from '../src/auth';
import { d1All, d1First } from '../src/dbD1';
import workerEntry, { app, DAILY_MODELS_REFRESH_CRON, MAIN_FETCH_CRON } from '../src/index';
import {
  computeRollingIsNew,
  MODEL_CATALOG,
  MODEL_CATALOG_UPDATED_AT,
} from '../src/lib/modelsCatalog';
import {
  CRON_LLM_TIMEOUT_MS,
  deduplicateDiscoveryCandidates,
  fetchOpenRouterCandidates,
  HTTP_LLM_TIMEOUT_MS,
  MAX_LLM_CANDIDATES,
  MAX_UPSERT_PER_RUN,
  resolveModelsRefreshLlmTimeoutMs,
  runDailyModelsRefresh,
  validateAndSanitizeLlmModel,
  type ModelDiscoveryCandidate,
} from '../src/lib/modelsRefresh';
import { loadModelCatalog, seedModelCatalogIfEmpty } from '../src/lib/modelsStore';
import type { ModelCatalogItem, ModelCatalogResponse, ModelsRefreshRunSummary, WorkerEnv } from '../src/types';
import { closeAllTestD1, createFailingD1, createTestD1, insertRow } from './helpers/d1Harness';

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
    FATHOM_AUTH_JWT_SECRET: 'test-jwt-secret-with-at-least-32-chars',
    FATHOM_FRONTEND_BASE_URL: 'https://radar.manbangbang.com',
    FATHOM_LLM_BASE_URL: 'https://api.deepseek.test/v1',
    FATHOM_LLM_MODEL: 'deepseek-chat',
    FATHOM_LLM_API_KEY: 'test-deepseek-secret-key',
    ...overrides,
  };
}

async function seedRefreshItem(
  db: D1Database,
  item: {
    id: number;
    title: string;
    canonicalUrl: string;
    publishedAt: string;
    score: number;
    titleZh?: string | null;
    summaryZh?: string | null;
    summaryEn?: string | null;
  }
): Promise<void> {
  await insertRow(db, 'items', {
    id: item.id,
    source_id: null,
    canonical_url: item.canonicalUrl,
    content_type: 'article',
    provenance: 'community',
    title: item.title,
    author: 'test',
    raw_summary: item.summaryZh ?? item.summaryEn ?? item.title,
    raw_content: '',
    metadata_json: {},
    status: 'analyzed',
    published_at: item.publishedAt,
    fetched_at: item.publishedAt,
  });
  await insertRow(db, 'item_analyses', {
    item_id: item.id,
    one_liner: item.summaryZh ?? item.summaryEn ?? item.title,
    title_zh: item.titleZh ?? null,
    summary_zh: item.summaryZh ?? null,
    summary_en: item.summaryEn ?? 'Summary',
    verdict: 'must_read',
    score: item.score,
    highlights_json: [],
    tags_json: [],
    security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
    model_name: 'test-model',
    analyzed_at: item.publishedAt,
  });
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
    closeAllTestD1();
    if (originalCachesDescriptor) {
      Object.defineProperty(globalThis, 'caches', originalCachesDescriptor);
    } else {
      delete (globalThis as Record<string, unknown>).caches;
    }
  });

  describe('Neon auto-seeding, dynamic reads, rolling isNew, and static fallbacks', () => {
    it('auto-seeds all 12 curated models in one query when table is empty and computes rolling isNew & dynamic updatedAt', async () => {
      const { db } = createTestD1({ seedSources: false });
      await insertRow(db, 'model_catalog_refresh_runs', {
        run_date: '2026-12-25',
        status: 'ok',
        created_at: '2026-12-25T00:10:00.000Z',
      });

      // Read at 2026-12-25: 2026-12 and 2026-11 launches remain new; evergreen curated stay false
      const decResult = await loadModelCatalog(createTestEnv(), {}, {
        nowMs: Date.parse('2026-12-25T02:00:00.000Z'),
        dbOverride: db,
      });
      expect(decResult.fromFallback).toBe(false);
      expect(decResult.response.total).toBe(12);
      expect(decResult.response.newCount).toBe(5);
      expect(decResult.response.updatedAt).toBe('2026-12-25');
      expect(decResult.response.models.map((m) => m.slug)).toEqual(
        MODEL_CATALOG.map((m) => m.slug)
      );
      const countAfterSeed = Number(
        (await d1First<{ cnt: number }>(db, 'SELECT COUNT(*) AS cnt FROM model_catalog_entries'))?.cnt ?? 0
      );
      expect(countAfterSeed).toBe(12);

      // Re-reading at 2027-03-01 rolls 2026-12 and 2026-11 curated launches off to isNew=false
      const marResult = await loadModelCatalog(createTestEnv(), {}, {
        nowMs: Date.parse('2027-03-01T02:00:00.000Z'),
        dbOverride: db,
      });
      const countAfterSecondRead = Number(
        (await d1First<{ cnt: number }>(db, 'SELECT COUNT(*) AS cnt FROM model_catalog_entries'))?.cnt ?? 0
      );
      expect(countAfterSecondRead).toBe(12); // does not re-seed non-empty table
      expect(marResult.response.total).toBe(12);
      expect(marResult.response.newCount).toBe(0);
      expect(marResult.response.models.every((m) => !m.isNew)).toBe(true);

      // Direct unit check on evergreen vs auto-discovered rolling window
      expect(computeRollingIsNew('2026-12', false, 'curated', Date.parse('2026-12-25T00:00:00Z'))).toBe(false);
      expect(computeRollingIsNew('2026-12', true, 'curated', Date.parse('2026-12-25T00:00:00Z'))).toBe(true);
      expect(computeRollingIsNew('2026-11', true, 'auto_item', Date.parse('2026-12-25T00:00:00Z'))).toBe(true);
      expect(computeRollingIsNew('2026-10', true, 'auto_item', Date.parse('2026-12-25T00:00:00Z'))).toBe(false);
    });

    it('creates schema and seeds on undefined-table error', async () => {
      const { db } = createTestD1({ migrate: false });
      const res = await loadModelCatalog(createTestEnv(), {}, { dbOverride: db });

      expect(res.fromFallback).toBe(false);
      const tables = await d1All<{ name: string }>(
        db,
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('model_catalog_entries', 'model_catalog_refresh_runs')`
      );
      expect(tables).toHaveLength(2);
      const seeded = await d1First<{ cnt: number }>(db, 'SELECT COUNT(*) AS cnt FROM model_catalog_entries');
      expect(Number(seeded?.cnt ?? 0)).toBe(12);
      expect(res.response.total).toBe(12);
      expect(res.response.updatedAt).toBe(MODEL_CATALOG_UPDATED_AT);
    });

    it('falls back gracefully to static MODEL_CATALOG with BYPASS cache headers when DB is missing or throws', async () => {
      // Missing D1 binding
      const envNoDb = createTestEnv();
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

      // Throwing D1 binding
      const throwingDb = createFailingD1('simulated D1 connection timeout');
      vi.spyOn(console, 'warn').mockImplementation(() => {});

      const envWithDb = createTestEnv({ DB: throwingDb });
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
      });
      expect(dbErrFuture.fromFallback).toBe(true);
      expect(dbErrFuture.response.newCount).toBe(0);
      expect(dbErrFuture.response.models.every((m) => !m.isNew)).toBe(true);
    });
  });

  describe('Incremental discovery, zero-candidate LLM skip, and DeepSeek synthesis', () => {
    it('skips LLM completely when no new candidates exist and records ok run_date so updatedAt stays fresh', async () => {
      const nowMs = Date.parse('2026-12-25T01:10:00.000Z');
      const { db } = createTestD1({ seedSources: false });
      await seedModelCatalogIfEmpty(db);
      await seedRefreshItem(db, {
        id: 1328,
        title: 'Introducing Gemini Live & Duplex 1',
        canonicalUrl: 'https://blog.google/gemini-live',
        publishedAt: '2026-12-20T00:00:00.000Z',
        score: 92,
      });
      await seedRefreshItem(db, {
        id: 1999,
        title: 'OpenAI Python SDK tutorial: how to build an MCP server wrapper',
        canonicalUrl: 'https://example.com/tutorial',
        publishedAt: '2026-12-21T00:00:00.000Z',
        score: 80,
      });

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('openrouter.ai/api/v1/models')) {
          return new Response(JSON.stringify({ data: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        throw new Error(`LLM or unexpected external fetch MUST NOT be called: ${url}`);
      });

      const summary = await runDailyModelsRefresh(createTestEnv(), {
        nowMs,
        dbOverride: db,
      });

      expect(summary.status).toBe('ok');
      expect(summary.llmCalled).toBe(false);
      expect(summary.dedupedCandidates).toBe(0);
      expect(summary.insertedCount).toBe(0);
      expect(summary.updatedAt).toBe('2026-12-25');
      expect(fetchSpy.mock.calls.some((call) => String(call[0]).includes('/chat/completions'))).toBe(false);
      const runs = await d1All<Record<string, unknown>>(
        db,
        'SELECT * FROM model_catalog_refresh_runs ORDER BY id ASC'
      );
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({
        run_date: '2026-12-25',
        status: 'ok',
        llm_called: 0,
      });
    });

    it('synthesizes new models via 1 mocked DeepSeek call using FATHOM_LLM_*, merges OpenRouter, respects dedup & 3-upsert cap', async () => {
      const nowMs = Date.parse('2026-12-25T01:10:00.000Z');
      const { db } = createTestD1({ seedSources: false });
      await seedModelCatalogIfEmpty(db);
      await seedRefreshItem(db, {
        id: 2001,
        title: 'Introducing DeepSeek-V4',
        canonicalUrl: 'https://api-docs.deepseek.com/news/v4',
        publishedAt: '2026-12-24T08:00:00.000Z',
        score: 94,
        titleZh: 'DeepSeek 发布 DeepSeek-V4',
        summaryZh: '新一代主力模型上线，推理和写代码能力全面升级。',
      });
      await seedRefreshItem(db, {
        id: 2002,
        title: 'Announcing Claude 4.5 Sonnet',
        canonicalUrl: 'https://www.anthropic.com/news/claude-4-5-sonnet',
        publishedAt: '2026-12-23T08:00:00.000Z',
        score: 93,
      });
      await seedRefreshItem(db, {
        id: 1328,
        title: 'Introducing Gemini Live & Duplex 1',
        canonicalUrl: 'https://blog.google/live-dup',
        publishedAt: '2026-12-22T08:00:00.000Z',
        score: 90,
      });
      const llmRequests: Array<{
        url: string;
        auth: string | null;
        model: string;
        systemPrompt: string;
        userPrompt: string;
      }> = [];

      // Return 6 valid models to prove the 3-upsert hard cap (4th-6th dropped)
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
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            model?: string;
            messages?: Array<{ role?: string; content?: string }>;
          };
          llmRequests.push({
            url,
            auth: headers.get('Authorization'),
            model: body.model ?? '',
            systemPrompt: body.messages?.find((m) => m.role === 'system')?.content ?? '',
            userPrompt: body.messages?.find((m) => m.role === 'user')?.content ?? '',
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
        dbOverride: db,
      });

      expect(llmRequests).toHaveLength(1);
      expect(llmRequests[0]).toMatchObject({
        url: 'https://api.deepseek.test/v1/chat/completions',
        auth: 'Bearer test-deepseek-secret-key',
        model: 'deepseek-chat',
      });
      expect(llmRequests[0].systemPrompt).toContain(`at most ${MAX_UPSERT_PER_RUN} entries per run`);
      expect(llmRequests[0].userPrompt).toContain(`at most ${MAX_UPSERT_PER_RUN} worthy`);
      expect(summary.status).toBe('ok');
      expect(summary.errorMessage).toBeNull();
      expect(summary.llmCalled).toBe(true);
      expect(summary.llmModel).toBe('deepseek-chat');
      expect(summary.discoveredItemCandidates).toBe(3); // includes 1328 before dedup
      expect(summary.discoveredOpenRouterCandidates).toBe(4); // excludes old model
      expect(summary.dedupedCandidates).toBe(5); // deepseek-v4 merged + 1328 dropped
      expect(summary.insertedCount).toBe(3);
      expect(summary.rejectedCount).toBe(3); // 4th-6th models dropped
      const insertedRows = await d1All<{ slug: string }>(
        db,
        `SELECT slug FROM model_catalog_entries WHERE source <> 'curated' ORDER BY slug ASC`
      );
      expect(insertedRows.map((row) => row.slug)).toEqual(
        [
          'claude-4-5-sonnet',
          'deepseek-v4',
          'mistral-large-3',
        ].sort()
      );
      expect(summary.totalCatalogModels).toBe(15); // 12 curated preserved + 3 new
    });

    it('enforces updated timeout constants, trigger timeout resolution, and MAX_LLM_CANDIDATES = 8 cap', () => {
      expect(HTTP_LLM_TIMEOUT_MS).toBe(90_000);
      expect(CRON_LLM_TIMEOUT_MS).toBe(120_000);
      expect(MAX_UPSERT_PER_RUN).toBe(3);
      expect(MAX_LLM_CANDIDATES).toBe(8);

      expect(resolveModelsRefreshLlmTimeoutMs()).toBe(90_000);
      expect(resolveModelsRefreshLlmTimeoutMs({ trigger: 'http' })).toBe(90_000);
      expect(resolveModelsRefreshLlmTimeoutMs({ trigger: 'cron' })).toBe(120_000);
      expect(resolveModelsRefreshLlmTimeoutMs({ trigger: 'cron', llmTimeoutMs: 75_000 })).toBe(75_000);
      expect(resolveModelsRefreshLlmTimeoutMs({ llmTimeoutMs: 0 })).toBe(90_000);
      expect(resolveModelsRefreshLlmTimeoutMs({ trigger: 'cron', llmTimeoutMs: -1 })).toBe(120_000);
      expect(resolveModelsRefreshLlmTimeoutMs({ llmTimeoutMs: Number.NaN })).toBe(90_000);

      const itemCandidates: ModelDiscoveryCandidate[] = Array.from({ length: 4 }, (_, idx) => ({
        source: 'auto_item',
        name: `Scored Model ${idx + 1}`,
        slugHint: `scored-model-${idx + 1}`,
        vendorHint: 'OpenAI',
        releasedAt: '2026-12',
        url: `https://example.com/scored-${idx + 1}`,
        relatedItemId: 3001 + idx,
        summary: 'Major model launch',
        score: 95 - idx,
      }));
      const openRouterCandidates: ModelDiscoveryCandidate[] = Array.from({ length: 8 }, (_, idx) => ({
        source: 'auto_openrouter',
        name: `Router Model ${idx + 1}`,
        slugHint: `router-model-${idx + 1}`,
        vendorHint: 'Mistral',
        releasedAt: '2026-12',
        url: `https://example.com/router-${idx + 1}`,
        relatedItemId: null,
        summary: 'OpenRouter model entry',
        score: null,
      }));

      const deduped = deduplicateDiscoveryCandidates(itemCandidates, openRouterCandidates, []);
      expect(deduped).toHaveLength(MAX_LLM_CANDIDATES);
      expect(deduped.slice(0, 4).map((c) => c.slugHint)).toEqual([
        'scored-model-1',
        'scored-model-2',
        'scored-model-3',
        'scored-model-4',
      ]);
      expect(deduped.slice(4).every((c) => c.source === 'auto_openrouter')).toBe(true);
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
      const { db } = createTestD1({ seedSources: false });
      await seedModelCatalogIfEmpty(db);
      await seedRefreshItem(db, {
        id: 2001,
        title: 'Introducing DeepSeek-V4',
        canonicalUrl: 'https://chat.deepseek.com/news',
        publishedAt: '2026-12-24T00:00:00.000Z',
        score: 95,
      });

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
        dbOverride: db,
      });
      expect(badJsonSummary.status).toBe('error');
      expect(badJsonSummary.llmCalled).toBe(true);
      expect(badJsonSummary.insertedCount).toBe(0);
      expect(badJsonSummary.errors).toContain('LLM returned invalid JSON');
    });

    it('marks run status as error and keeps updatedAt unchanged when a model upsert partially fails', async () => {
      const nowMs = Date.parse('2026-12-25T01:10:00.000Z');
      const { adapter, db } = createTestD1({ seedSources: false });
      await seedModelCatalogIfEmpty(db);
      await seedRefreshItem(db, {
        id: 2001,
        title: 'Introducing DeepSeek-V4',
        canonicalUrl: 'https://chat.deepseek.com/news',
        publishedAt: '2026-12-24T00:00:00.000Z',
        score: 95,
      });
      adapter.rawDb.exec(`
        CREATE TRIGGER fail_second_model_upsert
        BEFORE INSERT ON model_catalog_entries
        WHEN NEW.slug = 'claude-4-5-sonnet'
        BEGIN
          SELECT RAISE(ABORT, 'simulated write failure');
        END;
      `);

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
        dbOverride: db,
      });

      expect(summary.status).toBe('error');
      expect(summary.insertedCount).toBe(1);
      expect(summary.updatedAt).toBe(MODEL_CATALOG_UPDATED_AT);
      expect(summary.errors).toContain('模型 claude-4-5-sonnet 写入失败');
      const runs = await d1All<Record<string, unknown>>(
        db,
        'SELECT * FROM model_catalog_refresh_runs ORDER BY id ASC'
      );
      expect(runs).toHaveLength(1);
      expect(runs[0].status).toBe('error');
      expect(runs[0].error_message).toBe('模型 claude-4-5-sonnet 写入失败');
      expect(JSON.stringify(summary)).not.toContain('simulated write failure');
    });
  });

  describe('Cron dispatch isolation, admin POST /api/models/refresh, SSR, and /sitemap.xml', () => {
    it('isolates 10 1 * * * strictly to daily models refresh and keeps 0 * * * * on main fetch pipeline', async () => {
      const { db } = createTestD1({ seedSources: false });
      const env = createTestEnv({ DB: db });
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
        env,
        ctx
      );
      await Promise.all(pending.splice(0));

      const runsAfterModelsCron = await d1All<Record<string, unknown>>(
        db,
        'SELECT * FROM model_catalog_refresh_runs'
      );
      expect(runsAfterModelsCron).toHaveLength(1);
      expect(runsAfterModelsCron[0].status).toBe('ok');
      expect(
        Number((await d1First<{ cnt: number }>(db, 'SELECT COUNT(*) AS cnt FROM daily_digests'))?.cnt ?? 0)
      ).toBe(0);

      // 2) Main hourly cron stays on digest + fetch pipeline and never touches model_catalog_refresh_runs
      const fetchCallsBefore = vi.mocked(globalThis.fetch).mock.calls.length;
      await workerEntry.scheduled(
        {
          cron: MAIN_FETCH_CRON,
          scheduledTime: Date.parse('2026-12-25T02:00:00.000Z'),
          noRetry: () => {},
        } as ScheduledController,
        env,
        ctx
      );
      await Promise.all(pending.splice(0));

      const runsAfterMainCron = await d1All<Record<string, unknown>>(
        db,
        'SELECT * FROM model_catalog_refresh_runs'
      );
      expect(runsAfterMainCron).toHaveLength(1);
      expect(
        Number((await d1First<{ cnt: number }>(db, 'SELECT COUNT(*) AS cnt FROM daily_digests'))?.cnt ?? 0)
      ).toBe(0);
      expect(vi.mocked(globalThis.fetch).mock.calls.length).toBe(fetchCallsBefore);
    });

    it('protects POST /api/models/refresh with requireAdmin (401 anon, 403 USER, 200 ADMIN)', async () => {
      const { db } = createTestD1({ seedSources: false });
      await seedModelCatalogIfEmpty(db);
      const env = createTestEnv({ DB: db });

      const anonRes = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models/refresh', { method: 'POST' }),
        env
      );
      expect(anonRes.status).toBe(401);
      expect(((await anonRes.json()) as { error: string }).error).toBe('AUTH_REQUIRED');

      await env.DB!.prepare("INSERT INTO users (id, github_id, username, role) VALUES (8, '8', 'reader', 'USER')").run();
      const userJwt = await signJwt(
        { subject: 'github:8', id: 8, username: 'reader', displayName: 'Reader', avatarUrl: null, role: 'USER' },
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

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('openrouter.ai')) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });

      await env.DB!.prepare("INSERT INTO users (id, github_id, username, role) VALUES (1, '1', 'admin', 'ADMIN')").run();
      const adminJwt = await signJwt(
        { subject: 'github:1', id: 1, username: 'admin', displayName: 'Admin', avatarUrl: null, role: 'ADMIN' },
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

    it('uses 90s LLM timeout for HTTP refresh, 120s for Cron refresh, and records readable timeout errorMessage', async () => {
      const { db } = createTestD1({ seedSources: false });
      await seedModelCatalogIfEmpty(db);
      await seedRefreshItem(db, {
        id: 2001,
        title: 'Introducing DeepSeek-V4',
        canonicalUrl: 'https://api-docs.deepseek.com/news/v4',
        publishedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
        score: 94,
      });
      const env = createTestEnv({ DB: db });
      const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
      vi.spyOn(console, 'warn').mockImplementation(() => {});

      // 1) HTTP refresh passes 90_000ms and maps TimeoutError to a clear message
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('openrouter.ai')) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        if (url.includes('/chat/completions')) {
          throw new DOMException('The operation timed out.', 'TimeoutError');
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });

      await env.DB!.prepare("INSERT INTO users (id, github_id, username, role) VALUES (1, '1', 'admin', 'ADMIN')").run();
      const adminJwt = await signJwt(
        { subject: 'github:1', id: 1, username: 'admin', displayName: 'Admin', avatarUrl: null, role: 'ADMIN' },
        env.FATHOM_AUTH_JWT_SECRET!
      );
      const httpRes = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models/refresh', {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminJwt.token}` },
        }),
        env
      );
      expect(httpRes.status).toBe(200);
      const httpSummary = (await httpRes.json()) as ModelsRefreshRunSummary;
      expect(httpSummary.status).toBe('error');
      expect(httpSummary.errorMessage).toContain('LLM request timed out after 90s');
      expect(httpSummary.errors.some((e) => e.includes('90s'))).toBe(true);
      expect(timeoutSpy).toHaveBeenCalledWith(HTTP_LLM_TIMEOUT_MS);

      const recordedRuns = await d1All<Record<string, unknown>>(
        db,
        'SELECT status, error_message FROM model_catalog_refresh_runs ORDER BY id ASC'
      );
      expect(recordedRuns).toHaveLength(1);
      expect(recordedRuns[0].status).toBe('error');
      expect(String(recordedRuns[0].error_message)).toContain('90s');

      // 2) Cron refresh passes 120_000ms
      timeoutSpy.mockClear();
      vi.mocked(globalThis.fetch).mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('openrouter.ai')) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        if (url.includes('/chat/completions')) {
          return new Response(
            JSON.stringify({ choices: [{ message: { content: JSON.stringify({ models: [] }) } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });

      const pending: Promise<unknown>[] = [];
      const ctx = {
        waitUntil: (p: Promise<unknown>) => {
          pending.push(p);
        },
        passThroughOnException: () => {},
      } as unknown as ExecutionContext;

      await workerEntry.scheduled(
        {
          cron: DAILY_MODELS_REFRESH_CRON,
          scheduledTime: Date.now(),
          noRetry: () => {},
        } as ScheduledController,
        env,
        ctx
      );
      await Promise.all(pending);
      expect(timeoutSpy).toHaveBeenCalledWith(CRON_LLM_TIMEOUT_MS);
    });

    it('invalidates /api/models and /models across PoPs via shared D1 generation and purges local /sitemap.xml', async () => {
      const createPopCache = () => {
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
        const del = vi.fn(async (req: RequestInfo | URL) => {
          const key = typeof req === 'string' ? req : req instanceof URL ? req.toString() : req.url;
          return store.delete(key);
        });
        return { store, match, put, del, cache: { match, put, delete: del } as unknown as Cache };
      };
      const setEdgeCache = (cache: Cache) => {
        Object.defineProperty(globalThis, 'caches', {
          configurable: true,
          value: { default: cache },
        });
      };

      const popACache = createPopCache();
      const popBCache = createPopCache();

      const { db } = createTestD1({ seedSources: false });
      await seedModelCatalogIfEmpty(db);
      const env = createTestEnv({ DB: db });
      await env.DB!.prepare("INSERT INTO users (id, github_id, username, role) VALUES (1, '1', 'admin', 'ADMIN')").run();
      const adminJwt = await signJwt(
        { subject: 'github:1', id: 1, username: 'admin', displayName: 'Admin', avatarUrl: null, role: 'ADMIN' },
        env.FATHOM_AUTH_JWT_SECRET!
      );

      // 1) Prime remote PoP B for /api/models (including arbitrary queries) and /models
      setEdgeCache(popBCache.cache);
      const apiPrime = await app.fetch(new Request('https://radar.manbangbang.com/api/models'), env);
      expect(apiPrime.headers.get('X-Fathom-Cache')).toBe('MISS');
      const apiHit = await app.fetch(new Request('https://radar.manbangbang.com/api/models'), env);
      expect(apiHit.headers.get('X-Fathom-Cache')).toBe('HIT');
      expect(((await apiHit.json()) as ModelCatalogResponse).total).toBe(12);

      const searchPrime = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models?q=deepseek'),
        env
      );
      expect(searchPrime.headers.get('X-Fathom-Cache')).toBe('MISS');
      const searchHit = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models?q=deepseek'),
        env
      );
      expect(searchHit.headers.get('X-Fathom-Cache')).toBe('HIT');
      expect(((await searchHit.json()) as ModelCatalogResponse).models.map((m) => m.slug)).toEqual([
        'deepseek',
      ]);

      const categoryPrime = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models?category=coding&access=direct_cn'),
        env
      );
      expect(categoryPrime.headers.get('X-Fathom-Cache')).toBe('MISS');
      const categoryHit = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models?category=coding&access=direct_cn'),
        env
      );
      expect(categoryHit.headers.get('X-Fathom-Cache')).toBe('HIT');

      const ssrPrime = await app.fetch(new Request('https://radar.manbangbang.com/models'), env);
      expect(ssrPrime.headers.get('X-Fathom-Cache')).toBe('MISS');
      const ssrHit = await app.fetch(new Request('https://radar.manbangbang.com/models'), env);
      expect(ssrHit.headers.get('X-Fathom-Cache')).toBe('HIT');

      // 2) Prime /sitemap.xml in PoP A (where refreshes execute)
      setEdgeCache(popACache.cache);
      const sitemapPrime = await app.fetch(new Request('https://radar.manbangbang.com/sitemap.xml'), env);
      expect(sitemapPrime.headers.get('X-Fathom-Cache')).toBe('MISS');
      const sitemapHit = await app.fetch(new Request('https://radar.manbangbang.com/sitemap.xml'), env);
      expect(sitemapHit.headers.get('X-Fathom-Cache')).toBe('HIT');

      // 3) Seed candidate item; error refresh MUST NOT call delete or churn the shared D1 generation
      await seedRefreshItem(db, {
        id: 2001,
        title: 'Introducing DeepSeek-V4',
        canonicalUrl: 'https://api-docs.deepseek.com/news/v4',
        publishedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
        score: 94,
      });
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('openrouter.ai')) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        if (url.includes('/chat/completions')) {
          return new Response('Upstream Error', { status: 502 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });

      const errRes = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models/refresh', {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminJwt.token}` },
        }),
        env
      );
      expect(((await errRes.json()) as ModelsRefreshRunSummary).status).toBe('error');
      expect(popACache.del).not.toHaveBeenCalled();

      setEdgeCache(popBCache.cache);
      const searchStillHit = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models?q=deepseek'),
        env
      );
      expect(searchStillHit.headers.get('X-Fathom-Cache')).toBe('HIT');
      const ssrStillHit = await app.fetch(new Request('https://radar.manbangbang.com/models'), env);
      expect(ssrStillHit.headers.get('X-Fathom-Cache')).toBe('HIT');

      // 4) Successful refresh in PoP A appends status='ok' row to D1 and evicts local /sitemap.xml
      setEdgeCache(popACache.cache);
      const todayIso = new Date().toISOString().slice(0, 10);
      vi.mocked(globalThis.fetch).mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('openrouter.ai')) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        if (url.includes('/chat/completions')) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      models: [makeValidLlmModel({ slug: 'deepseek-v4', name: 'DeepSeek-V4', relatedItemId: 2001 })],
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });

      const okRes = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models/refresh', {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminJwt.token}` },
        }),
        env
      );
      const okSummary = (await okRes.json()) as ModelsRefreshRunSummary;
      expect(okSummary.status).toBe('ok');
      expect(okSummary.insertedCount).toBe(1);
      expect(okSummary.errorMessage).toBeNull();

      const deletedUrls = popACache.del.mock.calls.map(([req]) =>
        typeof req === 'string' ? req : req instanceof URL ? req.toString() : req.url
      );
      expect(deletedUrls).toContain('https://radar.manbangbang.com/api/models');
      expect(deletedUrls).toContain('https://radar.manbangbang.com/sitemap.xml');
      expect(deletedUrls.some((u) => u.startsWith('https://radar.manbangbang.com/models?__asset='))).toBe(true);

      const sitemapAfter = await app.fetch(new Request('https://radar.manbangbang.com/sitemap.xml'), env);
      expect(sitemapAfter.headers.get('X-Fathom-Cache')).toBe('MISS');
      expect(await sitemapAfter.text()).toContain(
        `<loc>https://radar.manbangbang.com/models</loc>\n    <lastmod>${todayIso}T00:00:00.000Z</lastmod>`
      );

      // 5) Remote PoP B (never deleted or written to during refresh) immediately misses on all variants
      setEdgeCache(popBCache.cache);
      expect(popBCache.del).not.toHaveBeenCalled();

      const apiAfter = await app.fetch(new Request('https://radar.manbangbang.com/api/models'), env);
      expect(apiAfter.headers.get('X-Fathom-Cache')).toBe('MISS');
      const apiAfterBody = (await apiAfter.json()) as ModelCatalogResponse;
      expect(apiAfterBody.total).toBe(13);
      expect(apiAfterBody.updatedAt).toBe(todayIso);
      expect(apiAfterBody.models.some((m) => m.slug === 'deepseek-v4')).toBe(true);

      const searchAfter = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models?q=deepseek'),
        env
      );
      expect(searchAfter.headers.get('X-Fathom-Cache')).toBe('MISS');
      expect(((await searchAfter.json()) as ModelCatalogResponse).models.map((m) => m.slug)).toEqual([
        'deepseek-v4',
        'deepseek',
      ]);
      const searchAfterHit = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models?q=deepseek'),
        env
      );
      expect(searchAfterHit.headers.get('X-Fathom-Cache')).toBe('HIT');

      const categoryAfter = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models?category=coding&access=direct_cn'),
        env
      );
      expect(categoryAfter.headers.get('X-Fathom-Cache')).toBe('MISS');
      expect(
        ((await categoryAfter.json()) as ModelCatalogResponse).models.some(
          (m) => m.slug === 'deepseek-v4'
        )
      ).toBe(true);

      // Caller-supplied __mv cannot bypass the shared D1 generation
      const spoofedRes = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models?q=deepseek&__mv=0'),
        env
      );
      expect(spoofedRes.headers.get('X-Fathom-Cache')).toBe('HIT');
      expect(((await spoofedRes.json()) as ModelCatalogResponse).models.map((m) => m.slug)).toEqual([
        'deepseek-v4',
        'deepseek',
      ]);

      const ssrAfter = await app.fetch(new Request('https://radar.manbangbang.com/models'), env);
      expect(ssrAfter.headers.get('X-Fathom-Cache')).toBe('MISS');
      const ssrAfterHtml = await ssrAfter.text();
      expect(ssrAfterHtml).toContain('DeepSeek-V4');
      expect(ssrAfterHtml).toContain(`更新于 ${todayIso}`);

      const ssrSpoofedHit = await app.fetch(
        new Request('https://radar.manbangbang.com/models?__mv=0'),
        env
      );
      expect(ssrSpoofedHit.headers.get('X-Fathom-Cache')).toBe('HIT');
      expect(await ssrSpoofedHit.text()).toContain('DeepSeek-V4');

      // 6) Cache object without .delete method must not break refresh
      setEdgeCache({ match: popACache.match, put: popACache.put } as unknown as Cache);
      vi.mocked(globalThis.fetch).mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('openrouter.ai')) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });
      const noDeleteRes = await app.fetch(
        new Request('https://radar.manbangbang.com/api/models/refresh', {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminJwt.token}` },
        }),
        env
      );
      expect(noDeleteRes.status).toBe(200);
      expect(((await noDeleteRes.json()) as ModelsRefreshRunSummary).status).toBe('ok');
    });

    it('renders dynamic DB models and updatedAt in /models SSR and updates /sitemap.xml lastmod dynamically', async () => {
      const { db } = createTestD1({ seedSources: false });
      await seedModelCatalogIfEmpty(db);
      const dynamicModelRow = modelItemToRow(makeValidLlmModel() as unknown as ModelCatalogItem, {
        source: 'auto_item',
        sort_order: 50,
        is_new: true,
        has_free_tier: true,
        updated_at: '2026-12-25T01:10:00.000Z',
      });
      await insertRow(db, 'model_catalog_entries', dynamicModelRow);
      await insertRow(db, 'model_catalog_refresh_runs', {
        run_date: '2026-12-25',
        status: 'ok',
        created_at: '2026-12-25T01:10:00.000Z',
      });
      await seedRefreshItem(db, {
        id: 901,
        title: 'High signal item for sitemap',
        canonicalUrl: 'https://example.com/sitemap-item',
        publishedAt: '2026-12-25T00:30:00.000Z',
        score: 92,
        summaryZh: '用于站点地图的高分信号。',
      });

      const env = createTestEnv({ DB: db });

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
      const fallbackDb = {
        prepare(query: string) {
          if (query.includes('model_catalog_refresh_runs')) {
            throw new Error('temporary db error');
          }
          return db.prepare(query);
        },
        batch: db.batch.bind(db),
        exec: db.exec.bind(db),
      } as unknown as D1Database;
      const sitemapFallbackRes = await app.fetch(
        new Request('https://radar.manbangbang.com/sitemap.xml'),
        { ...env, DB: fallbackDb }
      );
      expect(sitemapFallbackRes.status).toBe(200);
      const fallbackXml = await sitemapFallbackRes.text();
      expect(fallbackXml).toContain(
        `<loc>https://radar.manbangbang.com/models</loc>\n    <lastmod>${MODEL_CATALOG_UPDATED_AT}T00:00:00.000Z</lastmod>`
      );
    });
  });
});
