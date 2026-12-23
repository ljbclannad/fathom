import { DEFAULT_PUBLIC_BASE_URL, SITEMAP_MIN_SCORE, stripTrailingSlashes } from '../seo';
import type { WorkerEnv } from '../types';

/**
 * Public IndexNow domain-ownership verification key.
 * Per the IndexNow protocol, this token is public (hosted at /<key>.txt), not a secret.
 * Can be rotated via Worker env `INDEXNOW_KEY` without redeploying static assets.
 */
export const DEFAULT_INDEXNOW_KEY = 'adc238a2710a1d07f329e68425c1be4c';
export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
export const INDEXNOW_MAX_URLS_PER_BATCH = 100;
export const INDEXNOW_TIMEOUT_MS = 5_000;

// IndexNow spec: 8 to 128 hexadecimal/alphanumeric/hyphen characters
const INDEXNOW_KEY_PATTERN = /^[a-zA-Z0-9-]{8,128}$/;

export interface IndexNowPayload {
  host: string;
  key: string;
  keyLocation: string;
  urlList: string[];
}

export type IndexNowSkipReason =
  | 'disabled'
  | 'invalid_key'
  | 'invalid_base_url'
  | 'non_production_host'
  | 'no_items'
  | 'test_env_without_mock_fetch';

export interface IndexNowSubmitResult {
  submitted: boolean;
  skippedReason?: IndexNowSkipReason;
  status?: number;
  host?: string;
  urlCount: number;
  urls: string[];
  error?: string;
}

export interface IndexNowSubmitOptions {
  baseUrl?: string;
  endpoint?: string;
  includeHubs?: boolean;
  maxUrls?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export function isValidIndexNowKey(key: string | null | undefined): key is string {
  return typeof key === 'string' && INDEXNOW_KEY_PATTERN.test(key);
}

export function isIndexNowEnabled(env: Partial<WorkerEnv>): boolean {
  const raw = env.INDEXNOW_ENABLED?.trim().toLowerCase();
  if (!raw) {
    return true;
  }
  return raw !== 'false' && raw !== '0' && raw !== 'off' && raw !== 'no';
}

export function resolveIndexNowKey(env: Partial<WorkerEnv>): string | null {
  const configured = env.INDEXNOW_KEY?.trim();
  if (!configured) {
    return DEFAULT_INDEXNOW_KEY;
  }
  if (!isValidIndexNowKey(configured)) {
    console.warn(
      '[fathom-indexnow] Invalid INDEXNOW_KEY format; expected 8-128 alphanumeric/hyphen chars'
    );
    return null;
  }
  return configured;
}

export function resolveIndexNowBaseUrl(
  env: Partial<WorkerEnv>,
  explicitBaseUrl?: string
): string {
  const explicit = explicitBaseUrl?.trim();
  if (explicit) {
    return stripTrailingSlashes(explicit);
  }
  const configured = env.FATHOM_FRONTEND_BASE_URL?.trim();
  if (configured) {
    return stripTrailingSlashes(configured);
  }
  return DEFAULT_PUBLIC_BASE_URL;
}

export function isNonProductionHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!normalized) {
    return true;
  }
  if (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized === '127.0.0.1' ||
    normalized.startsWith('127.') ||
    normalized === '0.0.0.0' ||
    normalized === '::1' ||
    normalized.endsWith('.local')
  ) {
    return true;
  }
  return false;
}

/**
 * Matches Fathom's public /sitemap.xml indexability threshold:
 * analyzed item with verdict != 'skip', score >= SITEMAP_MIN_SCORE (75),
 * and non-empty summary when summary fields are present.
 */
export function isPubliclyIndexableItem(
  analysis:
    | {
        verdict?: string | null;
        score?: number | null;
        summaryZh?: string | null;
        summaryEn?: string | null;
        oneLiner?: string | null;
      }
    | null
    | undefined
): boolean {
  if (!analysis) {
    return false;
  }
  const verdict = String(analysis.verdict ?? '').trim().toLowerCase();
  if (verdict === 'skip') {
    return false;
  }
  const score =
    typeof analysis.score === 'number'
      ? analysis.score
      : analysis.score !== null && analysis.score !== undefined && String(analysis.score).trim() !== ''
        ? Number(analysis.score)
        : Number.NaN;
  if (!Number.isFinite(score) || score < SITEMAP_MIN_SCORE) {
    return false;
  }
  const hasSummaryField =
    'summaryZh' in analysis || 'summaryEn' in analysis || 'oneLiner' in analysis;
  if (hasSummaryField) {
    const hasNonEmptySummary = [analysis.summaryZh, analysis.summaryEn, analysis.oneLiner].some(
      (val) => typeof val === 'string' && val.trim().length > 0
    );
    if (!hasNonEmptySummary) {
      return false;
    }
  }
  return true;
}

function normalizePositiveItemIds(itemIds: readonly number[]): number[] {
  const unique: number[] = [];
  const seen = new Set<number>();
  for (const rawId of itemIds) {
    const id = typeof rawId === 'number' ? rawId : Number(rawId);
    if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) {
      continue;
    }
    seen.add(id);
    unique.push(id);
  }
  return unique;
}

export function buildIndexNowPayload(params: {
  itemIds: readonly number[];
  baseUrl: string;
  key: string;
  includeHubs?: boolean;
  maxUrls?: number;
}): IndexNowPayload | null {
  if (!isValidIndexNowKey(params.key)) {
    return null;
  }

  const uniqueIds = normalizePositiveItemIds(params.itemIds);
  if (uniqueIds.length === 0) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(params.baseUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const host = parsed.host.toLowerCase();
  if (!host) {
    return null;
  }

  const origin = `${parsed.protocol}//${host}`;
  const maxUrls =
    typeof params.maxUrls === 'number' && Number.isFinite(params.maxUrls)
      ? Math.max(1, Math.min(Math.trunc(params.maxUrls), INDEXNOW_MAX_URLS_PER_BATCH))
      : INDEXNOW_MAX_URLS_PER_BATCH;

  const includeHubs = params.includeHubs !== false;
  const hubUrls = includeHubs ? [`${origin}/`, `${origin}/weekly`] : [];
  const itemBudget =
    includeHubs && maxUrls > hubUrls.length ? maxUrls - hubUrls.length : maxUrls;
  const itemUrls = uniqueIds.slice(0, itemBudget).map((id) => `${origin}/items/${id}`);
  const combined = includeHubs ? [...itemUrls, ...hubUrls] : itemUrls;
  const urlList = Array.from(new Set(combined)).slice(0, maxUrls);

  if (urlList.length === 0) {
    return null;
  }

  return {
    host,
    key: params.key,
    keyLocation: `${origin}/${params.key}.txt`,
    urlList,
  };
}

function isRunningInTestEnvironment(): boolean {
  try {
    const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
    if (!proc?.env) {
      return false;
    }
    return Boolean(proc.env.VITEST || proc.env.NODE_ENV === 'test');
  } catch {
    return false;
  }
}

function isMockedFetchFunction(fn: unknown): boolean {
  if (typeof fn !== 'function') {
    return false;
  }
  const candidate = fn as { mock?: unknown; _isMockFunction?: unknown };
  return typeof candidate.mock === 'object' || candidate._isMockFunction === true;
}

export async function submitIndexNowForItems(
  env: Partial<WorkerEnv>,
  itemIds: readonly number[],
  options: IndexNowSubmitOptions = {}
): Promise<IndexNowSubmitResult> {
  if (!isIndexNowEnabled(env)) {
    return {
      submitted: false,
      skippedReason: 'disabled',
      urlCount: 0,
      urls: [],
    };
  }

  const key = resolveIndexNowKey(env);
  if (!key) {
    return {
      submitted: false,
      skippedReason: 'invalid_key',
      urlCount: 0,
      urls: [],
    };
  }

  const baseUrl = resolveIndexNowBaseUrl(env, options.baseUrl);
  let parsedBase: URL;
  try {
    parsedBase = new URL(baseUrl);
  } catch {
    return {
      submitted: false,
      skippedReason: 'invalid_base_url',
      urlCount: 0,
      urls: [],
    };
  }

  if (isNonProductionHost(parsedBase.hostname) || parsedBase.protocol !== 'https:') {
    return {
      submitted: false,
      skippedReason: 'non_production_host',
      host: parsedBase.host.toLowerCase(),
      urlCount: 0,
      urls: [],
    };
  }

  const payload = buildIndexNowPayload({
    itemIds,
    baseUrl: parsedBase.origin,
    key,
    includeHubs: options.includeHubs,
    maxUrls: options.maxUrls,
  });

  if (!payload) {
    return {
      submitted: false,
      skippedReason: 'no_items',
      host: parsedBase.host.toLowerCase(),
      urlCount: 0,
      urls: [],
    };
  }

  const hasExplicitFetch = typeof options.fetchImpl === 'function';
  if (!hasExplicitFetch && isRunningInTestEnvironment() && !isMockedFetchFunction(globalThis.fetch)) {
    return {
      submitted: false,
      skippedReason: 'test_env_without_mock_fetch',
      host: payload.host,
      urlCount: payload.urlList.length,
      urls: payload.urlList,
    };
  }

  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const endpoint = options.endpoint?.trim() || INDEXNOW_ENDPOINT;
  const timeoutMs =
    typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? Math.trunc(options.timeoutMs)
      : INDEXNOW_TIMEOUT_MS;

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`IndexNow request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  try {
    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (response.ok) {
      console.info(
        '[fathom-indexnow] submission succeeded',
        JSON.stringify({
          event: 'indexnow_push_ok',
          host: payload.host,
          urlCount: payload.urlList.length,
          status: response.status,
        })
      );
      return {
        submitted: true,
        status: response.status,
        host: payload.host,
        urlCount: payload.urlList.length,
        urls: payload.urlList,
      };
    }

    const bodySnippet = await response
      .text()
      .then((text) => text.trim().slice(0, 200))
      .catch(() => '');

    console.warn(
      '[fathom-indexnow] submission rejected',
      JSON.stringify({
        event: 'indexnow_push_failed',
        host: payload.host,
        urlCount: payload.urlList.length,
        status: response.status,
        ...(bodySnippet ? { responseBody: bodySnippet } : {}),
      })
    );

    return {
      submitted: false,
      status: response.status,
      host: payload.host,
      urlCount: payload.urlList.length,
      urls: payload.urlList,
      error: `IndexNow HTTP ${response.status}${bodySnippet ? `: ${bodySnippet}` : ''}`,
    };
  } catch (err) {
    const message = timedOut
      ? `IndexNow request timed out after ${timeoutMs}ms`
      : err instanceof Error
        ? err.message
        : String(err);

    console.warn(
      '[fathom-indexnow] submission error',
      JSON.stringify({
        event: 'indexnow_push_error',
        host: payload.host,
        urlCount: payload.urlList.length,
        timedOut,
        error: message,
      })
    );

    return {
      submitted: false,
      host: payload.host,
      urlCount: payload.urlList.length,
      urls: payload.urlList,
      error: message,
    };
  } finally {
    clearTimeout(timer);
  }
}
