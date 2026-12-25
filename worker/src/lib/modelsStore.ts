import { asJson, getSql, type SqlClient } from '../db';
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
    msg.includes('does not exist') &&
    (msg.includes('model_catalog_entries') || msg.includes('model_catalog_refresh_runs'))
  );
}

function parseStringArray(val: unknown): string[] {
  const parsed = asJson<unknown>(val, []);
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

export async function ensureModelCatalogSchema(sql: SqlClient): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS model_catalog_entries (
      slug                VARCHAR(128) PRIMARY KEY,
      name                VARCHAR(200) NOT NULL,
      vendor              VARCHAR(128) NOT NULL,
      vendor_badge        VARCHAR(8)   NOT NULL,
      vendor_color        VARCHAR(32)  NOT NULL,
      released_at         VARCHAR(7)   NOT NULL,
      is_new              BOOLEAN      NOT NULL DEFAULT FALSE,
      category            VARCHAR(32)  NOT NULL,
      categories_json     JSONB        NOT NULL DEFAULT '[]'::jsonb,
      access_type         VARCHAR(32)  NOT NULL,
      has_free_tier       BOOLEAN      NOT NULL DEFAULT FALSE,
      pricing_tier        VARCHAR(32)  NOT NULL,
      official_url        TEXT         NOT NULL,
      platforms_json      JSONB        NOT NULL DEFAULT '[]'::jsonb,
      related_item_id     BIGINT,
      tagline_zh          TEXT         NOT NULL,
      tagline_en          TEXT         NOT NULL,
      what_it_does_zh     TEXT         NOT NULL,
      what_it_does_en     TEXT         NOT NULL,
      highlights_zh_json  JSONB        NOT NULL DEFAULT '[]'::jsonb,
      highlights_en_json  JSONB        NOT NULL DEFAULT '[]'::jsonb,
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
      created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_model_catalog_entries_order
    ON model_catalog_entries (sort_order ASC, released_at DESC)
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS model_catalog_refresh_runs (
      id                      BIGSERIAL PRIMARY KEY,
      run_date                DATE         NOT NULL,
      status                  VARCHAR(32)  NOT NULL,
      discovered_items        INTEGER      NOT NULL DEFAULT 0,
      discovered_openrouter   INTEGER      NOT NULL DEFAULT 0,
      candidates_after_dedup  INTEGER      NOT NULL DEFAULT 0,
      inserted_count          INTEGER      NOT NULL DEFAULT 0,
      updated_count           INTEGER      NOT NULL DEFAULT 0,
      rejected_count          INTEGER      NOT NULL DEFAULT 0,
      llm_called              BOOLEAN      NOT NULL DEFAULT FALSE,
      llm_model               VARCHAR(128),
      error_message           TEXT,
      created_at              TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_model_catalog_refresh_runs_date
    ON model_catalog_refresh_runs (run_date DESC, created_at DESC)
  `;
}

export async function seedModelCatalogIfEmpty(sql: SqlClient): Promise<number> {
  const countRows = await sql`
    SELECT COUNT(*)::int AS cnt FROM model_catalog_entries
  `;
  const existingCount =
    Array.isArray(countRows) && countRows[0]
      ? Number((countRows[0] as DbRow).cnt ?? 0)
      : 0;
  if (existingCount > 0) {
    return 0;
  }

  const seedTimestamp = `${MODEL_CATALOG_UPDATED_AT}T00:00:00.000Z`;
  const seedRecords = MODEL_CATALOG.map((model, idx) => ({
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
    sort_order: CURATED_SEED_SORT_ORDER_BASE + 1 + idx,
    created_at: seedTimestamp,
    updated_at: seedTimestamp,
  }));

  const inserted = await sql`
    INSERT INTO model_catalog_entries (
      slug,
      name,
      vendor,
      vendor_badge,
      vendor_color,
      released_at,
      is_new,
      category,
      categories_json,
      access_type,
      has_free_tier,
      pricing_tier,
      official_url,
      platforms_json,
      related_item_id,
      tagline_zh,
      tagline_en,
      what_it_does_zh,
      what_it_does_en,
      highlights_zh_json,
      highlights_en_json,
      how_to_use_zh,
      how_to_use_en,
      price_summary_zh,
      price_summary_en,
      price_detail_zh,
      price_detail_en,
      best_for_zh,
      best_for_en,
      source,
      sort_order,
      created_at,
      updated_at
    )
    SELECT
      x.slug,
      x.name,
      x.vendor,
      x.vendor_badge,
      x.vendor_color,
      x.released_at,
      x.is_new,
      x.category,
      x.categories_json,
      x.access_type,
      x.has_free_tier,
      x.pricing_tier,
      x.official_url,
      x.platforms_json,
      x.related_item_id,
      x.tagline_zh,
      x.tagline_en,
      x.what_it_does_zh,
      x.what_it_does_en,
      x.highlights_zh_json,
      x.highlights_en_json,
      x.how_to_use_zh,
      x.how_to_use_en,
      x.price_summary_zh,
      x.price_summary_en,
      x.price_detail_zh,
      x.price_detail_en,
      x.best_for_zh,
      x.best_for_en,
      x.source,
      x.sort_order,
      x.created_at,
      x.updated_at
    FROM jsonb_to_recordset(${JSON.stringify(seedRecords)}::jsonb) AS x(
      slug VARCHAR(128),
      name VARCHAR(200),
      vendor VARCHAR(128),
      vendor_badge VARCHAR(8),
      vendor_color VARCHAR(32),
      released_at VARCHAR(7),
      is_new BOOLEAN,
      category VARCHAR(32),
      categories_json JSONB,
      access_type VARCHAR(32),
      has_free_tier BOOLEAN,
      pricing_tier VARCHAR(32),
      official_url TEXT,
      platforms_json JSONB,
      related_item_id BIGINT,
      tagline_zh TEXT,
      tagline_en TEXT,
      what_it_does_zh TEXT,
      what_it_does_en TEXT,
      highlights_zh_json JSONB,
      highlights_en_json JSONB,
      how_to_use_zh TEXT,
      how_to_use_en TEXT,
      price_summary_zh TEXT,
      price_summary_en TEXT,
      price_detail_zh TEXT,
      price_detail_en TEXT,
      best_for_zh TEXT,
      best_for_en TEXT,
      source VARCHAR(32),
      sort_order INTEGER,
      created_at TIMESTAMPTZ,
      updated_at TIMESTAMPTZ
    )
    ON CONFLICT (slug) DO NOTHING
    RETURNING slug
  `;

  if (Array.isArray(inserted) && inserted.length > 0) {
    return inserted.length;
  }
  return MODEL_CATALOG.length;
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

  const item: ModelCatalogItem = {
    slug,
    name,
    vendor,
    vendorBadge,
    vendorColor,
    releasedAt,
    isNew: computeRollingIsNew(releasedAt, Boolean(row.is_new), source, nowMs),
    category,
    categories,
    accessType,
    hasFreeTier: pricingTier === 'free' || pricingTier === 'freemium',
    pricingTier,
    officialUrl,
    platforms: platforms.length > 0 ? platforms : ['web'],
    relatedItemId: parseOptionalPositiveInt(row.related_item_id),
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
 * Uses tagged-template SQL intentionally so sql.query-based unit test mocks remain isolated.
 */
export async function queryModelsCatalogUpdatedAt(sql: SqlClient): Promise<string> {
  const rows = await sql`
    SELECT run_date
    FROM model_catalog_refresh_runs
    WHERE status = 'ok'
    ORDER BY run_date DESC, created_at DESC
    LIMIT 1
  `;
  if (!Array.isArray(rows) || rows.length === 0) {
    return MODEL_CATALOG_UPDATED_AT;
  }
  const latestRunDate = formatDateOnlyUtc((rows[0] as DbRow)?.run_date);
  return maxIsoDate([latestRunDate, MODEL_CATALOG_UPDATED_AT], MODEL_CATALOG_UPDATED_AT);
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
  options?: { nowMs?: number; sqlOverride?: SqlClient }
): Promise<LoadModelCatalogResult> {
  const nowMs =
    typeof options?.nowMs === 'number' && Number.isFinite(options.nowMs)
      ? options.nowMs
      : Date.now();

  if (!options?.sqlOverride && !env.DATABASE_URL?.trim()) {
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
    const sql = options?.sqlOverride ?? getSql(env as WorkerEnv);
    let rows: unknown;
    try {
      rows = await sql`SELECT * FROM model_catalog_entries`;
    } catch (err) {
      if (!isUndefinedTableError(err)) {
        throw err;
      }
      await ensureModelCatalogSchema(sql);
      await seedModelCatalogIfEmpty(sql);
      rows = await sql`SELECT * FROM model_catalog_entries`;
    }

    if (!Array.isArray(rows)) {
      throw new Error('Unexpected non-array response from model_catalog_entries');
    }

    if (rows.length === 0) {
      await seedModelCatalogIfEmpty(sql);
      const reRead = await sql`SELECT * FROM model_catalog_entries`;
      if (!Array.isArray(reRead)) {
        throw new Error('Unexpected non-array response from model_catalog_entries');
      }
      rows = reRead;
    }

    const rowArray = rows as DbRow[];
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

    const latestRunDate = await queryModelsCatalogUpdatedAt(sql).catch(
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
