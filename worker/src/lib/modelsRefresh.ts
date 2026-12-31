import {
  d1All,
  d1Run,
  getD1,
  nowIso,
  toBoolInt,
  toJsonText,
  toStringArrayJson,
} from '../dbD1';
import type {
  ModelAccessType,
  ModelCatalogItem,
  ModelCatalogSource,
  ModelCategoryCode,
  ModelPlatform,
  ModelPricingTier,
  ModelsRefreshRunSummary,
  WorkerEnv,
} from '../types';
import {
  computeRollingIsNew,
  MODEL_CATALOG,
  MODEL_CATALOG_UPDATED_AT,
  VALID_MODEL_ACCESS_TYPES,
  VALID_MODEL_CATEGORIES,
  VALID_MODEL_PLATFORMS,
  VALID_MODEL_PRICING_TIERS,
  VALID_MODEL_VENDOR_COLORS,
} from './modelsCatalog';
import {
  AUTO_MODEL_SORT_ORDER,
  ensureModelCatalogSchema,
  formatDateOnlyUtc,
  maxIsoDate,
  seedModelCatalogIfEmpty,
} from './modelsStore';

type DbRow = Record<string, unknown>;

export const MODELS_ITEM_LOOKBACK_DAYS = 14;
export const MODELS_ITEM_MIN_SCORE = 70;
export const MODELS_ITEM_SCAN_LIMIT = 80;
export const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';
export const OPENROUTER_LOOKBACK_DAYS = 21;
export const OPENROUTER_FETCH_TIMEOUT_MS = 5_000;
export const MAX_LLM_CANDIDATES = 8;
export const MAX_UPSERT_PER_RUN = 3;
export const HTTP_LLM_TIMEOUT_MS = 90_000;
export const CRON_LLM_TIMEOUT_MS = 120_000;

export type ModelsRefreshTrigger = 'http' | 'cron';

export interface RunDailyModelsRefreshOptions {
  nowMs?: number;
  dbOverride?: D1Database;
  trigger?: ModelsRefreshTrigger;
  llmTimeoutMs?: number;
}

export function resolveModelsRefreshLlmTimeoutMs(
  options?: Pick<RunDailyModelsRefreshOptions, 'trigger' | 'llmTimeoutMs'>
): number {
  if (
    typeof options?.llmTimeoutMs === 'number' &&
    Number.isFinite(options.llmTimeoutMs) &&
    options.llmTimeoutMs > 0
  ) {
    return Math.floor(options.llmTimeoutMs);
  }
  return options?.trigger === 'cron' ? CRON_LLM_TIMEOUT_MS : HTTP_LLM_TIMEOUT_MS;
}

const DEFAULT_LLM_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_LLM_MODEL = 'gpt-4o-mini';
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const CJK_REGEX = /[\u4e00-\u9fff]/;
const LATIN_REGEX = /[a-zA-Z]/;
const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$/;
const RELEASED_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
const IPV4_REGEX = /^(?:\d{1,3}\.){3}\d{1,3}$/;

const FORBIDDEN_PROMO_PATTERNS: readonly RegExp[] = [
  /开源/,
  /\bopen[\s-]?source\b/i,
  /ljbclannad\/fathom/i,
  /github\.com\/ljbclannad/i,
];

const CURATED_SLUGS = new Set<string>(MODEL_CATALOG.map((item) => item.slug));

const MAJOR_VENDOR_OR_MODEL_REGEX =
  /\b(?:openai|gpt(?:-[0-9a-z.]+|\s+\d)?|chatgpt|sora|codex|o[134](?:-[a-z0-9.]+)?|anthropic|claude|google|deepmind|gemini|veo|imagen|gemma|deepseek|alibaba|qwen|wan\s*\d|meta|llama|xai|grok|moonshot|kimi|bytedance|doubao|seedance|seedream|zhipu|glm(?:-[0-9.]+|\s*\d)?|minimax|hailuo|kuaishou|kling|mistral|codestral|pixtral|devstral|stepfun|baidu|ernie|tencent|hunyuan|cohere|command\s*[ar]|runway|midjourney|flux|elevenlabs)\b|通义千问|月之暗面|豆包|智谱|海螺|可灵|阶跃|文心|混元/i;

const EN_LAUNCH_SIGNAL_REGEX =
  /\b(?:introducing|announcing|releasing|release|launching|unveiling|meet|model\s+card|system\s+card|flagship\s+model|new\s+model|reasoning\s+model|video\s+model|image\s+model|voice\s+model|multimodal\s+model)\b/i;

const ZH_LAUNCH_SIGNAL_REGEX =
  /发布|推出|上线|新一代|新模型|模型卡|系统卡|正式版/;

const EXPLICIT_VERSIONED_MODEL_REGEX =
  /\b(?:gpt[-\s]?(?:4\.5|5|6)(?:\.\d+)?|claude[-\s]?(?:4|5)(?:\.\d+)?(?:\s+(?:opus|sonnet|haiku))?|gemini[-\s]?(?:2\.5|3|4)(?:\.\d+)?(?:\s+(?:pro|flash|ultra|neon))?|deepseek[-\s]?(?:v[345]|r[23])(?:\.\d+)?|qwen[-\s]?(?:2\.5|3|4)(?:\.\d+)?|llama[-\s]?(?:4|5)(?:\.\d+)?|grok[-\s]?(?:3|4|5)(?:\.\d+)?|kimi[-\s]?k[23](?:\.\d+)?|glm[-\s]?[45](?:\.\d+)?|kling[-\s]?[23](?:\.\d+)?|sora[-\s]?[23](?:\.\d+)?|veo[-\s]?[34](?:\.\d+)?|mistral\s+large\s+[34])\b/i;

const NON_MODEL_NOISE_REGEX =
  /\b(?:awesome-|mcp\s+server|sdk\b|wrapper\b|vscode\s+extension|tutorial|how\s+to\s+build|partners?\s+with|partnership|acquisition|acquires?|hiring|careers?|board\s+of\s+directors|summit|webinar|podcast|case\s+study|customer\s+story|funding\s+round)\b/i;

const OPENROUTER_VENDOR_META: Readonly<
  Record<string, { vendor: string; officialUrl: string; accessType: ModelAccessType }>
> = {
  openai: { vendor: 'OpenAI', officialUrl: 'https://chatgpt.com/', accessType: 'overseas' },
  anthropic: { vendor: 'Anthropic', officialUrl: 'https://claude.ai/', accessType: 'overseas' },
  google: { vendor: 'Google', officialUrl: 'https://gemini.google.com/', accessType: 'overseas' },
  deepseek: {
    vendor: 'DeepSeek',
    officialUrl: 'https://chat.deepseek.com/',
    accessType: 'direct_cn',
  },
  qwen: { vendor: '通义千问 / Qwen', officialUrl: 'https://chat.qwen.ai/', accessType: 'direct_cn' },
  'meta-llama': {
    vendor: 'Meta',
    officialUrl: 'https://www.meta.ai/',
    accessType: 'overseas',
  },
  'x-ai': { vendor: 'xAI', officialUrl: 'https://grok.com/', accessType: 'overseas' },
  moonshotai: {
    vendor: '月之暗面 / Moonshot',
    officialUrl: 'https://www.kimi.com/',
    accessType: 'direct_cn',
  },
  bytedance: {
    vendor: '字节跳动',
    officialUrl: 'https://www.doubao.com/',
    accessType: 'direct_cn',
  },
  'bytedance-seed': {
    vendor: '字节跳动',
    officialUrl: 'https://www.doubao.com/',
    accessType: 'direct_cn',
  },
  'z-ai': { vendor: '智谱 AI', officialUrl: 'https://chatglm.cn/', accessType: 'direct_cn' },
  thudm: { vendor: '智谱 AI', officialUrl: 'https://chatglm.cn/', accessType: 'direct_cn' },
  minimax: {
    vendor: 'MiniMax',
    officialUrl: 'https://hailuoai.com/',
    accessType: 'direct_cn',
  },
  mistralai: {
    vendor: 'Mistral',
    officialUrl: 'https://chat.mistral.ai/',
    accessType: 'overseas',
  },
  cohere: {
    vendor: 'Cohere',
    officialUrl: 'https://coral.cohere.com/',
    accessType: 'overseas',
  },
  stepfun: {
    vendor: '阶跃星辰',
    officialUrl: 'https://yuewen.cn/',
    accessType: 'direct_cn',
  },
  baidu: {
    vendor: '百度',
    officialUrl: 'https://yiyan.baidu.com/',
    accessType: 'direct_cn',
  },
  tencent: {
    vendor: '腾讯',
    officialUrl: 'https://yuanbao.tencent.com/',
    accessType: 'direct_cn',
  },
};

const OPENROUTER_SKIP_SUFFIXES: readonly string[] = [
  ':free',
  ':beta',
  ':extended',
  ':thinking',
  ':nitro',
  ':floor',
  ':online',
  ':exacto',
];

const OPENROUTER_UTILITY_REGEX =
  /\b(?:embed|embedding|rerank|moderation|guard|whisper|tts|transcribe|router|auto)\b/i;

export interface ExistingCatalogIdentity {
  slug: string;
  name: string;
  relatedItemId: number | null;
  source: string;
}

export interface ModelDiscoveryCandidate {
  source: Exclude<ModelCatalogSource, 'curated'>;
  name: string;
  slugHint: string;
  vendorHint: string;
  accessHint?: ModelAccessType;
  releasedAt: string;
  url: string;
  relatedItemId: number | null;
  summary: string;
  score: number | null;
  pricingHint?: string;
  modalityHint?: string;
}

export interface SynthesizedModelEntry {
  model: ModelCatalogItem;
  source: Exclude<ModelCatalogSource, 'curated'>;
}

export interface ModelValidationContext {
  curatedSlugs: ReadonlySet<string>;
  allowedRelatedItemIds: ReadonlySet<number>;
  seenSlugs: Set<string>;
}

function truncateText(raw: string | null | undefined, max: number): string {
  const cleaned = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length <= max ? cleaned : `${cleaned.slice(0, max - 1)}…`;
}

function stripCodeFences(text: string): string {
  let trimmed = text.trim();
  if (trimmed.startsWith('```')) {
    const firstNewline = trimmed.indexOf('\n');
    if (firstNewline > 0) {
      trimmed = trimmed.slice(firstNewline + 1);
    }
    if (trimmed.endsWith('```')) {
      trimmed = trimmed.slice(0, -3);
    }
  }
  return trimmed.trim();
}

function toReleasedMonthUtc(val: unknown, fallbackMs: number): string {
  let d: Date;
  if (val instanceof Date) {
    d = val;
  } else if (typeof val === 'number' && Number.isFinite(val)) {
    const ms = val < 10_000_000_000 ? val * 1000 : val;
    d = new Date(ms);
  } else if (typeof val === 'string' && val.trim()) {
    d = new Date(val.trim());
  } else {
    d = new Date(fallbackMs);
  }
  if (Number.isNaN(d.getTime())) {
    d = new Date(fallbackMs);
  }
  return d.toISOString().slice(0, 7);
}

function slugifyHint(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
}

export function normalizeModelKey(raw: string | null | undefined): string {
  if (!raw) return '';
  const cleaned = raw
    .toLowerCase()
    .replace(
      /\b(?:introducing|announcing|releasing|launching|unveiling|meet|new)\b/g,
      ' '
    )
    .replace(/[^\p{L}\p{N}]+/gu, '');
  return cleaned;
}

export function isModelLaunchItemCandidate(row: DbRow): boolean {
  const title = String(row.title ?? '').trim();
  const titleZh = String(row.title_zh ?? '').trim();
  const summary = String(row.summary_zh ?? row.summary_en ?? row.one_liner ?? '').trim();
  const sourceName = String(row.source_name ?? '').trim();
  const combinedTitle = `${title} ${titleZh}`.trim();
  if (!combinedTitle) return false;

  if (NON_MODEL_NOISE_REGEX.test(combinedTitle)) {
    return false;
  }

  const vendorCorpus = `${combinedTitle} ${sourceName}`;
  if (!MAJOR_VENDOR_OR_MODEL_REGEX.test(vendorCorpus)) {
    return false;
  }

  const launchCorpus = `${combinedTitle} ${summary}`;
  return (
    EN_LAUNCH_SIGNAL_REGEX.test(launchCorpus) ||
    ZH_LAUNCH_SIGNAL_REGEX.test(launchCorpus) ||
    EXPLICIT_VERSIONED_MODEL_REGEX.test(combinedTitle)
  );
}

function mapItemRowToCandidate(row: DbRow, nowMs: number): ModelDiscoveryCandidate | null {
  const id = Number(row.id);
  const title = String(row.title ?? '').trim();
  const canonicalUrl = String(row.canonical_url ?? '').trim();
  if (!Number.isSafeInteger(id) || id <= 0 || !title || !canonicalUrl) {
    return null;
  }
  const titleZh = String(row.title_zh ?? '').trim();
  const summary = truncateText(
    String(row.summary_zh ?? row.one_liner ?? row.summary_en ?? row.raw_summary ?? ''),
    300
  );
  const scoreVal = Number(row.score);
  return {
    source: 'auto_item',
    name: titleZh ? `${title} / ${titleZh}` : title,
    slugHint: slugifyHint(title),
    vendorHint: String(row.source_name ?? '').trim(),
    releasedAt: toReleasedMonthUtc(row.published_at ?? row.fetched_at, nowMs),
    url: canonicalUrl,
    relatedItemId: id,
    summary,
    score: Number.isFinite(scoreVal) ? Math.round(scoreVal) : null,
  };
}

export async function queryModelCandidateItems(
  db: D1Database,
  nowMs: number = Date.now()
): Promise<ModelDiscoveryCandidate[]> {
  const cutoffIso = new Date(nowMs - MODELS_ITEM_LOOKBACK_DAYS * MS_PER_DAY).toISOString();
  const rows = await d1All<DbRow>(
    db,
    `SELECT
      i.id,
      i.title,
      i.canonical_url,
      i.raw_summary,
      i.published_at,
      i.fetched_at,
      s.name AS source_name,
      a.title_zh,
      a.summary_zh,
      a.summary_en,
      a.one_liner,
      a.score
    FROM items i
    INNER JOIN item_analyses a ON a.item_id = i.id
    LEFT JOIN sources s ON s.id = i.source_id
    WHERE COALESCE(i.published_at, i.fetched_at) >= ?
      AND LOWER(COALESCE(a.verdict, '')) <> 'skip'
      AND COALESCE(a.score, 0) >= ?
    ORDER BY COALESCE(a.score, 0) DESC, COALESCE(i.published_at, i.fetched_at) DESC
    LIMIT ?`,
    [cutoffIso, MODELS_ITEM_MIN_SCORE, MODELS_ITEM_SCAN_LIMIT]
  );

  return rows
    .filter(isModelLaunchItemCandidate)
    .map((row) => mapItemRowToCandidate(row, nowMs))
    .filter((entry): entry is ModelDiscoveryCandidate => entry !== null);
}

function buildPricingHint(pricing: unknown): string | undefined {
  if (!pricing || typeof pricing !== 'object') return undefined;
  const obj = pricing as Record<string, unknown>;
  const prompt = Number(obj.prompt);
  const completion = Number(obj.completion);
  if (!Number.isFinite(prompt) || !Number.isFinite(completion)) {
    return undefined;
  }
  if (prompt === 0 && completion === 0) {
    return 'free API tier listed on OpenRouter';
  }
  const perMIn = (prompt * 1_000_000).toFixed(2);
  const perMOut = (completion * 1_000_000).toFixed(2);
  return `API ~$${perMIn}/M input, $${perMOut}/M output`;
}

function buildModalityHint(architecture: unknown): string | undefined {
  if (!architecture || typeof architecture !== 'object') return undefined;
  const obj = architecture as Record<string, unknown>;
  const modality = typeof obj.modality === 'string' ? obj.modality.trim() : '';
  return modality || undefined;
}

export async function fetchOpenRouterCandidates(
  nowMs: number = Date.now()
): Promise<{ candidates: ModelDiscoveryCandidate[]; error: string | null }> {
  try {
    const response = await fetch(OPENROUTER_MODELS_URL, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Fathom-Radar/1.0',
      },
      signal: AbortSignal.timeout(OPENROUTER_FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      const error = `OpenRouter HTTP ${response.status}`;
      console.warn(`[fathom-worker] ${error} during daily models refresh (non-fatal)`);
      return { candidates: [], error };
    }

    const payload = (await response.json()) as { data?: unknown };
    if (!Array.isArray(payload?.data)) {
      return { candidates: [], error: 'OpenRouter returned unexpected payload shape' };
    }

    const minCreatedMs = nowMs - OPENROUTER_LOOKBACK_DAYS * MS_PER_DAY;
    const maxCreatedMs = nowMs + MS_PER_DAY;
    const candidates: ModelDiscoveryCandidate[] = [];

    for (const raw of payload.data) {
      if (!raw || typeof raw !== 'object') continue;
      const entry = raw as Record<string, unknown>;
      const id = typeof entry.id === 'string' ? entry.id.trim() : '';
      if (!id || !id.includes('/')) continue;

      const lowerId = id.toLowerCase();
      if (OPENROUTER_SKIP_SUFFIXES.some((suffix) => lowerId.endsWith(suffix))) {
        continue;
      }

      const [prefixRaw, modelPartRaw] = id.split('/', 2);
      const prefix = prefixRaw.toLowerCase();
      const vendorMeta = OPENROUTER_VENDOR_META[prefix];
      if (!vendorMeta) continue;

      const rawName = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : modelPartRaw;
      const cleanName = rawName.includes(':') ? rawName.split(':').slice(1).join(':').trim() : rawName;
      if (!cleanName) continue;

      if (OPENROUTER_UTILITY_REGEX.test(lowerId) || OPENROUTER_UTILITY_REGEX.test(cleanName)) {
        continue;
      }

      const createdNum = Number(entry.created);
      if (!Number.isFinite(createdNum) || createdNum <= 0) continue;
      const createdMs = createdNum < 10_000_000_000 ? createdNum * 1000 : createdNum;
      if (createdMs < minCreatedMs || createdMs > maxCreatedMs) continue;

      const description = truncateText(
        typeof entry.description === 'string' ? entry.description : '',
        300
      );

      candidates.push({
        source: 'auto_openrouter',
        name: cleanName,
        slugHint: slugifyHint(modelPartRaw),
        vendorHint: vendorMeta.vendor,
        accessHint: vendorMeta.accessType,
        releasedAt: toReleasedMonthUtc(createdMs, nowMs),
        url: vendorMeta.officialUrl,
        relatedItemId: null,
        summary: description || `${vendorMeta.vendor} newly released model ${cleanName}.`,
        score: null,
        pricingHint: buildPricingHint(entry.pricing),
        modalityHint: buildModalityHint(entry.architecture),
      });
    }

    return { candidates, error: null };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    console.warn(`[fathom-worker] OpenRouter fetch failed during daily models refresh: ${error}`);
    return { candidates: [], error };
  }
}

export function deduplicateDiscoveryCandidates(
  itemCandidates: readonly ModelDiscoveryCandidate[],
  openRouterCandidates: readonly ModelDiscoveryCandidate[],
  existingEntries: readonly ExistingCatalogIdentity[]
): ModelDiscoveryCandidate[] {
  const existingRelatedItemIds = new Set<number>();
  const existingExactKeys = new Set<string>();
  const existingSpecificKeys: string[] = [];

  for (const existing of existingEntries) {
    if (
      typeof existing.relatedItemId === 'number' &&
      Number.isSafeInteger(existing.relatedItemId) &&
      existing.relatedItemId > 0
    ) {
      existingRelatedItemIds.add(existing.relatedItemId);
    }

    const slugKey = normalizeModelKey(existing.slug);
    const fullNameKey = normalizeModelKey(existing.name);
    const baseName = existing.name.split(/[（(]/)[0]?.trim() ?? '';
    const baseNameKey = normalizeModelKey(baseName);

    for (const key of [slugKey, fullNameKey, baseNameKey]) {
      if (key) {
        existingExactKeys.add(key);
      }
    }

    const isSpecific =
      existing.source !== 'curated' ||
      existing.slug.includes('-') ||
      /\d/.test(existing.slug);
    if (isSpecific && slugKey.length >= 8) {
      existingSpecificKeys.push(slugKey);
    }
  }

  const isDuplicateOfExisting = (candidate: ModelDiscoveryCandidate): boolean => {
    if (
      candidate.relatedItemId !== null &&
      existingRelatedItemIds.has(candidate.relatedItemId)
    ) {
      return true;
    }

    const primaryName = candidate.name.split('/')[0]?.trim() ?? candidate.name;
    const altName = candidate.name.includes('/')
      ? candidate.name.split('/').slice(1).join('/').trim()
      : '';
    const candidateKeys = [
      normalizeModelKey(candidate.slugHint),
      normalizeModelKey(primaryName),
      normalizeModelKey(altName),
      normalizeModelKey(candidate.name),
    ].filter(Boolean);

    for (const key of candidateKeys) {
      if (existingExactKeys.has(key)) {
        return true;
      }
      if (existingSpecificKeys.some((spec) => key.includes(spec))) {
        return true;
      }
    }
    return false;
  };

  const mergedByKey = new Map<string, ModelDiscoveryCandidate>();

  const ingestCandidate = (candidate: ModelDiscoveryCandidate) => {
    if (isDuplicateOfExisting(candidate)) {
      return;
    }
    const primaryName = candidate.name.split('/')[0]?.trim() ?? candidate.name;
    const dedupKey = normalizeModelKey(candidate.slugHint || primaryName);
    if (!dedupKey) {
      return;
    }

    const existing = mergedByKey.get(dedupKey);
    if (!existing) {
      mergedByKey.set(dedupKey, { ...candidate });
      return;
    }

    const merged: ModelDiscoveryCandidate =
      existing.source === 'auto_item'
        ? {
            ...existing,
            source: candidate.source === 'auto_openrouter' ? 'auto_merged' : existing.source,
            pricingHint: existing.pricingHint ?? candidate.pricingHint,
            modalityHint: existing.modalityHint ?? candidate.modalityHint,
            accessHint: existing.accessHint ?? candidate.accessHint,
          }
        : {
            ...candidate,
            source: candidate.source === 'auto_item' ? 'auto_merged' : existing.source,
            pricingHint: candidate.pricingHint ?? existing.pricingHint,
            modalityHint: candidate.modalityHint ?? existing.modalityHint,
            accessHint: candidate.accessHint ?? existing.accessHint,
          };
    mergedByKey.set(dedupKey, merged);
  };

  for (const item of itemCandidates) {
    ingestCandidate(item);
  }
  for (const orItem of openRouterCandidates) {
    ingestCandidate(orItem);
  }

  return Array.from(mergedByKey.values())
    .sort((a, b) => {
      const aHasItem = a.relatedItemId !== null ? 1 : 0;
      const bHasItem = b.relatedItemId !== null ? 1 : 0;
      if (aHasItem !== bHasItem) return bHasItem - aHasItem;
      const scoreDiff = (b.score ?? 0) - (a.score ?? 0);
      if (scoreDiff !== 0) return scoreDiff;
      return b.releasedAt.localeCompare(a.releasedAt);
    })
    .slice(0, MAX_LLM_CANDIDATES);
}

function isSafeHttpsOfficialUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('https://')) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes('.') || host === 'localhost' || host.endsWith('.local')) {
      return false;
    }
    if (IPV4_REGEX.test(host) || host.startsWith('[')) {
      return false;
    }
    if (/ljbclannad\/fathom/i.test(trimmed)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function readRequiredString(obj: Record<string, unknown>, key: string): string | null {
  const val = obj[key];
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readStringArray(
  obj: Record<string, unknown>,
  key: string,
  minItems: number,
  maxItems: number
): string[] | null {
  const val = obj[key];
  if (!Array.isArray(val)) return null;
  const cleaned = val
    .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
    .filter((entry) => entry.length > 0)
    .slice(0, maxItems);
  return cleaned.length >= minItems ? cleaned : null;
}

function containsForbiddenPromoCopy(text: string): boolean {
  return FORBIDDEN_PROMO_PATTERNS.some((pattern) => pattern.test(text));
}

export function validateAndSanitizeLlmModel(
  raw: unknown,
  context: ModelValidationContext,
  nowMs: number = Date.now()
): { valid: true; model: ModelCatalogItem } | { valid: false; reason: string; slug?: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, reason: 'entry is not an object' };
  }
  const obj = raw as Record<string, unknown>;

  const rawSlug = typeof obj.slug === 'string' ? obj.slug.trim().toLowerCase() : '';
  if (!SLUG_REGEX.test(rawSlug)) {
    return { valid: false, reason: `invalid slug format: ${rawSlug || '(empty)'}`, slug: rawSlug };
  }
  if (context.curatedSlugs.has(rawSlug)) {
    return { valid: false, reason: `refusing to overwrite curated slug: ${rawSlug}`, slug: rawSlug };
  }
  if (context.seenSlugs.has(rawSlug)) {
    return { valid: false, reason: `duplicate slug in LLM batch: ${rawSlug}`, slug: rawSlug };
  }

  if (!isSafeHttpsOfficialUrl(obj.officialUrl)) {
    return { valid: false, reason: 'officialUrl must be a valid public https:// URL', slug: rawSlug };
  }
  const officialUrl = obj.officialUrl.trim();

  const releasedAt = readRequiredString(obj, 'releasedAt');
  if (!releasedAt || !RELEASED_MONTH_REGEX.test(releasedAt)) {
    return { valid: false, reason: `invalid releasedAt: ${releasedAt ?? '(empty)'}`, slug: rawSlug };
  }

  const rawCategory = readRequiredString(obj, 'category');
  if (!rawCategory || !VALID_MODEL_CATEGORIES.has(rawCategory as ModelCategoryCode)) {
    return { valid: false, reason: `invalid category: ${rawCategory ?? '(empty)'}`, slug: rawSlug };
  }
  const category = rawCategory as ModelCategoryCode;

  if (!Array.isArray(obj.categories) || obj.categories.length === 0) {
    return { valid: false, reason: 'categories must be a non-empty array', slug: rawSlug };
  }
  const categoriesSet = new Set<ModelCategoryCode>();
  for (const entry of obj.categories) {
    if (typeof entry !== 'string' || !VALID_MODEL_CATEGORIES.has(entry.trim() as ModelCategoryCode)) {
      return { valid: false, reason: `invalid category in categories array: ${String(entry)}`, slug: rawSlug };
    }
    categoriesSet.add(entry.trim() as ModelCategoryCode);
  }
  categoriesSet.add(category);
  const categories = Array.from(categoriesSet).slice(0, 3);
  if (!categories.includes(category)) {
    categories[0] = category;
  }

  const rawAccessType = readRequiredString(obj, 'accessType');
  if (!rawAccessType || !VALID_MODEL_ACCESS_TYPES.has(rawAccessType as ModelAccessType)) {
    return { valid: false, reason: `invalid accessType: ${rawAccessType ?? '(empty)'}`, slug: rawSlug };
  }
  const accessType = rawAccessType as ModelAccessType;

  const rawPricingTier = readRequiredString(obj, 'pricingTier');
  if (!rawPricingTier || !VALID_MODEL_PRICING_TIERS.has(rawPricingTier as ModelPricingTier)) {
    return { valid: false, reason: `invalid pricingTier: ${rawPricingTier ?? '(empty)'}`, slug: rawSlug };
  }
  const pricingTier = rawPricingTier as ModelPricingTier;

  if (!Array.isArray(obj.platforms) || obj.platforms.length === 0) {
    return { valid: false, reason: 'platforms must be a non-empty array', slug: rawSlug };
  }
  const platformsSet = new Set<ModelPlatform>();
  for (const entry of obj.platforms) {
    if (typeof entry !== 'string' || !VALID_MODEL_PLATFORMS.has(entry.trim() as ModelPlatform)) {
      return { valid: false, reason: `invalid platform: ${String(entry)}`, slug: rawSlug };
    }
    platformsSet.add(entry.trim() as ModelPlatform);
  }
  const platforms = Array.from(platformsSet);

  const rawVendorColor = obj.vendorColor;
  let vendorColor = 'slate';
  if (rawVendorColor !== undefined && rawVendorColor !== null) {
    if (typeof rawVendorColor !== 'string') {
      return { valid: false, reason: 'invalid vendorColor type', slug: rawSlug };
    }
    const trimmedColor = rawVendorColor.trim().toLowerCase();
    if (trimmedColor) {
      if (!VALID_MODEL_VENDOR_COLORS.has(trimmedColor)) {
        return { valid: false, reason: `invalid vendorColor: ${trimmedColor}`, slug: rawSlug };
      }
      vendorColor = trimmedColor;
    }
  }

  const name = readRequiredString(obj, 'name');
  const vendor = readRequiredString(obj, 'vendor');
  const taglineZh = readRequiredString(obj, 'taglineZh');
  const taglineEn = readRequiredString(obj, 'taglineEn');
  const whatItDoesZh = readRequiredString(obj, 'whatItDoesZh');
  const whatItDoesEn = readRequiredString(obj, 'whatItDoesEn');
  const howToUseZh = readRequiredString(obj, 'howToUseZh');
  const howToUseEn = readRequiredString(obj, 'howToUseEn');
  const priceSummaryZh = readRequiredString(obj, 'priceSummaryZh');
  const priceSummaryEn = readRequiredString(obj, 'priceSummaryEn');
  const priceDetailZh = readRequiredString(obj, 'priceDetailZh');
  const priceDetailEn = readRequiredString(obj, 'priceDetailEn');
  const bestForZh = readRequiredString(obj, 'bestForZh');
  const bestForEn = readRequiredString(obj, 'bestForEn');
  const highlightsZh = readStringArray(obj, 'highlightsZh', 1, 3);
  const highlightsEn = readStringArray(obj, 'highlightsEn', 1, 3);

  if (
    !name ||
    !vendor ||
    !taglineZh ||
    !taglineEn ||
    !whatItDoesZh ||
    !whatItDoesEn ||
    !howToUseZh ||
    !howToUseEn ||
    !priceSummaryZh ||
    !priceSummaryEn ||
    !priceDetailZh ||
    !priceDetailEn ||
    !bestForZh ||
    !bestForEn ||
    !highlightsZh ||
    !highlightsEn
  ) {
    return { valid: false, reason: 'missing required bilingual fields', slug: rawSlug };
  }

  const zhCoreFields = [taglineZh, whatItDoesZh, howToUseZh, bestForZh, ...highlightsZh];
  const enCoreFields = [taglineEn, whatItDoesEn, howToUseEn, bestForEn, ...highlightsEn];
  if (!zhCoreFields.every((text) => CJK_REGEX.test(text))) {
    return { valid: false, reason: 'Chinese fields must contain CJK text', slug: rawSlug };
  }
  if (!enCoreFields.every((text) => LATIN_REGEX.test(text))) {
    return { valid: false, reason: 'English fields must contain Latin text', slug: rawSlug };
  }

  const rawBadge = typeof obj.vendorBadge === 'string' ? obj.vendorBadge.trim() : '';
  const vendorBadge = rawBadge ? Array.from(rawBadge).slice(0, 2).join('') : Array.from(vendor)[0] ?? '?';

  let relatedItemId: number | null = null;
  if (obj.relatedItemId !== null && obj.relatedItemId !== undefined && obj.relatedItemId !== '') {
    const parsedId = Number(obj.relatedItemId);
    if (
      Number.isSafeInteger(parsedId) &&
      parsedId > 0 &&
      context.allowedRelatedItemIds.has(parsedId)
    ) {
      relatedItemId = parsedId;
    }
  }

  const combinedCopy = [
    name,
    vendor,
    officialUrl,
    taglineZh,
    taglineEn,
    whatItDoesZh,
    whatItDoesEn,
    ...highlightsZh,
    ...highlightsEn,
    howToUseZh,
    howToUseEn,
    priceSummaryZh,
    priceSummaryEn,
    priceDetailZh,
    priceDetailEn,
    bestForZh,
    bestForEn,
  ].join('\n');

  if (containsForbiddenPromoCopy(combinedCopy)) {
    return { valid: false, reason: 'contains forbidden promo wording or repo URL', slug: rawSlug };
  }

  context.seenSlugs.add(rawSlug);

  return {
    valid: true,
    model: {
      slug: rawSlug,
      name: truncateText(name, 160),
      vendor: truncateText(vendor, 100),
      vendorBadge,
      vendorColor,
      releasedAt,
      isNew: computeRollingIsNew(releasedAt, true, 'auto_item', nowMs),
      category,
      categories,
      accessType,
      hasFreeTier: pricingTier === 'free' || pricingTier === 'freemium',
      pricingTier,
      officialUrl,
      platforms,
      relatedItemId,
      taglineZh,
      taglineEn,
      whatItDoesZh,
      whatItDoesEn,
      highlightsZh,
      highlightsEn,
      howToUseZh,
      howToUseEn,
      priceSummaryZh,
      priceSummaryEn,
      priceDetailZh,
      priceDetailEn,
      bestForZh,
      bestForEn,
    },
  };
}

function buildRefreshSystemPrompt(): string {
  return [
    'You are Fathom\'s plain-language AI model catalog editor.',
    'Review the candidate AI model announcements and select ONLY genuinely noteworthy, mainstream consumer- or developer-relevant NEW or major-version model releases (at most ' + MAX_UPSERT_PER_RUN + ' entries per run; return {"models": []} if none merit inclusion).',
    'Skip minor point patches, duplicate announcements of models already in the existing catalog, pure developer SDK wrappers, benchmarks without a new model, or obscure experimental weights.',
    'Write warm, plain-language bilingual descriptions (Simplified Chinese + concise English) avoiding geek jargon (never use MoE, TTFT, FP8, SWE-Bench, Context Window, MCP, Agent Harness, or tokens/sec).',
    'Hard rules:',
    '- Never mention "开源", "open-source", "open source", or any GitHub repository URL belonging to Fathom.',
    '- Every officialUrl MUST be a valid public https:// product homepage URL (never http:// or localhost).',
    '- category & categories elements MUST be from: chat, coding, image_video, voice_realtime, computer_use.',
    '- accessType MUST be: direct_cn (usable directly from China) or overseas.',
    '- pricingTier MUST be: free, freemium, paid, or preview.',
    '- platforms elements MUST be from: web, mobile, desktop, api.',
    '- vendorColor MUST be from: blue, emerald, violet, indigo, amber, slate, sky, zinc, rose, teal, orange, cyan.',
    '- slug MUST be lowercase kebab-case ASCII (e.g. "deepseek-v4", "claude-4-5-sonnet").',
    '- releasedAt MUST be YYYY-MM.',
    '- relatedItemId MUST copy the exact numeric relatedItemId from the matching candidate (or null if none).',
    '- Return ONLY valid JSON matching: {"models":[{"slug":"...","name":"...","vendor":"...","vendorBadge":"...","vendorColor":"...","releasedAt":"YYYY-MM","category":"...","categories":["..."],"accessType":"...","pricingTier":"...","officialUrl":"https://...","platforms":["web"],"relatedItemId":null,"taglineZh":"...","taglineEn":"...","whatItDoesZh":"...","whatItDoesEn":"...","highlightsZh":["...","...","..."],"highlightsEn":["...","...","..."],"howToUseZh":"...","howToUseEn":"...","priceSummaryZh":"...","priceSummaryEn":"...","priceDetailZh":"...","priceDetailEn":"...","bestForZh":"...","bestForEn":"..."}]}',
  ].join('\n');
}

function buildRefreshUserPrompt(
  candidates: readonly ModelDiscoveryCandidate[],
  existingEntries: readonly ExistingCatalogIdentity[]
): string {
  const existingSummary = existingEntries
    .map((entry) => `- ${entry.slug}: ${entry.name}`)
    .join('\n');

  const candidateLines = candidates.map((c, idx) => {
    const parts = [
      `${idx + 1}. Name: ${c.name}`,
      `   Source: ${c.source} | Vendor hint: ${c.vendorHint || 'unknown'} | Released: ${c.releasedAt}`,
      `   URL: ${c.url} | relatedItemId: ${c.relatedItemId ?? 'null'}`,
      `   Summary: ${c.summary}`,
    ];
    if (c.accessHint) parts.push(`   Access hint: ${c.accessHint}`);
    if (c.pricingHint) parts.push(`   Pricing hint: ${c.pricingHint}`);
    if (c.modalityHint) parts.push(`   Modality hint: ${c.modalityHint}`);
    return parts.join('\n');
  });

  return [
    'Existing catalog entries (do NOT duplicate these):',
    existingSummary || '(none)',
    '',
    `New candidate releases to evaluate (select at most ${MAX_UPSERT_PER_RUN} worthy new or major-version releases):`,
    ...candidateLines,
  ].join('\n');
}

export async function synthesizeModelsWithLlm(
  env: Partial<WorkerEnv>,
  candidates: readonly ModelDiscoveryCandidate[],
  existingEntries: readonly ExistingCatalogIdentity[],
  nowMs: number = Date.now(),
  llmTimeoutMs: number = HTTP_LLM_TIMEOUT_MS
): Promise<{
  entries: SynthesizedModelEntry[];
  rejectedCount: number;
  llmCalled: boolean;
  llmModel: string | null;
  error: string | null;
}> {
  if (candidates.length === 0) {
    return {
      entries: [],
      rejectedCount: 0,
      llmCalled: false,
      llmModel: null,
      error: null,
    };
  }

  const apiKey = env.FATHOM_LLM_API_KEY?.trim();
  if (!apiKey) {
    return {
      entries: [],
      rejectedCount: 0,
      llmCalled: false,
      llmModel: null,
      error: 'FATHOM_LLM_API_KEY is not configured',
    };
  }

  const baseUrl = (env.FATHOM_LLM_BASE_URL?.trim() || DEFAULT_LLM_BASE_URL).replace(/\/+$/, '');
  const model = env.FATHOM_LLM_MODEL?.trim() || DEFAULT_LLM_MODEL;
  const effectiveTimeoutMs =
    typeof llmTimeoutMs === 'number' && Number.isFinite(llmTimeoutMs) && llmTimeoutMs > 0
      ? Math.floor(llmTimeoutMs)
      : HTTP_LLM_TIMEOUT_MS;

  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: buildRefreshSystemPrompt() },
          { role: 'user', content: buildRefreshUserPrompt(candidates, existingEntries) },
        ],
      }),
      signal: AbortSignal.timeout(effectiveTimeoutMs),
    });

    if (!response.ok) {
      return {
        entries: [],
        rejectedCount: 0,
        llmCalled: true,
        llmModel: model,
        error: `LLM HTTP ${response.status}`,
      };
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = payload?.choices?.[0]?.message?.content?.trim() ?? '';
    if (!content) {
      return {
        entries: [],
        rejectedCount: 0,
        llmCalled: true,
        llmModel: model,
        error: 'Empty LLM completion content',
      };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(stripCodeFences(content));
    } catch {
      return {
        entries: [],
        rejectedCount: 0,
        llmCalled: true,
        llmModel: model,
        error: 'LLM returned invalid JSON',
      };
    }

    const rawModels =
      parsed && typeof parsed === 'object' && Array.isArray((parsed as { models?: unknown }).models)
        ? ((parsed as { models: unknown[] }).models)
        : null;

    if (!rawModels) {
      return {
        entries: [],
        rejectedCount: 0,
        llmCalled: true,
        llmModel: model,
        error: 'LLM JSON missing models array',
      };
    }

    const candidateByItemId = new Map<number, ModelDiscoveryCandidate>();
    const allowedRelatedItemIds = new Set<number>();
    for (const c of candidates) {
      if (c.relatedItemId !== null) {
        allowedRelatedItemIds.add(c.relatedItemId);
        candidateByItemId.set(c.relatedItemId, c);
      }
    }

    const validationCtx: ModelValidationContext = {
      curatedSlugs: CURATED_SLUGS,
      allowedRelatedItemIds,
      seenSlugs: new Set<string>(),
    };

    const entries: SynthesizedModelEntry[] = [];
    let rejectedCount = 0;

    for (const raw of rawModels) {
      const result = validateAndSanitizeLlmModel(raw, validationCtx, nowMs);
      if (!result.valid) {
        rejectedCount++;
        console.warn(
          `[fathom-worker] Rejected LLM model candidate (${result.slug || 'unknown'}): ${result.reason}`
        );
        continue;
      }
      if (entries.length >= MAX_UPSERT_PER_RUN) {
        rejectedCount++;
        console.warn(
          `[fathom-worker] Dropped extra LLM model candidate (${result.model.slug}): exceeded MAX_UPSERT_PER_RUN=${MAX_UPSERT_PER_RUN}`
        );
        continue;
      }
      const matchedCandidate =
        result.model.relatedItemId !== null
          ? candidateByItemId.get(result.model.relatedItemId)
          : undefined;
      const source: Exclude<ModelCatalogSource, 'curated'> =
        matchedCandidate?.source ??
        (result.model.relatedItemId !== null ? 'auto_item' : 'auto_openrouter');
      entries.push({ model: result.model, source });
    }

    return {
      entries,
      rejectedCount,
      llmCalled: true,
      llmModel: model,
      error: null,
    };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'TimeoutError';
    const error = isTimeout
      ? `LLM request timed out after ${Math.round(effectiveTimeoutMs / 1000)}s`
      : err instanceof Error
        ? err.message
        : String(err);
    console.warn(`[fathom-worker] Daily models LLM synthesis failed: ${error}`);
    return {
      entries: [],
      rejectedCount: 0,
      llmCalled: true,
      llmModel: model,
      error,
    };
  }
}

async function upsertAutoModelEntry(
  db: D1Database,
  entry: SynthesizedModelEntry,
  nowMs: number
): Promise<boolean> {
  const m = entry.model;
  const isNew = computeRollingIsNew(m.releasedAt, true, entry.source, nowMs);
  const timestamp = nowIso();
  const rows = await d1All<{ slug: string }>(
    db,
    `INSERT INTO model_catalog_entries (
      slug, name, vendor, vendor_badge, vendor_color, released_at, is_new, category,
      categories_json, access_type, has_free_tier, pricing_tier, official_url, platforms_json,
      related_item_id, tagline_zh, tagline_en, what_it_does_zh, what_it_does_en,
      highlights_zh_json, highlights_en_json, how_to_use_zh, how_to_use_en,
      price_summary_zh, price_summary_en, price_detail_zh, price_detail_en,
      best_for_zh, best_for_en, source, sort_order, created_at, updated_at
    ) VALUES (${Array.from({ length: 33 }, () => '?').join(', ')})
    ON CONFLICT (slug) DO UPDATE SET
      name = excluded.name,
      vendor = excluded.vendor,
      vendor_badge = excluded.vendor_badge,
      vendor_color = excluded.vendor_color,
      released_at = excluded.released_at,
      is_new = excluded.is_new,
      category = excluded.category,
      categories_json = excluded.categories_json,
      access_type = excluded.access_type,
      has_free_tier = excluded.has_free_tier,
      pricing_tier = excluded.pricing_tier,
      official_url = excluded.official_url,
      platforms_json = excluded.platforms_json,
      related_item_id = COALESCE(excluded.related_item_id, model_catalog_entries.related_item_id),
      tagline_zh = excluded.tagline_zh,
      tagline_en = excluded.tagline_en,
      what_it_does_zh = excluded.what_it_does_zh,
      what_it_does_en = excluded.what_it_does_en,
      highlights_zh_json = excluded.highlights_zh_json,
      highlights_en_json = excluded.highlights_en_json,
      how_to_use_zh = excluded.how_to_use_zh,
      how_to_use_en = excluded.how_to_use_en,
      price_summary_zh = excluded.price_summary_zh,
      price_summary_en = excluded.price_summary_en,
      price_detail_zh = excluded.price_detail_zh,
      price_detail_en = excluded.price_detail_en,
      best_for_zh = excluded.best_for_zh,
      best_for_en = excluded.best_for_en,
      source = excluded.source,
      updated_at = excluded.updated_at
    WHERE model_catalog_entries.source <> 'curated'
    RETURNING slug`,
    [
      m.slug,
      m.name,
      m.vendor,
      m.vendorBadge,
      m.vendorColor,
      m.releasedAt,
      toBoolInt(isNew),
      m.category,
      toStringArrayJson(m.categories),
      m.accessType,
      toBoolInt(m.hasFreeTier),
      m.pricingTier,
      m.officialUrl,
      toStringArrayJson(m.platforms),
      m.relatedItemId,
      m.taglineZh,
      m.taglineEn,
      m.whatItDoesZh,
      m.whatItDoesEn,
      toJsonText(m.highlightsZh),
      toJsonText(m.highlightsEn),
      m.howToUseZh,
      m.howToUseEn,
      m.priceSummaryZh,
      m.priceSummaryEn,
      m.priceDetailZh,
      m.priceDetailEn,
      m.bestForZh,
      m.bestForEn,
      entry.source,
      AUTO_MODEL_SORT_ORDER,
      timestamp,
      timestamp,
    ]
  );
  return rows.length > 0;
}

async function recordRefreshRun(
  db: D1Database,
  run: {
    runDate: string;
    status: 'ok' | 'skipped' | 'error';
    discoveredItems: number;
    discoveredOpenRouter: number;
    candidatesAfterDedup: number;
    insertedCount: number;
    updatedCount: number;
    rejectedCount: number;
    llmCalled: boolean;
    llmModel: string | null;
    errorMessage: string | null;
  }
): Promise<void> {
  await d1Run(
    db,
    `INSERT INTO model_catalog_refresh_runs (
      run_date, status, discovered_items, discovered_openrouter, candidates_after_dedup,
      inserted_count, updated_count, rejected_count, llm_called, llm_model, error_message, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      run.runDate,
      run.status,
      run.discoveredItems,
      run.discoveredOpenRouter,
      run.candidatesAfterDedup,
      run.insertedCount,
      run.updatedCount,
      run.rejectedCount,
      toBoolInt(run.llmCalled),
      run.llmModel,
      run.errorMessage,
      nowIso(),
    ]
  );
}

export async function runDailyModelsRefresh(
  env: Partial<WorkerEnv>,
  options?: RunDailyModelsRefreshOptions
): Promise<ModelsRefreshRunSummary> {
  const nowMs =
    typeof options?.nowMs === 'number' && Number.isFinite(options.nowMs)
      ? options.nowMs
      : Date.now();
  const llmTimeoutMs = resolveModelsRefreshLlmTimeoutMs(options);
  const runDate = formatDateOnlyUtc(nowMs) ?? new Date().toISOString().slice(0, 10);
  const errors: string[] = [];

  if (!options?.dbOverride && !env.DB) {
    return {
      runDate,
      status: 'skipped',
      seededCount: 0,
      discoveredItemCandidates: 0,
      discoveredOpenRouterCandidates: 0,
      dedupedCandidates: 0,
      llmCalled: false,
      llmModel: null,
      insertedCount: 0,
      updatedCount: 0,
      rejectedCount: 0,
      totalCatalogModels: MODEL_CATALOG.length,
      updatedAt: MODEL_CATALOG_UPDATED_AT,
      errors: ['D1 binding DB is not configured'],
    };
  }

  let db: D1Database;
  try {
    db = options?.dbOverride ?? getD1(env as WorkerEnv);
    await ensureModelCatalogSchema(db);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn('[fathom-worker] Failed to initialize model catalog schema:', err);
    return {
      runDate,
      status: 'error',
      seededCount: 0,
      discoveredItemCandidates: 0,
      discoveredOpenRouterCandidates: 0,
      dedupedCandidates: 0,
      llmCalled: false,
      llmModel: null,
      insertedCount: 0,
      updatedCount: 0,
      rejectedCount: 0,
      totalCatalogModels: MODEL_CATALOG.length,
      updatedAt: MODEL_CATALOG_UPDATED_AT,
      errorMessage: message.slice(0, 1000),
      errors: [message],
    };
  }

  let seededCount = 0;
  try {
    seededCount = await seedModelCatalogIfEmpty(db);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    errors.push(message);
  }

  let existingEntries: ExistingCatalogIdentity[] = [];
  try {
    const existingRows = await d1All<DbRow>(
      db,
      'SELECT slug, name, related_item_id, source FROM model_catalog_entries'
    );
    existingEntries = existingRows.map((row) => ({
      slug: String(row.slug ?? '').trim(),
      name: String(row.name ?? '').trim(),
      relatedItemId:
        row.related_item_id !== null && row.related_item_id !== undefined
          ? Number(row.related_item_id)
          : null,
      source: String(row.source ?? 'curated').trim(),
    }));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    errors.push(message);
  }

  if (existingEntries.length === 0) {
    existingEntries = MODEL_CATALOG.map((m) => ({
      slug: m.slug,
      name: m.name,
      relatedItemId: m.relatedItemId,
      source: 'curated',
    }));
  }

  const [itemCandidates, openRouterRes] = await Promise.all([
    queryModelCandidateItems(db, nowMs).catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      errors.push(`items scan failed: ${message}`);
      return [] as ModelDiscoveryCandidate[];
    }),
    fetchOpenRouterCandidates(nowMs),
  ]);

  if (openRouterRes.error) {
    errors.push(openRouterRes.error);
  }

  const dedupedCandidates = deduplicateDiscoveryCandidates(
    itemCandidates,
    openRouterRes.candidates,
    existingEntries
  );

  const synthesis = await synthesizeModelsWithLlm(
    env,
    dedupedCandidates,
    existingEntries,
    nowMs,
    llmTimeoutMs
  );

  if (synthesis.error) {
    errors.push(synthesis.error);
  }

  const existingSlugs = new Set<string>(existingEntries.map((entry) => entry.slug));
  let insertedCount = 0;
  let updatedCount = 0;
  let upsertFailed = false;

  for (const entry of synthesis.entries) {
    try {
      const applied = await upsertAutoModelEntry(db, entry, nowMs);
      if (!applied) continue;
      if (existingSlugs.has(entry.model.slug)) {
        updatedCount++;
      } else {
        insertedCount++;
        existingSlugs.add(entry.model.slug);
      }
    } catch (err) {
      upsertFailed = true;
      const message = err instanceof Error ? err.message : String(err);
      errors.push(`upsert ${entry.model.slug} failed: ${message}`);
    }
  }

  const status: 'ok' | 'skipped' | 'error' =
    upsertFailed
      ? 'error'
      : dedupedCandidates.length === 0
        ? 'ok'
        : !synthesis.llmCalled && synthesis.error?.includes('FATHOM_LLM_API_KEY')
          ? 'skipped'
          : synthesis.error
            ? 'error'
            : 'ok';

  const errorMessage = errors.length > 0 ? errors.join('; ').slice(0, 1000) : null;

  await recordRefreshRun(db, {
    runDate,
    status,
    discoveredItems: itemCandidates.length,
    discoveredOpenRouter: openRouterRes.candidates.length,
    candidatesAfterDedup: dedupedCandidates.length,
    insertedCount,
    updatedCount,
    rejectedCount: synthesis.rejectedCount,
    llmCalled: synthesis.llmCalled,
    llmModel: synthesis.llmModel,
    errorMessage,
  }).catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[fathom-worker] Failed to record model_catalog_refresh_runs row: ${message}`);
  });

  const updatedAt =
    status === 'ok'
      ? maxIsoDate([runDate, MODEL_CATALOG_UPDATED_AT], MODEL_CATALOG_UPDATED_AT)
      : MODEL_CATALOG_UPDATED_AT;

  return {
    runDate,
    status,
    seededCount,
    discoveredItemCandidates: itemCandidates.length,
    discoveredOpenRouterCandidates: openRouterRes.candidates.length,
    dedupedCandidates: dedupedCandidates.length,
    llmCalled: synthesis.llmCalled,
    llmModel: synthesis.llmModel,
    insertedCount,
    updatedCount,
    rejectedCount: synthesis.rejectedCount,
    totalCatalogModels: existingSlugs.size,
    updatedAt,
    errorMessage,
    errors,
  };
}
