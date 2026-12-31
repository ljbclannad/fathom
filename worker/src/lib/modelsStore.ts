import {
  d1All,
  d1Batch,
  d1First,
  d1Run,
  fromBoolInt,
  fromJsonText,
  getD1,
  toBoolInt,
  toJsonText,
  toStringArrayJson,
} from '../dbD1';
import type {
  ModelAccessType,
  ModelCatalogItem,
  ModelCatalogQuery,
  ModelCatalogResponse,
  ModelCategoryCode,
  ModelPlatform,
  ModelPricingTier,
  WorkerEnv,
} from '../types';
import {
  computeRollingIsNew,
  filterModelCatalog,
  MODEL_CATALOG,
  MODEL_CATALOG_UPDATED_AT,
  VALID_MODEL_ACCESS_TYPES,
  VALID_MODEL_CATEGORIES,
  VALID_MODEL_PLATFORMS,
  VALID_MODEL_PRICING_TIERS,
} from './modelsCatalog';

type DbRow = Record<string, unknown>;

export const CURATED_SEED_SORT_ORDER_BASE = 100;
export const AUTO_MODEL_SORT_ORDER = 50;

export interface LoadedModelCatalogEntry {
  item: ModelCatalogItem;
  source: string;
  sortOrder: number;
  createdAtMs: number;
  updatedDate: string | null;
}

export interface LoadModelCatalogResult {
  response: ModelCatalogResponse;
  fromFallback: boolean;
}

const DATE_ONLY_REGEX = /^(\d{4}-\d{2}-\d{2})/;

// 迁移尚未执行时也要屏蔽原始精选种子的跨库关联，不能全局封禁编号。
const LEGACY_CURATED_LINKS = new Map([
  ['gemini-live-duplex-1', 1328],
  ['openai-skydive', 1057],
  ['qwen-image-2-1', 945],
  ['gemini-4-neon', 234],
]);

export function formatDateOnlyUtc(val: unknown): string | null {
  if (val === null || val === undefined) {
    return null;
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val.toISOString().slice(0, 10);
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const match = DATE_ONLY_REGEX.exec(trimmed);
    if (match) return match[1];
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  return null;
}

export function maxIsoDate(
  dates: ReadonlyArray<string | null | undefined>,
  fallback: string = MODEL_CATALOG_UPDATED_AT
): string {
  let latest = '';
  for (const raw of dates) {
    const normalized = formatDateOnlyUtc(raw);
    if (!normalized) continue;
    if (!latest || normalized > latest) {
      latest = normalized;
    }
  }
  return latest || fallback;
}

function isUndefinedTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const candidate = err as { code?: unknown; message?: unknown };
  if (String(candidate.code ?? '') === '42P01') {
    return true;
  }
  const msg = String(candidate.message ?? '').toLowerCase();
  return (
    (msg.includes('does not exist') || msg.includes('no such table')) &&
    (msg.includes('model_catalog_entries') || msg.includes('model_catalog_refresh_runs'))
  );
}

function parseStringArray(val: unknown): string[] {
  const parsed = fromJsonText<unknown>(val, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((entry) => (typeof entry === 'string' ? entry.trim() : String(entry ?? '').trim()))
    .filter((entry) => entry.length > 0);
}

function parseOptionalPositiveInt(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function parseTimestampMs(val: unknown): number {
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? 0 : val.getTime();
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val;
  }
  if (typeof val === 'string' && val.trim()) {
    const ms = Date.parse(val.trim());
    return Number.isNaN(ms) ? 0 : ms;
  }
  return 0;
}

export async function ensureModelCatalogSchema(db: D1Database): Promise<void> {
  await d1Run(
    db,
    `CREATE TABLE IF NOT EXISTS model_catalog_entries (
      slug                VARCHAR(128) PRIMARY KEY,
      name                VARCHAR(200) NOT NULL,
      vendor              VARCHAR(128) NOT NULL,
      vendor_badge        VARCHAR(8)   NOT NULL,
      vendor_color        VARCHAR(32)  NOT NULL,
      released_at         VARCHAR(7)   NOT NULL,
      is_new              INTEGER      NOT NULL DEFAULT 0 CHECK (is_new IN (0, 1)),
      category            VARCHAR(32)  NOT NULL,
      categories_json     TEXT         NOT NULL DEFAULT '[]',
      access_type         VARCHAR(32)  NOT NULL,
      has_free_tier       INTEGER      NOT NULL DEFAULT 0 CHECK (has_free_tier IN (0, 1)),
      pricing_tier        VARCHAR(32)  NOT NULL,
      official_url        TEXT         NOT NULL,
      platforms_json      TEXT         NOT NULL DEFAULT '[]',
      related_item_id     INTEGER,
      tagline_zh          TEXT         NOT NULL,
      tagline_en          TEXT         NOT NULL,
      what_it_does_zh     TEXT         NOT NULL,
      what_it_does_en     TEXT         NOT NULL,
      highlights_zh_json  TEXT         NOT NULL DEFAULT '[]',
      highlights_en_json  TEXT         NOT NULL DEFAULT '[]',
      how_to_use_zh       TEXT         NOT NULL,
      how_to_use_en       TEXT         NOT NULL,
      price_summary_zh    TEXT         NOT NULL,
      price_summary_en    TEXT         NOT NULL,
      price_detail_zh     TEXT         NOT NULL,
      price_detail_en     TEXT         NOT NULL,
      best_for_zh         TEXT         NOT NULL,
      best_for_en         TEXT         NOT NULL,
      source              VARCHAR(32)  NOT NULL DEFAULT 'curated',
      sort_order          INTEGER      NOT NULL DEFAULT 100,
      created_at          TEXT         NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at          TEXT         NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )`
  );
  await d1Run(
    db,
    `CREATE INDEX IF NOT EXISTS idx_model_catalog_entries_order
     ON model_catalog_entries (sort_order ASC, released_at DESC)`
  );
  await d1Run(
    db,
    `CREATE TABLE IF NOT EXISTS model_catalog_refresh_runs (
      id                      INTEGER PRIMARY KEY AUTOINCREMENT,
      run_date                TEXT         NOT NULL,
      status                  VARCHAR(32)  NOT NULL,
      discovered_items        INTEGER      NOT NULL DEFAULT 0,
      discovered_openrouter   INTEGER      NOT NULL DEFAULT 0,
      candidates_after_dedup  INTEGER      NOT NULL DEFAULT 0,
      inserted_count          INTEGER      NOT NULL DEFAULT 0,
      updated_count           INTEGER      NOT NULL DEFAULT 0,
      rejected_count          INTEGER      NOT NULL DEFAULT 0,
      llm_called              INTEGER      NOT NULL DEFAULT 0 CHECK (llm_called IN (0, 1)),
      llm_model               VARCHAR(128),
      error_message           TEXT,
      created_at              TEXT         NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )`
  );
  await d1Run(
    db,
    `CREATE INDEX IF NOT EXISTS idx_model_catalog_refresh_runs_date
     ON model_catalog_refresh_runs (run_date DESC, created_at DESC)`
  );
}

export async function seedModelCatalogIfEmpty(db: D1Database): Promise<number> {
  const countRow = await d1First<{ cnt: number | string }>(
    db,
    'SELECT COUNT(*) AS cnt FROM model_catalog_entries'
  );
  if (Number(countRow?.cnt ?? 0) > 0) {
    return 0;
  }

  const seedTimestamp = `${MODEL_CATALOG_UPDATED_AT}T00:00:00.000Z`;
  const insertSql = `
    INSERT INTO model_catalog_entries (
      slug, name, vendor, vendor_badge, vendor_color, released_at, is_new, category,
      categories_json, access_type, has_free_tier, pricing_tier, official_url, platforms_json,
      related_item_id, tagline_zh, tagline_en, what_it_does_zh, what_it_does_en,
      highlights_zh_json, highlights_en_json, how_to_use_zh, how_to_use_en,
      price_summary_zh, price_summary_en, price_detail_zh, price_detail_en,
      best_for_zh, best_for_en, source, sort_order, created_at, updated_at
    ) VALUES (${Array.from({ length: 33 }, () => '?').join(', ')})
    ON CONFLICT (slug) DO NOTHING
  `;
  const statements = MODEL_CATALOG.map((model, idx) => ({
    sql: insertSql,
    params: [
      model.slug,
      model.name,
      model.vendor,
      model.vendorBadge,
      model.vendorColor,
      model.releasedAt,
      toBoolInt(model.isNew),
      model.category,
      toStringArrayJson(model.categories),
      model.accessType,
      toBoolInt(model.hasFreeTier),
      model.pricingTier,
      model.officialUrl,
      toStringArrayJson(model.platforms),
      model.relatedItemId,
      model.taglineZh,
      model.taglineEn,
      model.whatItDoesZh,
      model.whatItDoesEn,
      toJsonText(model.highlightsZh),
      toJsonText(model.highlightsEn),
      model.howToUseZh,
      model.howToUseEn,
      model.priceSummaryZh,
      model.priceSummaryEn,
      model.priceDetailZh,
      model.priceDetailEn,
      model.bestForZh,
      model.bestForEn,
      'curated',
      CURATED_SEED_SORT_ORDER_BASE + 1 + idx,
      seedTimestamp,
      seedTimestamp,
    ],
  }));

  const results = await d1Batch(db, statements);
  const insertedCount = results.reduce((sum, result) => sum + Number(result.meta?.changes ?? 0), 0);
  return insertedCount > 0 ? insertedCount : MODEL_CATALOG.length;
}

export function mapModelCatalogRow(
  row: DbRow,
  nowMs: number = Date.now()
): LoadedModelCatalogEntry | null {
  const slug = typeof row.slug === 'string' ? row.slug.trim() : '';
  const name = typeof row.name === 'string' ? row.name.trim() : '';
  const vendor = typeof row.vendor === 'string' ? row.vendor.trim() : '';
  const releasedAt = typeof row.released_at === 'string' ? row.released_at.trim() : '';
  const officialUrl = typeof row.official_url === 'string' ? row.official_url.trim() : '';
  const rawCategory = typeof row.category === 'string' ? row.category.trim() : '';
  const rawAccessType = typeof row.access_type === 'string' ? row.access_type.trim() : '';
  const rawPricingTier = typeof row.pricing_tier === 'string' ? row.pricing_tier.trim() : '';

  if (
    !slug ||
    !name ||
    !vendor ||
    !releasedAt ||
    !officialUrl ||
    !VALID_MODEL_CATEGORIES.has(rawCategory as ModelCategoryCode) ||
    !VALID_MODEL_ACCESS_TYPES.has(rawAccessType as ModelAccessType) ||
    !VALID_MODEL_PRICING_TIERS.has(rawPricingTier as ModelPricingTier)
  ) {
    return null;
  }

  const category = rawCategory as ModelCategoryCode;
  const accessType = rawAccessType as ModelAccessType;
  const pricingTier = rawPricingTier as ModelPricingTier;
  const rawCategories = parseStringArray(row.categories_json).filter((cat) =>
    VALID_MODEL_CATEGORIES.has(cat as ModelCategoryCode)
  ) as ModelCategoryCode[];
  const categories = rawCategories.includes(category)
    ? rawCategories
    : [category, ...rawCategories];

  const platforms = parseStringArray(row.platforms_json).filter((plat) =>
    VALID_MODEL_PLATFORMS.has(plat as ModelPlatform)
  ) as ModelPlatform[];

  const highlightsZh = parseStringArray(row.highlights_zh_json);
  const highlightsEn = parseStringArray(row.highlights_en_json);
  const source =
    typeof row.source === 'string' && row.source.trim() ? row.source.trim() : 'curated';
  const rawSortOrder = Number(row.sort_order);
  const sortOrder = Number.isFinite(rawSortOrder) ? Math.trunc(rawSortOrder) : 100;
  const vendorBadge =
    typeof row.vendor_badge === 'string' && row.vendor_badge.trim()
      ? row.vendor_badge.trim()
      : vendor.slice(0, 1);
  const vendorColor =
    typeof row.vendor_color === 'string' && row.vendor_color.trim()
      ? row.vendor_color.trim()
      : 'slate';

  const relatedItemId = parseOptionalPositiveInt(row.related_item_id);
  const item: ModelCatalogItem = {
    slug,
    name,
    vendor,
    vendorBadge,
    vendorColor,
    releasedAt,
    isNew: computeRollingIsNew(releasedAt, fromBoolInt(row.is_new), source, nowMs),
    category,
    categories,
    accessType,
    hasFreeTier: pricingTier === 'free' || pricingTier === 'freemium',
    pricingTier,
    officialUrl,
    platforms: platforms.length > 0 ? platforms : ['web'],
    relatedItemId: source === 'curated' && LEGACY_CURATED_LINKS.get(slug) === relatedItemId
      ? null
      : relatedItemId,
    taglineZh: String(row.tagline_zh ?? '').trim(),
    taglineEn: String(row.tagline_en ?? '').trim(),
    whatItDoesZh: String(row.what_it_does_zh ?? '').trim(),
    whatItDoesEn: String(row.what_it_does_en ?? '').trim(),
    highlightsZh,
    highlightsEn,
    howToUseZh: String(row.how_to_use_zh ?? '').trim(),
    howToUseEn: String(row.how_to_use_en ?? '').trim(),
    priceSummaryZh: String(row.price_summary_zh ?? '').trim(),
    priceSummaryEn: String(row.price_summary_en ?? '').trim(),
    priceDetailZh: String(row.price_detail_zh ?? '').trim(),
    priceDetailEn: String(row.price_detail_en ?? '').trim(),
    bestForZh: String(row.best_for_zh ?? '').trim(),
    bestForEn: String(row.best_for_en ?? '').trim(),
  };

  return {
    item,
    source,
    sortOrder,
    createdAtMs: parseTimestampMs(row.created_at),
    updatedDate: formatDateOnlyUtc(row.updated_at),
  };
}

export function sortLoadedCatalogEntries(
  entries: readonly LoadedModelCatalogEntry[]
): LoadedModelCatalogEntry[] {
  return [...entries].sort((a, b) => {
    if (a.item.isNew !== b.item.isNew) {
      return a.item.isNew ? -1 : 1;
    }
    if (a.item.releasedAt !== b.item.releasedAt) {
      return b.item.releasedAt.localeCompare(a.item.releasedAt);
    }
    if (a.sortOrder !== b.sortOrder) {
      return a.sortOrder - b.sortOrder;
    }
    if (a.createdAtMs !== b.createdAtMs) {
      return b.createdAtMs - a.createdAtMs;
    }
    return a.item.slug.localeCompare(b.item.slug);
  });
}

/**
 * Returns the latest successful catalog refresh date (YYYY-MM-DD), falling back to MODEL_CATALOG_UPDATED_AT.
 */
export async function queryModelsCatalogUpdatedAt(db: D1Database): Promise<string> {
  const row = await d1First<{ run_date?: unknown }>(
    db,
    `SELECT run_date
     FROM model_catalog_refresh_runs
     WHERE status = 'ok'
     ORDER BY run_date DESC, created_at DESC
     LIMIT 1`
  );
  if (!row) {
    return MODEL_CATALOG_UPDATED_AT;
  }
  const latestRunDate = formatDateOnlyUtc(row.run_date);
  return maxIsoDate([latestRunDate, MODEL_CATALOG_UPDATED_AT], MODEL_CATALOG_UPDATED_AT);
}

export const DEFAULT_MODELS_CACHE_VERSION = '0';

// 目录写入、关联文章可见性与最近成功刷新共同确定版本，站点地图还依赖内容版本。
export async function resolveModelsCatalogCacheVersion(
  db: D1Database,
  includeContent = false
): Promise<string | null> {
  const row = await d1First<{ content: number; models: number; id: number | null; run_date: string | null }>(
    db,
    `SELECT v.content, v.models, r.id, r.run_date
     FROM content_cache_version v
     LEFT JOIN model_catalog_refresh_runs r ON r.id = (
       SELECT id FROM model_catalog_refresh_runs WHERE status = 'ok' ORDER BY id DESC LIMIT 1
     )
     WHERE v.id = 1`
  );
  if (!row) return null;
  const runDate = formatDateOnlyUtc(row.run_date) ?? MODEL_CATALOG_UPDATED_AT;
  const refresh = row.id === null ? DEFAULT_MODELS_CACHE_VERSION : `${runDate}-r${row.id}`;
  const version = `${refresh}-m${row.models}`;
  return includeContent ? `${version}-c${row.content}` : version;
}

function buildStaticCatalogWithRollingNew(nowMs: number): ModelCatalogItem[] {
  return MODEL_CATALOG.map((model) => ({
    ...model,
    isNew: computeRollingIsNew(model.releasedAt, model.isNew, 'curated', nowMs),
  }));
}

export async function loadModelCatalog(
  env: Partial<WorkerEnv>,
  query: ModelCatalogQuery = {},
  options?: { nowMs?: number; dbOverride?: D1Database }
): Promise<LoadModelCatalogResult> {
  const nowMs =
    typeof options?.nowMs === 'number' && Number.isFinite(options.nowMs)
      ? options.nowMs
      : Date.now();

  if (!options?.dbOverride && !env.DB) {
    return {
      response: filterModelCatalog(
        buildStaticCatalogWithRollingNew(nowMs),
        query,
        MODEL_CATALOG_UPDATED_AT
      ),
      fromFallback: true,
    };
  }

  try {
    const db = options?.dbOverride ?? getD1(env as WorkerEnv);
    let rows: DbRow[];
    try {
      rows = await d1All<DbRow>(db, 'SELECT * FROM model_catalog_entries');
    } catch (err) {
      if (!isUndefinedTableError(err)) {
        throw err;
      }
      await ensureModelCatalogSchema(db);
      await seedModelCatalogIfEmpty(db);
      rows = await d1All<DbRow>(db, 'SELECT * FROM model_catalog_entries');
    }

    if (rows.length === 0) {
      await seedModelCatalogIfEmpty(db);
      rows = await d1All<DbRow>(db, 'SELECT * FROM model_catalog_entries');
    }

    const rowArray = rows;
    if (rowArray.length === 0) {
      return {
        response: filterModelCatalog(
          buildStaticCatalogWithRollingNew(nowMs),
          query,
          MODEL_CATALOG_UPDATED_AT
        ),
        fromFallback: false,
      };
    }

    const mapped = rowArray
      .map((row) => mapModelCatalogRow(row, nowMs))
      .filter((entry): entry is LoadedModelCatalogEntry => entry !== null);

    if (mapped.length === 0) {
      throw new Error('No valid model_catalog_entries rows could be mapped');
    }

    // 与 /items/:id 的可见性保持一致，只按目录中的关联编号查找文章。
    if (mapped.some(({ item }) => item.relatedItemId !== null)) {
      const visible = await d1All<{ id: number }>(
        db,
        `SELECT i.id FROM items i
         LEFT JOIN item_analyses a ON a.item_id = i.id
         WHERE i.id IN (
           SELECT related_item_id FROM model_catalog_entries WHERE related_item_id IS NOT NULL
         ) AND LOWER(TRIM(COALESCE(a.verdict, ''))) <> 'skip'`
      );
      const visibleIds = new Set(visible.map(row => row.id));
      for (const { item } of mapped) {
        if (item.relatedItemId !== null && !visibleIds.has(item.relatedItemId)) {
          item.relatedItemId = null;
        }
      }
    }

    const latestRunDate = await queryModelsCatalogUpdatedAt(db).catch(
      () => MODEL_CATALOG_UPDATED_AT
    );
    const updatedAt = maxIsoDate(
      [latestRunDate, ...mapped.map((entry) => entry.updatedDate), MODEL_CATALOG_UPDATED_AT],
      MODEL_CATALOG_UPDATED_AT
    );
    const sortedItems = sortLoadedCatalogEntries(mapped).map((entry) => entry.item);

    return {
      response: filterModelCatalog(sortedItems, query, updatedAt),
      fromFallback: false,
    };
  } catch (err) {
    console.warn(
      '[fathom-worker] Dynamic model catalog load failed, falling back to static catalog:',
      err
    );
    return {
      response: filterModelCatalog(
        buildStaticCatalogWithRollingNew(nowMs),
        query,
        MODEL_CATALOG_UPDATED_AT
      ),
      fromFallback: true,
    };
  }
}
