import { d1Batch, getD1, type D1Statement } from '../dbD1';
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
  | 'cooldown'
  | 'busy'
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
  retryAt?: number;
  issue?: string;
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

export function parseIndexNowBase(env: Partial<WorkerEnv>, explicitBaseUrl?: string): URL | null {
  try {
    return new URL(resolveIndexNowBaseUrl(env, explicitBaseUrl));
  } catch {
    return null;
  }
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

export function resolveIndexNowTarget(
  env: Partial<WorkerEnv>,
  options: IndexNowSubmitOptions = {}
): { base: URL; key: string } | { skippedReason: IndexNowSkipReason } {
  if (!isIndexNowEnabled(env)) return { skippedReason: 'disabled' };
  const key = resolveIndexNowKey(env);
  if (!key) return { skippedReason: 'invalid_key' };
  const base = parseIndexNowBase(env, options.baseUrl);
  if (!base) return { skippedReason: 'invalid_base_url' };
  if (base.protocol !== 'https:' || isNonProductionHost(base.hostname)) {
    return { skippedReason: 'non_production_host' };
  }
  if (!options.fetchImpl && isRunningInTestEnvironment() && !isMockedFetchFunction(globalThis.fetch)) {
    return { skippedReason: 'test_env_without_mock_fetch' };
  }
  return { base, key };
}

export async function submitIndexNowForItems(
  env: Partial<WorkerEnv>,
  itemIds: readonly number[],
  options: IndexNowSubmitOptions = {}
): Promise<IndexNowSubmitResult> {
  const target = resolveIndexNowTarget(env, options);
  if ('skippedReason' in target) return { ...target, submitted: false, urlCount: 0, urls: [] };
  const { base: parsedBase, key } = target;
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

    // 上游响应和网络异常可能包含请求内容，只保留状态码和可公开的分类。
    const retryAfter = response.headers.get('Retry-After')?.trim() ?? '';
    const retryAt = /^\d+$/.test(retryAfter)
      ? Date.now() + Number(retryAfter) * 1000
      : Date.parse(retryAfter);
    console.warn('[fathom-indexnow] 提交被拒绝', { status: response.status, urlCount: payload.urlList.length });
    return {
      submitted: false,
      status: response.status,
      host: payload.host,
      urlCount: payload.urlList.length,
      urls: payload.urlList,
      error: `IndexNow HTTP ${response.status}`,
      issue: `HTTP ${response.status}`,
      retryAt: Number.isFinite(new Date(retryAt).getTime()) && retryAt > Date.now() ? retryAt : undefined,
    };
  } catch {
    const issue = timedOut ? 'timeout' : 'network';
    console.warn('[fathom-indexnow] 提交失败', { issue, urlCount: payload.urlList.length });
    return {
      submitted: false,
      host: payload.host,
      urlCount: payload.urlList.length,
      urls: payload.urlList,
      error: timedOut ? '索引提交超时' : '索引提交网络异常',
      issue,
    };
  } finally {
    clearTimeout(timer);
  }
}

export const INDEXNOW_MAX_ATTEMPTS = 4;
const SITE_INTERVAL_MS = 3_600_000;
const SITE_LEASE_MS = 60_000;
const MAX_BACKOFF_MS = 24 * SITE_INTERVAL_MS;

// 显式指定 ID 也必须符合公开门槛。领取时再次检查，避免补投已降分或隐藏的条目。
const ELIGIBLE_ANALYSIS = `LOWER(TRIM(a.verdict)) <> 'skip' AND a.score >= ${SITEMAP_MIN_SCORE}
  AND COALESCE(NULLIF(TRIM(a.summary_zh), ''), NULLIF(TRIM(a.summary_en), ''), NULLIF(TRIM(a.one_liner), '')) IS NOT NULL`;

export async function submitQueuedIndexNow(
  env: WorkerEnv,
  itemIds: readonly number[] | null,
  options: { includeHubs?: boolean; finalBatch?: D1Statement[] } = {}
): Promise<IndexNowSubmitResult> {
  const empty = { submitted: false, urlCount: 0, urls: [] };
  const target = resolveIndexNowTarget(env);
  if ('skippedReason' in target) return { ...empty, ...target };
  const { host } = target.base;
  const db = getD1(env);
  const now = Date.now();
  const token = crypto.randomUUID();
  const ids = itemIds === null ? null : JSON.stringify(normalizePositiveItemIds(itemIds));
  const limit = INDEXNOW_MAX_URLS_PER_BATCH - (options.includeHubs === false ? 0 : 2);
  // 手动入口只提交所选目标。定时轮询同时领取旧目标，即使本轮没有新增。
  const pending = `FROM indexnow_queue q JOIN item_analyses a ON a.item_id = q.item_id
    WHERE q.host = ? AND q.submitted_at IS NULL AND q.attempts < ? AND ${ELIGIBLE_ANALYSIS}
    ${ids === null ? '' : 'AND q.item_id IN (SELECT value FROM json_each(?))'}`;
  const params = ids === null ? [host, INDEXNOW_MAX_ATTEMPTS] : [host, INDEXNOW_MAX_ATTEMPTS, ids];
  const claim: D1Statement[] = [];
  if (ids !== null) {
    claim.push({
      sql: `INSERT OR IGNORE INTO indexnow_queue(host, item_id)
            SELECT ?, a.item_id FROM json_each(?) j JOIN item_analyses a ON a.item_id = j.value
            WHERE ${ELIGIBLE_ANALYSIS} ORDER BY CAST(j.key AS INTEGER)`,
      params: [host, ids],
    });
  }
  claim.push(
    {
      sql: `INSERT INTO indexnow_sites(host, lease_token, lease_until)
            SELECT ?, ?, ? WHERE EXISTS (SELECT 1 ${pending})
            ON CONFLICT(host) DO UPDATE SET lease_token = excluded.lease_token, lease_until = excluded.lease_until
            WHERE lease_until <= ? AND next_allowed_at <= ?`,
      params: [host, token, now + SITE_LEASE_MS, ...params, now, now],
    },
    {
      sql: `SELECT q.item_id ${pending}
            AND EXISTS (SELECT 1 FROM indexnow_sites WHERE host = ? AND lease_token = ?)
            ORDER BY q.attempts DESC, q.rowid LIMIT ?`,
      params: [...params, host, token, limit],
    },
    {
      sql: 'SELECT failures, next_allowed_at, lease_until FROM indexnow_sites WHERE host = ?',
      params: [host],
    },
  );
  const results = await d1Batch<{
    item_id: number; failures: number; next_allowed_at: number; lease_until: number;
  }>(db, claim);
  const batch = results[results.length - 2].results.map(row => row.item_id);
  const [site] = results[results.length - 1].results;
  if (!batch.length) {
    if (site?.next_allowed_at > now) return { ...empty, skippedReason: 'cooldown', retryAt: site.next_allowed_at };
    if (site?.lease_until > now) return { ...empty, skippedReason: 'busy' };
    return { ...empty, skippedReason: 'no_items' };
  }

  const result = await submitIndexNowForItems(env, batch, { includeHubs: options.includeHubs });
  const finished = Date.now();
  const timestamp = new Date(finished).toISOString();
  const backoff = Math.min(MAX_BACKOFF_MS, SITE_INTERVAL_MS * 2 ** (site.failures + 1));
  const next = result.submitted ? finished + SITE_INTERVAL_MS
    : Math.max(finished + SITE_INTERVAL_MS, result.retryAt ?? finished + backoff);
  if (!result.submitted) result.retryAt = next;

  // 只确认本次实际发出的目标。租约被接管后，旧请求不能覆盖新批次的状态。
  const outstanding = `FROM indexnow_queue WHERE host = ? AND submitted_at IS NULL AND last_error IS NOT NULL`;
  const settle: D1Statement[] = [
    {
      sql: `UPDATE indexnow_queue SET attempts = attempts + 1, submitted_at = ?, last_error = ?
            WHERE host = ? AND item_id IN (SELECT value FROM json_each(?))
              AND EXISTS (SELECT 1 FROM indexnow_sites WHERE host = ? AND lease_token = ?)`,
      params: [result.submitted ? timestamp : null, result.issue ?? null, host, JSON.stringify(batch), host, token],
    },
    {
      sql: `INSERT INTO task_status(task, status, updated_at, last_success_at, failures, issue)
            SELECT 'indexNow', CASE WHEN failed = 0 THEN 'ok' ELSE 'partial' END, ?,
              CASE WHEN failed = 0 THEN ? END, failed,
              COALESCE(?, (SELECT last_error ${outstanding} ORDER BY attempts, rowid LIMIT 1))
            FROM (SELECT COUNT(*) AS failed ${outstanding})
            WHERE EXISTS (SELECT 1 FROM indexnow_sites WHERE host = ? AND lease_token = ?)
            ON CONFLICT(task) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at,
              last_success_at = COALESCE(excluded.last_success_at, task_status.last_success_at),
              failures = excluded.failures, issue = excluded.issue`,
      params: [timestamp, result.submitted ? timestamp : null, result.issue ?? null, host, host, host, token],
    },
    {
      sql: `UPDATE indexnow_sites SET lease_token = NULL, lease_until = 0, next_allowed_at = ?,
            failures = CASE WHEN ? THEN 0 ELSE failures + 1 END WHERE host = ? AND lease_token = ?`,
      params: [next, result.submitted ? 1 : 0, host, token],
    },
  ];
  if (options.finalBatch) options.finalBatch.push(...settle);
  else await d1Batch(db, settle);
  return result;
}
