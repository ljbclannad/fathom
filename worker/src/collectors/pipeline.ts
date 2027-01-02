import {
  chunkArray,
  type D1Statement,
  d1All,
  d1Batch,
  d1First,
  d1Run,
  fromBoolInt,
  fromJsonText,
  getD1,
  nowIso,
  sqlPlaceholders,
  toIso,
  toIsoOrNull,
  toJsonText,
} from '../dbD1';
import { extractEventKey } from '../lib/clustering';
import { isPubliclyIndexableItem } from '../lib/indexnow';
import type {
  CleanupItemsResponse,
  FetchRunSummary,
  ItemDetail,
  ReanalyzeBatchRequest,
  ReanalyzeBatchResponse,
  SourceItem,
  WorkerEnv,
} from '../types';
import { scanSkillSecurity, type SecurityReport } from '../analyzer/securityScanner';
import { analyzeItem, type VerifiableItem, type VerificationResult } from '../analyzer/verifier';
import {
  canonicalizeUrl,
  collectGitHubRelease,
  collectGitHubSearch,
  enrichGitHubRepoLean,
  extractRepoRef,
  inspectGitHubRepo,
  type CollectedSignal,
} from './github';
import { collectHfPapers } from './hfPapers';
import { collectHackerNews } from './hn';
import {
  collectRss,
  enrichShortSignals,
  SHORT_CONTENT_THRESHOLD,
  stripHtmlTags,
  validateSafeHttpUrl,
} from './rss';
import { collectWebIndex } from './webIndex';

type DbRow = Record<string, unknown>;

const SOURCE_CONCURRENCY = 3;
const HN_RETRY_TIMEOUT_MS = 8_000;
const HN_RETRY_WINDOW_MS = 30_000;
const FETCH_LEASE_MS = 15 * 60_000;
const RETRY_DELAY_MS = 60 * 60_000;
const RETRY_WINDOW_MS = 24 * RETRY_DELAY_MS;
const MAX_ANALYSIS_RETRIES = 2;
// 按种子信源中最大的一页（HN 15 条）限制每源积压，超限的旧队列只出不进。
const MAX_QUEUED_PER_SOURCE = 15;
const REANALYZE_BATCH_CONCURRENCY = 2;

export const DEFAULT_CRON_BATCH_SIZE = 10;
export const DEFAULT_CRON_MAX_NEW_ITEMS = 6;
export const DEFAULT_MAX_NEW_PER_SOURCE = 3;
export const DEFAULT_CRON_SUBREQUEST_LIMIT = 36;
export const MIN_SUBREQUESTS_FOR_NEW_ITEM = 3;
export const DEFAULT_SELF_HEAL_MAX_ITEMS = 1;
export const SELF_HEAL_TOP_WINDOW = 100;
export const SELF_HEAL_MIN_SCORE = 80;
export const SELF_HEAL_MIN_START_BUDGET = 6;
export const SELF_HEAL_MIN_ITEM_BUDGET = 4;

export interface BilingualSelfHealResult {
  checked: number;
  healed: number;
}

export const DEFAULT_REANALYZE_BATCH_LIMIT = 8;
export const MAX_REANALYZE_BATCH_LIMIT = 20;
export const DEFAULT_REANALYZE_MIN_SCORE = 50;
export const DEFAULT_CLEANUP_OLDER_THAN_DAYS = 30;
export const MIN_CLEANUP_OLDER_THAN_DAYS = 7;
export const MAX_CLEANUP_OLDER_THAN_DAYS = 365;
export const CJK_REGEX = /[\u4e00-\u9fff]/;

export interface RunFetchCycleOptions {
  scheduledTime?: number;
  runId?: string;
  indexNowHost?: string;
  sourceId?: number;
  batchSize?: number;
  maxNewItems?: number;
  maxNewPerSource?: number;
  subrequestLimit?: number;
  initialSubrequests?: number;
  budget?: SubrequestBudget;
  dbOverride?: D1Database;
}

export class SubrequestBudget {
  readonly limit: number;
  private used: number;

  constructor(limit = DEFAULT_CRON_SUBREQUEST_LIMIT, initialUsed = 0) {
    this.limit = Math.max(1, Math.trunc(limit));
    this.used = Math.max(0, Math.trunc(initialUsed));
  }

  get consumed(): number {
    return this.used;
  }

  remaining(): number {
    return Math.max(0, this.limit - this.used);
  }

  canSpend(cost = 1): boolean {
    return this.used + cost <= this.limit;
  }

  trySpend(cost = 1): boolean {
    if (!this.canSpend(cost)) return false;
    this.used += cost;
    return true;
  }

  record(cost = 1): void {
    this.used += Math.max(0, cost);
  }
}

export function resolveCronBatchSize(env: Partial<WorkerEnv>, override?: number): number {
  if (typeof override === 'number' && Number.isFinite(override) && override > 0) {
    return Math.min(Math.trunc(override), 50);
  }
  const parsed = Number(env.FATHOM_CRON_BATCH_SIZE ?? DEFAULT_CRON_BATCH_SIZE);
  return Number.isFinite(parsed) && parsed > 0
    ? Math.min(Math.trunc(parsed), 50)
    : DEFAULT_CRON_BATCH_SIZE;
}

export function resolveCronMaxNewItems(env: Partial<WorkerEnv>, override?: number): number {
  if (typeof override === 'number' && Number.isFinite(override) && override >= 0) {
    return Math.trunc(override);
  }
  const parsed = Number(env.FATHOM_CRON_MAX_NEW_ITEMS ?? DEFAULT_CRON_MAX_NEW_ITEMS);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : DEFAULT_CRON_MAX_NEW_ITEMS;
}

export function containsChinese(text: string | null | undefined): boolean {
  return Boolean(text && CJK_REGEX.test(text));
}

export function normalizeBatchLimit(raw: number | null | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_REANALYZE_BATCH_LIMIT;
  }
  return Math.max(1, Math.min(Math.trunc(raw), MAX_REANALYZE_BATCH_LIMIT));
}

export function normalizeMinScore(raw: number | null | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_REANALYZE_MIN_SCORE;
  }
  return Math.max(0, Math.min(Math.trunc(raw), 100));
}

function truncateText(value: string | null | undefined, max: number): string {
  if (!value) return '';
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

export function mapSourceRow(row: DbRow): SourceItem {
  return {
    id: Number(row.id),
    packCode: String(row.pack_code ?? ''),
    sourceType: String(row.source_type ?? ''),
    name: String(row.name ?? ''),
    endpoint: String(row.endpoint ?? ''),
    configJson: fromJsonText<Record<string, unknown>>(row.config_json, {}),
    fetchIntervalMin: Number(row.fetch_interval_min ?? 60),
    enabled: fromBoolInt(row.enabled),
    lastFetchedAt: toIsoOrNull(row.last_fetched_at),
    lastError: !row.last_error ? null : /^抓取(超时|失败(（HTTP \d{3}）)?)$/.test(String(row.last_error))
      ? String(row.last_error) : '抓取失败',
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function normalizeNullableText(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asStringList(val: unknown): string[] {
  const parsed = fromJsonText<unknown>(val, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((entry) => (typeof entry === 'string' ? entry.trim() : String(entry ?? '').trim()))
    .filter((entry) => entry.length > 0);
}

function defaultSecurityReport(): SecurityReport {
  return { risk_level: 'low', has_skill_md: false, findings: [] };
}

function hasDetectedFile(meta: Record<string, unknown>, target: string): boolean {
  const files = meta.detected_files;
  if (!Array.isArray(files)) return false;
  const lowerTarget = target.toLowerCase();
  return files.some((entry) => {
    const s = String(entry).toLowerCase();
    return s === lowerTarget || s.endsWith(`/${lowerTarget}`);
  });
}

async function runCollectorForSource(
  source: SourceItem,
  env: WorkerEnv
): Promise<CollectedSignal[]> {
  const type = source.sourceType.toLowerCase();
  switch (type) {
    case 'rss':
      // Skip short-article HTML enrichment here; runFetchCycle enriches only genuinely NEW items after SQL dedup.
      return collectRss(source, env, { enrichShort: false });
    case 'github_search':
      return collectGitHubSearch(source, env);
    case 'github_release':
      return collectGitHubRelease(source, env);
    case 'hn':
      return collectHackerNews(source);
    case 'hf_papers':
      return collectHfPapers(source);
    case 'web_index':
    case 'anthropic_engineering':
      return collectWebIndex(source);
    default:
      throw new Error('不支持的信源类型');
  }
}

async function analyzeAndPersist(
  env: WorkerEnv,
  itemRow: DbRow,
  dbOverride?: D1Database,
  budget?: SubrequestBudget,
  indexNowHost?: string
): Promise<VerificationResult | null> {
  try {
    return await analyzeAndPersistOrThrow(env, itemRow, dbOverride, budget, indexNowHost);
  } catch {
    return null;
  }
}

function buildVerifiableAndSecurity(itemRow: DbRow): {
  itemId: number;
  verifiable: VerifiableItem;
  securityReport: SecurityReport;
} {
  const itemId = Number(itemRow.id);
  const metadata = fromJsonText<Record<string, unknown>>(itemRow.metadata_json, {});
  const skillMd =
    typeof metadata.skill_md_content === 'string' && metadata.skill_md_content.trim()
      ? metadata.skill_md_content
      : null;
  const hasSkillMd = Boolean(skillMd) || hasDetectedFile(metadata, 'SKILL.md');

  const verifiable: VerifiableItem = {
    id: itemId,
    canonicalUrl: String(itemRow.canonical_url ?? ''),
    contentType: String(itemRow.content_type ?? 'article'),
    provenance: String(itemRow.provenance ?? 'community'),
    title: String(itemRow.title ?? ''),
    author: String(itemRow.author ?? ''),
    rawSummary: String(itemRow.raw_summary ?? ''),
    rawContent: String(itemRow.raw_content ?? ''),
    metadata,
  };
  const securityReport = scanSkillSecurity(skillMd, verifiable.rawContent, hasSkillMd);
  return { itemId, verifiable, securityReport };
}

async function persistVerificationResult(
  db: D1Database,
  itemId: number,
  result: VerificationResult,
  indexNowHost?: string
): Promise<void> {
  const highlightsZhText =
    result.highlightsZh.length > 0 ? toJsonText(result.highlightsZh) : null;
  const highlightsEnText =
    result.highlightsEn.length > 0 ? toJsonText(result.highlightsEn) : null;
  const analyzedAt = nowIso();

  const statements: D1Statement[] = [
    {
      sql: `INSERT INTO item_analyses (
          item_id,
          one_liner,
          title_zh,
          title_en,
          summary_zh,
          summary_en,
          highlights_zh_json,
          highlights_en_json,
          verdict,
          score,
          highlights_json,
          fit_scenarios,
          tags_json,
          security_report_json,
          model_name,
          analyzed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (item_id) DO UPDATE SET
          one_liner = excluded.one_liner,
          title_zh = excluded.title_zh,
          title_en = excluded.title_en,
          summary_zh = excluded.summary_zh,
          summary_en = excluded.summary_en,
          highlights_zh_json = excluded.highlights_zh_json,
          highlights_en_json = excluded.highlights_en_json,
          verdict = excluded.verdict,
          score = excluded.score,
          highlights_json = excluded.highlights_json,
          fit_scenarios = excluded.fit_scenarios,
          tags_json = excluded.tags_json,
          security_report_json = excluded.security_report_json,
          model_name = excluded.model_name,
          analyzed_at = excluded.analyzed_at`,
      params: [
        itemId,
        result.oneLiner,
        result.titleZh,
        result.titleEn,
        result.summaryZh,
        result.summaryEn,
        highlightsZhText,
        highlightsEnText,
        result.verdict,
        result.score,
        toJsonText(result.highlights),
        result.fitScenarios,
        toJsonText(result.tags),
        toJsonText(result.securityReport),
        result.modelName,
        analyzedAt,
      ],
    },
    {
      sql: `UPDATE items SET status = 'analyzed' WHERE id = ?`,
      params: [itemId],
    },
  ];
  // 让调度中断后已提交的分析也能补投，不增加 D1 往返。
  if (indexNowHost && isPubliclyIndexableItem(result)) {
    statements.push({
      sql: 'INSERT OR IGNORE INTO indexnow_queue(host, item_id) VALUES (?, ?)',
      params: [indexNowHost, itemId],
    });
  }
  await d1Batch(db, statements);
}

async function analyzeAndPersistOrThrow(
  env: WorkerEnv,
  itemRow: DbRow,
  dbOverride?: D1Database,
  budget?: SubrequestBudget,
  indexNowHost?: string
): Promise<VerificationResult> {
  const db = dbOverride ?? getD1(env);
  const { itemId, verifiable, securityReport } = buildVerifiableAndSecurity(itemRow);

  try {
    const result = await analyzeItem(verifiable, securityReport, env);
    await persistVerificationResult(db, itemId, result, indexNowHost);
    return result;
  } catch (err) {
    if (!budget || budget.trySpend()) {
      await d1Run(db, `UPDATE items SET status = 'failed' WHERE id = ?`, [itemId]).catch(() => {});
    }
    throw err;
  }
}

async function insertSignalRow(
  db: D1Database,
  signal: CollectedSignal,
  source: SourceItem | null,
  contentType: string,
  rawSummary: string,
  rawContent: string,
  metadata: Record<string, unknown>
): Promise<DbRow | null> {
  const [inserted] = await d1Batch<DbRow>(db, [{
    sql: `INSERT INTO items (
      source_id,
      canonical_url,
      content_type,
      provenance,
      title,
      author,
      raw_summary,
      raw_content,
      metadata_json,
      status,
      published_at,
      fetched_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (canonical_url) DO NOTHING
    RETURNING *`,
    params: [
      source ? source.id : null,
      signal.canonicalUrl,
      contentType,
      signal.provenance || 'community',
      truncateText(signal.title, 500),
      truncateText(signal.author, 190),
      rawSummary,
      rawContent,
      toJsonText(metadata),
      'pending',
      toIso(signal.publishedAt),
      nowIso(),
    ],
  }, {
    sql: 'DELETE FROM fetch_candidates WHERE canonical_url = ?',
    params: [signal.canonicalUrl],
  }]);

  return inserted.results[0] ?? null;
}

async function enrichAndInsertSignal(
  env: WorkerEnv,
  signal: CollectedSignal,
  source: SourceItem | null,
  allowGitHubInspection: boolean,
  dbOverride?: D1Database
): Promise<DbRow | null> {
  const db = dbOverride ?? getD1(env);
  const metadata: Record<string, unknown> = { ...(signal.metadata ?? {}) };
  if (source) {
    metadata.pack_code = source.packCode;
  }

  let rawContent = signal.rawContent ?? '';
  let rawSummary = signal.rawSummary ?? '';
  let contentType = signal.contentType || 'article';

  const repoRef = extractRepoRef(signal.canonicalUrl);
  if (allowGitHubInspection && repoRef && !('detected_files' in metadata)) {
    const inspected = await inspectGitHubRepo(repoRef.canonicalRepoUrl, env);
    if (inspected) {
      Object.assign(metadata, inspected.metadata);
      if (rawContent.length < 200 && inspected.readme) {
        rawContent = inspected.readme;
      }
      if (!rawSummary && inspected.description) {
        rawSummary = inspected.description;
      }
      if (inspected.skillMdContent && contentType.toLowerCase() === 'repo') {
        contentType = 'skill';
      }
    }
  }

  return insertSignalRow(db, signal, source, contentType, rawSummary, rawContent, metadata);
}

export async function runFetchCycle(
  env: WorkerEnv,
  options?: RunFetchCycleOptions
): Promise<FetchRunSummary> {
  const db = options?.dbOverride ?? getD1(env);
  const budget =
    options?.budget ??
    new SubrequestBudget(
      options?.subrequestLimit ?? DEFAULT_CRON_SUBREQUEST_LIMIT,
      options?.initialSubrequests ?? 0
    );
  const maxNewItems = resolveCronMaxNewItems(env, options?.maxNewItems);
  const maxNewPerSource =
    typeof options?.maxNewPerSource === 'number' &&
    Number.isFinite(options.maxNewPerSource) &&
    options.maxNewPerSource >= 0
      ? Math.trunc(options.maxNewPerSource)
      : DEFAULT_MAX_NEW_PER_SOURCE;

  const newPublicItemIds: number[] = [];
  const summary: FetchRunSummary = {
    triggered: false,
    alreadyRunning: false,
    sourcesProcessed: 0,
    itemsDiscovered: 0,
    itemsAnalyzed: 0,
    retries: 0,
    newPublicItemIds,
    errors: [],
  };
  // 预留互斥租约、选源、候选与状态批处理、释放租约各一次。未领到额度不推进任何游标。
  if (!budget.trySpend(4)) {
    return { ...summary, status: 'error', errors: ['抓取预算不足'] };
  }
  const startedAt = nowIso();
  const leaseUntil = new Date(Date.now() + FETCH_LEASE_MS).toISOString();
  const lock = await d1First(db,
    `INSERT INTO task_status (task, status, updated_at, lease_until)
     VALUES ('fetch', 'running', ?, ?)
     ON CONFLICT(task) DO UPDATE SET status = 'running', issue = NULL, run_id = NULL,
       updated_at = excluded.updated_at, lease_until = excluded.lease_until
     WHERE lease_until IS NULL OR lease_until <= excluded.updated_at
     RETURNING task`, [startedAt, leaseUntil]);
  if (!lock) return { ...summary, alreadyRunning: true };

  summary.triggered = true;
  summary.status = 'error';
  try {
    const now = options?.scheduledTime ?? Date.now();
    const attemptedAt = new Date(now).toISOString();
    const sourceId = options?.sourceId ?? null;
    const limit = Math.min(resolveCronBatchSize(env, options?.batchSize), budget.remaining());
    const sourceRows = await d1All<DbRow>(db, sourceId === null
      ? `SELECT s.* FROM sources s LEFT JOIN source_attempts a ON a.source_id = s.id
         WHERE s.enabled = 1
           AND (COALESCE(a.attempted_at, s.last_fetched_at) IS NULL OR
                unixepoch(?) >= unixepoch(COALESCE(a.attempted_at, s.last_fetched_at)) + 60 * s.fetch_interval_min)
         ORDER BY COALESCE(a.attempted_at, s.last_fetched_at) ASC NULLS FIRST, s.id
         LIMIT ?`
      : 'SELECT * FROM sources WHERE id = ?',
      sourceId === null ? [attemptedAt, limit] : [sourceId]);
    if (sourceId !== null && !sourceRows.length) throw new Error(`Source not found: ${sourceId}`);

    const sources = sourceRows.map(mapSourceRow);
    const attempts: { id: number; error: string | null }[] = [];
    const statements: D1Statement[] = [];
    const llmEnabled = Boolean(env.FATHOM_LLM_API_KEY?.trim());
    const minSubrequestsForItem = llmEnabled ? MIN_SUBREQUESTS_FOR_NEW_ITEM : 2;
    const retryDeadline = Date.now() + HN_RETRY_WINDOW_MS;
    const collected = [];
    for (let i = 0; i < sources.length; i += SOURCE_CONCURRENCY) {
      const batch = sources.slice(i, i + SOURCE_CONCURRENCY);
      // 手动指定信源会跳过轮转的选源上限，仍须校验首抓额度。
      if (!budget.trySpend(batch.length)) break;
      collected.push(...await Promise.allSettled(batch.map(source => runCollectorForSource(source, env))));
    }
    // 先完成所有首抓，整轮只补试一次，并为计划内的分析留足额度。
    const timedOut = collected.findIndex((result, i) =>
      sources[i].sourceType.toLowerCase() === 'hn' && result.status === 'rejected' &&
      result.reason instanceof Error && result.reason.name === 'TimeoutError'
    );
    if (timedOut >= 0 && Date.now() + HN_RETRY_TIMEOUT_MS <= retryDeadline &&
        budget.remaining() > maxNewItems * minSubrequestsForItem && budget.trySpend()) {
      [collected[timedOut]] = await Promise.allSettled([
        collectHackerNews(sources[timedOut], HN_RETRY_TIMEOUT_MS),
      ]);
    }

    for (const [i, result] of collected.entries()) {
      const source = sources[i];
      let error = null;
      if (result.status === 'rejected') {
        const err = result.reason;
        const status = err instanceof Error && err.message.match(/\bHTTP \d{3}\b/)?.[0];
        error = err instanceof Error && err.name === 'TimeoutError'
          ? '抓取超时' : status ? `抓取失败（${status}）` : '抓取失败';
      }
      const signals = result.status === 'fulfilled' ? result.value : [];
      attempts.push({ id: source.id, error });
      if (error) summary.errors.push(`${source.name}：${error}`);
      // 同一事务持久化整轮候选和成功时间。只保留未入库网址，避免重复富化。
      for (const chunk of chunkArray(signals, 10)) {
        statements.push({
          sql: `INSERT OR IGNORE INTO fetch_candidates (source_id, canonical_url, signal_json)
                SELECT ?, value ->> '$.canonicalUrl', value FROM json_each(?)
                WHERE (value ->> '$.canonicalUrl') <> ''
                  AND NOT EXISTS (SELECT 1 FROM items WHERE canonical_url = (value ->> '$.canonicalUrl'))
                  AND NOT EXISTS (SELECT 1 FROM fetch_candidates WHERE canonical_url = (value ->> '$.canonicalUrl'))
                GROUP BY value ->> '$.canonicalUrl' ORDER BY MIN(key)
                LIMIT MAX(0, ? - (SELECT COUNT(*) FROM fetch_candidates WHERE source_id = ?))`,
          params: [source.id, toJsonText(chunk), MAX_QUEUED_PER_SOURCE, source.id],
        });
      }
    }
    summary.sourcesProcessed = attempts.length;
    const fetchFailures = summary.errors.length;
    const capacity = Math.min(maxNewItems, Math.floor(budget.remaining() / minSubrequestsForItem));
    const sourceFilter = sourceId === null ? 's.enabled = 1' : 's.id = ?';
    const sourceParams = sourceId === null ? [] : [sourceId];
    const attemptJson = toJsonText(attempts);
    statements.push(
      {
        sql: `INSERT OR REPLACE INTO source_attempts (source_id, attempted_at)
              SELECT value ->> '$.id', ? FROM json_each(?)`,
        params: [attemptedAt, attemptJson],
      },
      {
        sql: `UPDATE sources SET last_error = a.value ->> '$.error', updated_at = ?,
                last_fetched_at = CASE WHEN (a.value ->> '$.error') IS NULL THEN ? ELSE last_fetched_at END
              FROM json_each(?) a WHERE sources.id = (a.value ->> '$.id')`,
        params: [startedAt, startedAt, attemptJson],
      },
      {
        // 仅恢复最近一天内未产出分析的信源条目。首次至少等待一小时，重试后再等两小时。
        sql: `SELECT i.* FROM items i JOIN sources s ON s.id = i.source_id
              LEFT JOIN analysis_retries r ON r.item_id = i.id
              WHERE ${sourceFilter} AND i.status IN ('pending', 'failed')
                AND i.fetched_at >= ? AND i.fetched_at <= ?
                AND (r.item_id IS NULL OR (r.attempts < ? AND r.next_retry_at <= ?))
                AND NOT EXISTS (SELECT 1 FROM item_analyses WHERE item_id = i.id)
              ORDER BY COALESCE(r.next_retry_at, i.fetched_at), i.id LIMIT ?`,
        params: [...sourceParams, new Date(now - RETRY_WINDOW_MS).toISOString(),
          new Date(now - RETRY_DELAY_MS).toISOString(), MAX_ANALYSIS_RETRIES, attemptedAt,
          capacity > 0 && maxNewPerSource > 0 ? 1 : 0],
      },
      {
        // 每一轮每源各取一条。用最近一次实际入库的条目编号确定下轮起点，不依赖网络返回顺序。
        sql: `WITH ranked AS (
                SELECT q.id, q.source_id,
                  ROW_NUMBER() OVER (PARTITION BY q.source_id ORDER BY q.id) AS position
                FROM fetch_candidates q JOIN sources s ON s.id = q.source_id WHERE ${sourceFilter}
              )
              SELECT s.*, q.signal_json FROM ranked r
              JOIN fetch_candidates q ON q.id = r.id JOIN sources s ON s.id = r.source_id
              WHERE r.position <= ?
              ORDER BY r.position, (SELECT MAX(i.id) FROM items i WHERE i.source_id = s.id), s.id
              LIMIT ?`,
        params: [...sourceParams, maxNewPerSource, capacity],
      }
    );
    const results = await d1Batch<DbRow>(db, statements);
    const [retry] = results[results.length - 2].results;
    const candidates = results[results.length - 1].results;
    let attempted = 0;
    const planned = Math.min(capacity, candidates.length + (retry ? 1 : 0));
    let retriedSourceCount = 0;

    for (const row of retry ? [retry, ...candidates] : candidates) {
      if (attempted >= maxNewItems || !budget.canSpend(minSubrequestsForItem)) break;
      let item: DbRow;
      if (row === retry) {
        // 先记次数再调模型，即使在写分析前被中断也不会无限重算。
        budget.record();
        await d1Run(db,
          `INSERT INTO analysis_retries (item_id, attempts, next_retry_at) VALUES (?, 1, ?)
           ON CONFLICT(item_id) DO UPDATE SET attempts = attempts + 1, next_retry_at = excluded.next_retry_at`,
          [row.id, new Date(now + 2 * RETRY_DELAY_MS).toISOString()]);
        summary.retries = 1;
        item = row;
      } else {
        const source = mapSourceRow(row);
        if (retry && source.id === Number(retry.source_id)) {
          retriedSourceCount++;
          if (retriedSourceCount >= maxNewPerSource) continue;
        }
        let signal = JSON.parse(String(row.signal_json)) as CollectedSignal;
        const canonicalUrl = signal.canonicalUrl;
        const metadata: Record<string, unknown> = { ...(signal.metadata ?? {}) };
        metadata.pack_code = source.packCode;

        let rawContent = signal.rawContent ?? '';
        let rawSummary = signal.rawSummary ?? '';
        let contentType = signal.contentType || 'article';

        // 仅在插入、分析、写回之外还有额度时才补全文本。
        const reserved = (planned - attempted) * minSubrequestsForItem;
        const enrichmentFetchRoom = budget.remaining() - reserved;
        const repoRef = extractRepoRef(canonicalUrl);
        const isReleaseUrl = canonicalUrl.includes('/releases/tag/');

        if (repoRef && !isReleaseUrl && !('detected_files' in metadata) && enrichmentFetchRoom > 0) {
          const hasRepoMetadata =
            source.sourceType.toLowerCase() === 'github_search' &&
            typeof metadata.stars === 'number';
          const topics = Array.isArray(metadata.topics)
            ? metadata.topics.filter((t): t is string => typeof t === 'string')
            : [];
          const enriched = await enrichGitHubRepoLean(repoRef.canonicalRepoUrl, env, {
            description: rawSummary || rawContent,
            contentType,
            packCode: source.packCode,
            topics,
            hasRepoMetadata,
            maxFetches: Math.min(2, enrichmentFetchRoom),
            canFetch: () => budget.remaining() > reserved,
            onFetch: () => budget.record(1),
          });
          if (enriched) {
            Object.assign(metadata, enriched.metadata);
            if (rawContent.length < 220 && enriched.readme) {
              rawContent = enriched.readme;
            }
            if (!rawSummary && enriched.description) {
              rawSummary = enriched.description;
            }
            if (enriched.skillMdContent && contentType.toLowerCase() === 'repo') {
              contentType = 'skill';
            }
          }
        } else if (
          source.sourceType.toLowerCase() === 'rss' &&
          rawContent.length < SHORT_CONTENT_THRESHOLD &&
          enrichmentFetchRoom >= 1 &&
          budget.trySpend(1)
        ) {
          const [enrichedRss] = await enrichShortSignals([signal]);
          if (enrichedRss) {
            signal = enrichedRss;
            rawContent = enrichedRss.rawContent ?? rawContent;
            rawSummary = enrichedRss.rawSummary ?? rawSummary;
            Object.assign(metadata, enrichedRss.metadata ?? {});
          }
        }

        budget.record();
        const inserted = await insertSignalRow(
          db, signal, source, contentType, rawSummary, rawContent, metadata
        );
        if (!inserted) continue;
        summary.itemsDiscovered++;
        item = inserted;
      }

      attempted++;
      budget.record(llmEnabled ? 2 : 1);
      const analysis = await analyzeAndPersist(env, item, db, budget, options?.indexNowHost);
      if (!analysis) {
        summary.errors.push(`条目 #${item.id} 分析写入失败`);
        continue;
      }
      summary.itemsAnalyzed++;
      if (llmEnabled && analysis.modelName === 'heuristic-v1') {
        summary.errors.push(`条目 #${item.id} 模型分析失败，已保留规则评分`);
      }
      if (isPubliclyIndexableItem(analysis)) newPublicItemIds.push(Number(item.id));
    }

    const allFailed = !summary.itemsAnalyzed && (attempted > 0 || fetchFailures === attempts.length);
    summary.status = !summary.errors.length ? 'ok' : allFailed ? 'error' : 'partial';
    if (summary.status === 'partial' && fetchFailures === 1 && attempts.length > 1 && summary.errors.length === 1) {
      summary.issue = 'source';
    }
    return summary;
  } finally {
    const finishedAt = nowIso();
    await d1Run(db,
      `UPDATE task_status SET status = ?, updated_at = ?, lease_until = NULL, failures = ?,
         issue = ?, run_id = ?,
         last_success_at = CASE WHEN ? = 'ok' THEN ? ELSE last_success_at END
       WHERE task = 'fetch' AND lease_until = ?`,
      [summary.status, finishedAt, summary.errors.length, summary.issue ?? null, options?.runId ?? null,
        summary.status, finishedAt, leaseUntil]);
  }
}

/**
 * Bounded scheduled self-heal guard for the top 100 non-skip high-score (score >= 80)
 * signals from the past 7 days. Repairs at most `Math.min(maxHeal, 1)` item missing `title_zh` or
 * `summary_en` without starving source fetching or burning tokens on medium/low signals.
 * When 0 items are missing, costs only 1 tiny SQL query and 0 LLM calls.
 */
export async function healTopRecentBilingualGaps(
  db: D1Database,
  env: WorkerEnv,
  budget: SubrequestBudget,
  maxHeal = DEFAULT_SELF_HEAL_MAX_ITEMS
): Promise<BilingualSelfHealResult | null> {
  const effectiveMaxHeal = Math.max(
    0,
    Math.min(Math.trunc(Number.isFinite(maxHeal) ? maxHeal : DEFAULT_SELF_HEAL_MAX_ITEMS), 1)
  );
  if (
    !env.FATHOM_LLM_API_KEY?.trim() ||
    effectiveMaxHeal <= 0 ||
    budget.remaining() < SELF_HEAL_MIN_START_BUDGET
  ) {
    // 跳过时不更新任务状态，查询成功且没有缺项时才返回零计数。
    return null;
  }

  budget.record(1);
  const cutoffIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const topRows = await d1All<DbRow>(
    db,
    `WITH recent_top AS (
        SELECT
          i.id,
          i.canonical_url,
          i.content_type,
          i.provenance,
          i.title,
          i.author,
          i.raw_summary,
          COALESCE(a.score, 0) AS score,
          a.title_zh,
          a.summary_en,
          COALESCE(i.published_at, i.fetched_at) AS effective_at
        FROM items i
        INNER JOIN item_analyses a ON a.item_id = i.id
        WHERE COALESCE(i.published_at, i.fetched_at) >= ?
          AND LOWER(COALESCE(a.verdict, '')) <> 'skip'
          AND COALESCE(a.score, 0) >= ?
        ORDER BY COALESCE(a.score, 0) DESC, COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST, i.id DESC
        LIMIT ?
      )
      SELECT
        rt.id,
        rt.canonical_url,
        rt.content_type,
        rt.provenance,
        rt.title,
        rt.author,
        rt.raw_summary,
        i.raw_content,
        i.metadata_json,
        rt.title_zh,
        rt.summary_en
      FROM recent_top rt
      INNER JOIN items i ON i.id = rt.id
      WHERE NULLIF(TRIM(COALESCE(rt.title_zh, '')), '') IS NULL
        OR NULLIF(TRIM(COALESCE(rt.summary_en, '')), '') IS NULL
      ORDER BY rt.score DESC, rt.effective_at DESC NULLS LAST, rt.id DESC
      LIMIT ?`,
    [cutoffIso, SELF_HEAL_MIN_SCORE, SELF_HEAL_TOP_WINDOW, effectiveMaxHeal]
  );

  const candidates = topRows.filter(
    (row) => !normalizeNullableText(row.title_zh) || !normalizeNullableText(row.summary_en)
  );
  if (candidates.length === 0) {
    return { checked: topRows.length, healed: 0 };
  }

  let healed = 0;
  for (const itemRow of candidates.slice(0, effectiveMaxHeal)) {
    if (budget.remaining() < SELF_HEAL_MIN_ITEM_BUDGET) {
      break;
    }
    const { itemId, verifiable, securityReport } = buildVerifiableAndSecurity(itemRow);
    if (!Number.isSafeInteger(itemId) || itemId <= 0) {
      continue;
    }
    try {
      budget.record(1);
      const result = await analyzeItem(verifiable, securityReport, env);
      if (
        result.modelName === 'heuristic-v1' ||
        !normalizeNullableText(result.titleZh) ||
        !normalizeNullableText(result.summaryEn)
      ) {
        continue;
      }
      budget.record(1);
      await persistVerificationResult(db, itemId, result);
      healed++;
    } catch {
      // Best-effort per-item repair: never fail the scheduled Cron tick.
    }
  }

  return { checked: topRows.length, healed };
}

export async function getItemDetailById(
  env: WorkerEnv,
  itemId: number,
  userId: number | null = null
): Promise<ItemDetail | null> {
  const db = getD1(env);
  const row = await d1First<DbRow>(
    db,
    `SELECT
      i.*,
      s.name AS source_name,
      s.pack_code AS source_pack_code,
      a.one_liner,
      a.title_zh,
      a.title_en,
      a.summary_zh,
      a.summary_en,
      a.highlights_zh_json,
      a.highlights_en_json,
      a.verdict,
      a.score,
      a.highlights_json,
      a.fit_scenarios,
      a.tags_json,
      a.security_report_json,
      a.model_name,
      a.analyzed_at
    FROM items i
    LEFT JOIN sources s ON s.id = i.source_id
    LEFT JOIN item_analyses a ON a.item_id = i.id
    WHERE i.id = ?
    LIMIT 1`,
    [itemId]
  );
  if (!row) return null;

  let noteRow: DbRow | null = null;
  if (userId != null) {
    noteRow = await d1First<DbRow>(
      db,
      `SELECT is_bookmarked, is_read, note_markdown, updated_at
       FROM user_notes
       WHERE user_id = ? AND item_id = ?
       LIMIT 1`,
      [userId, itemId]
    );
  }

  const metadata = fromJsonText<Record<string, unknown>>(row.metadata_json, {});
  const packCode =
    typeof row.source_pack_code === 'string' && row.source_pack_code.trim()
      ? row.source_pack_code
      : typeof metadata.pack_code === 'string' && metadata.pack_code.trim()
        ? metadata.pack_code
        : 'ai_agent';

  const hasAnalysis = row.one_liner != null || row.verdict != null;
  const titleZh = hasAnalysis ? normalizeNullableText(row.title_zh) : null;
  const titleEn = hasAnalysis ? normalizeNullableText(row.title_en) : null;
  const summaryZh = hasAnalysis ? normalizeNullableText(row.summary_zh) : null;
  const summaryEn = hasAnalysis ? normalizeNullableText(row.summary_en) : null;
  const highlightsZh = hasAnalysis ? asStringList(row.highlights_zh_json) : [];
  const highlightsEn = hasAnalysis ? asStringList(row.highlights_en_json) : [];

  return {
    id: Number(row.id),
    sourceId: row.source_id == null ? null : Number(row.source_id),
    sourceName:
      typeof row.source_name === 'string' && row.source_name.trim()
        ? row.source_name
        : 'Manual Ingest',
    packCode,
    canonicalUrl: String(row.canonical_url ?? ''),
    contentType: String(row.content_type ?? 'article'),
    provenance: String(row.provenance ?? 'community'),
    title: String(row.title ?? ''),
    titleZh,
    titleEn,
    summaryZh,
    summaryEn,
    highlightsZh,
    highlightsEn,
    author: String(row.author ?? ''),
    rawSummary: String(row.raw_summary ?? ''),
    rawContent: String(row.raw_content ?? ''),
    metadata,
    status: String(row.status ?? 'pending'),
    publishedAt: toIso(row.published_at ?? row.fetched_at),
    fetchedAt: toIso(row.fetched_at),
    analysis: hasAnalysis
      ? {
          oneLiner: String(row.one_liner ?? ''),
          titleZh,
          titleEn,
          summaryZh,
          summaryEn,
          highlightsZh,
          highlightsEn,
          verdict: String(row.verdict ?? 'skim'),
          score: Number(row.score ?? 50),
          highlights: asStringList(row.highlights_json),
          fitScenarios: String(row.fit_scenarios ?? ''),
          tags: asStringList(row.tags_json),
          securityReport: fromJsonText<SecurityReport>(
            row.security_report_json,
            defaultSecurityReport()
          ),
          modelName: String(row.model_name ?? ''),
          analyzedAt: toIso(row.analyzed_at),
        }
      : null,
    note: noteRow
      ? {
          isBookmarked: fromBoolInt(noteRow.is_bookmarked),
          isRead: fromBoolInt(noteRow.is_read),
          noteMarkdown: String(noteRow.note_markdown ?? ''),
          updatedAt: toIsoOrNull(noteRow.updated_at),
        }
      : {
          isBookmarked: false,
          isRead: false,
          noteMarkdown: '',
          updatedAt: null,
        },
    eventKey: extractEventKey(
      String(row.canonical_url ?? ''),
      metadata,
      String(row.title ?? ''),
      String(row.raw_summary ?? '')
    ),
    resonanceCount: 1,
    resonanceBoost: 0,
    relatedSignals: [],
  };
}

function extractMetaContent(html: string, names: string[]): string {
  const metaRegex = /<meta\b[^>]*>/gi;
  const targets = new Set(names.map((n) => n.toLowerCase()));
  let match: RegExpExecArray | null;
  while ((match = metaRegex.exec(html)) !== null) {
    const tag = match[0];
    const nameMatch = /\b(?:name|property)\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    const attrName = (nameMatch?.[1] ?? nameMatch?.[2] ?? '').trim().toLowerCase();
    if (!targets.has(attrName)) continue;
    const contentMatch = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    const content = (contentMatch?.[1] ?? contentMatch?.[2] ?? '').trim();
    if (content) return content;
  }
  return '';
}

function extractHtmlTitle(html: string): string {
  const m = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return m ? stripHtmlTags(m[1]) : '';
}

export async function ingestManualUrl(
  env: WorkerEnv,
  input: { url: string; packCode?: string; contentType?: string },
  userId: number | null = null
): Promise<ItemDetail> {
  const canonicalUrl = canonicalizeUrl(input.url);
  validateSafeHttpUrl(canonicalUrl);

  const db = getD1(env);
  const existing = await d1First<DbRow>(
    db,
    `SELECT * FROM items WHERE canonical_url = ? LIMIT 1`,
    [canonicalUrl]
  );

  if (existing) {
    await analyzeAndPersist(env, existing, db);
    const detail = await getItemDetailById(env, Number(existing.id), userId);
    if (!detail) {
      throw new Error(`Failed to reload item ${existing.id}`);
    }
    return detail;
  }

  const resolvedPack = input.packCode?.trim() || 'ai_agent';
  const contentTypeHint = input.contentType?.trim() || '';
  const metadata: Record<string, unknown> = { pack_code: resolvedPack };

  let title = canonicalUrl;
  let author = 'manual';
  let summary = '';
  let content = '';
  let contentType = contentTypeHint || 'article';

  const repoRef = extractRepoRef(canonicalUrl);
  if (repoRef) {
    contentType = contentTypeHint || 'repo';
    const inspected = await inspectGitHubRepo(repoRef.canonicalRepoUrl, env);
    if (inspected) {
      title = inspected.description
        ? `${inspected.fullName} — ${truncateText(inspected.description, 100)}`
        : inspected.fullName;
      author = inspected.author;
      summary = inspected.description;
      content = inspected.readme || inspected.description;
      Object.assign(metadata, inspected.metadata);
      if (inspected.skillMdContent && !contentTypeHint) {
        contentType = 'skill';
      }
    } else {
      title = repoRef.fullName;
      author = repoRef.owner;
      summary = 'GitHub repository queued for inspection.';
    }
  } else {
    try {
      const response = await fetch(canonicalUrl, {
        headers: {
          'User-Agent': 'FathomRadar/0.2 (+https://radar.manbangbang.com)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) {
        const html = (await response.text()).slice(0, 512_000);
        const pageTitle = extractHtmlTitle(html);
        if (pageTitle) title = pageTitle;
        const metaDesc = extractMetaContent(html, ['description', 'og:description']);
        const metaAuthor = extractMetaContent(html, ['author']);
        if (metaAuthor) author = metaAuthor;
        const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html);
        const bodyText = stripHtmlTags(bodyMatch ? bodyMatch[1] : html);
        summary = metaDesc || truncateText(bodyText, 300);
        content = truncateText(bodyText, 24_000);
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : 'Error';
      summary = `Manually submitted URL (${name} while fetching live preview).`;
    }
  }

  const signal: CollectedSignal = {
    canonicalUrl,
    contentType,
    provenance: 'manual',
    title,
    author,
    rawSummary: summary,
    rawContent: content,
    metadata,
    publishedAt: new Date().toISOString(),
  };

  let savedRow = await enrichAndInsertSignal(env, signal, null, false, db);
  if (!savedRow) {
    savedRow = await d1First<DbRow>(
      db,
      `SELECT * FROM items WHERE canonical_url = ? LIMIT 1`,
      [canonicalUrl]
    );
  }
  if (!savedRow) {
    throw new Error('Failed to persist ingested URL');
  }

  await analyzeAndPersist(env, savedRow, db);
  const detail = await getItemDetailById(env, Number(savedRow.id), userId);
  if (!detail) {
    throw new Error(`Failed to load ingested item ${savedRow.id}`);
  }
  return detail;
}

export async function reanalyzeItemById(
  env: WorkerEnv,
  itemId: number,
  userId: number | null = null
): Promise<ItemDetail | null> {
  const db = getD1(env);
  const itemRow = await d1First<DbRow>(
    db,
    `SELECT * FROM items WHERE id = ? LIMIT 1`,
    [itemId]
  );
  if (!itemRow) return null;

  await analyzeAndPersist(env, itemRow, db);
  return getItemDetailById(env, itemId, userId);
}

export const MISSING_BILINGUAL_SQL_CONDITION = `(
  a.id IS NULL
  OR COALESCE(a.one_liner, '') NOT GLOB '*[一-鿿]*'
  OR NULLIF(TRIM(COALESCE(a.title_zh, '')), '') IS NULL
  OR NULLIF(TRIM(COALESCE(a.summary_zh, '')), '') IS NULL
  OR NULLIF(TRIM(COALESCE(a.summary_en, '')), '') IS NULL
)`;

export async function reanalyzeBatch(
  env: WorkerEnv,
  options?: ReanalyzeBatchRequest,
  dbOverride?: D1Database
): Promise<ReanalyzeBatchResponse> {
  const db = dbOverride ?? getD1(env);
  const limit = normalizeBatchLimit(options?.limit);
  const minScore = normalizeMinScore(options?.minScore);
  const filterMissingBilingual =
    options?.onlyMissingBilingual !== undefined
      ? options.onlyMissingBilingual
      : options?.onlyNonChinese !== false;

  const orderBySql = `
    ORDER BY
      CASE WHEN LOWER(COALESCE(a.verdict, '')) = 'skip' THEN 1 ELSE 0 END ASC,
      COALESCE(a.score, 0) DESC,
      COALESCE(i.published_at, i.fetched_at) DESC NULLS LAST,
      i.id DESC
  `;

  const selectSql = filterMissingBilingual
    ? `
      SELECT i.*
      FROM items i
      LEFT JOIN item_analyses a ON a.item_id = i.id
      WHERE COALESCE(a.score, 0) >= ?
        AND ${MISSING_BILINGUAL_SQL_CONDITION}
      ${orderBySql}
      LIMIT ?
    `
    : `
      SELECT i.*
      FROM items i
      LEFT JOIN item_analyses a ON a.item_id = i.id
      WHERE COALESCE(a.score, 0) >= ?
      ${orderBySql}
      LIMIT ?
    `;

  const selectedRows = await d1All<DbRow>(db, selectSql, [minScore, limit]);

  let processed = 0;
  let updated = 0;
  const errors: string[] = [];
  const processedIds: number[] = [];

  for (let i = 0; i < selectedRows.length; i += REANALYZE_BATCH_CONCURRENCY) {
    const slice = selectedRows.slice(i, i + REANALYZE_BATCH_CONCURRENCY);
    await Promise.all(
      slice.map(async (itemRow) => {
        const itemId = Number(itemRow.id);
        processed++;
        if (Number.isSafeInteger(itemId) && itemId > 0) {
          processedIds.push(itemId);
        }
        try {
          await analyzeAndPersistOrThrow(env, itemRow, db);
          updated++;
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          errors.push(`Item ${itemId}: ${reason}`);
        }
      })
    );
  }

  const missingRemainingRow = await d1First<DbRow>(
    db,
    `SELECT COUNT(*) AS remaining
     FROM items i
     LEFT JOIN item_analyses a ON a.item_id = i.id
     WHERE COALESCE(a.score, 0) >= ?
       AND ${MISSING_BILINGUAL_SQL_CONDITION}`,
    [minScore]
  );
  const remainingMissingBilingual = Number(missingRemainingRow?.remaining ?? 0);

  let remaining: number;
  if (filterMissingBilingual) {
    remaining = remainingMissingBilingual;
  } else if (processedIds.length > 0) {
    // processedIds 最多为 MAX_REANALYZE_BATCH_LIMIT（20），远低于 80 参数分块上限。
    const remainingRow = await d1First<DbRow>(
      db,
      `SELECT COUNT(*) AS remaining
       FROM items i
       LEFT JOIN item_analyses a ON a.item_id = i.id
       WHERE COALESCE(a.score, 0) >= ?
         AND i.id NOT IN (${sqlPlaceholders(processedIds.length)})`,
      [minScore, ...processedIds]
    );
    remaining = Number(remainingRow?.remaining ?? 0);
  } else {
    const remainingRow = await d1First<DbRow>(
      db,
      `SELECT COUNT(*) AS remaining
       FROM items i
       LEFT JOIN item_analyses a ON a.item_id = i.id
       WHERE COALESCE(a.score, 0) >= ?`,
      [minScore]
    );
    remaining = Number(remainingRow?.remaining ?? 0);
  }

  const failed = Math.max(0, processed - updated);

  return {
    requested: limit,
    processed,
    updated,
    failed,
    remaining,
    remainingMissingBilingual,
    errors,
  };
}

export function normalizeCleanupOlderThanDays(raw: number | string | null | undefined): number {
  if (raw === undefined || raw === null) {
    return DEFAULT_CLEANUP_OLDER_THAN_DAYS;
  }
  if (typeof raw === 'string' && !raw.trim()) {
    return DEFAULT_CLEANUP_OLDER_THAN_DAYS;
  }
  const parsed = typeof raw === 'number' ? raw : Number(raw.trim());
  if (!Number.isFinite(parsed)) {
    return DEFAULT_CLEANUP_OLDER_THAN_DAYS;
  }
  return Math.max(
    MIN_CLEANUP_OLDER_THAN_DAYS,
    Math.min(Math.trunc(parsed), MAX_CLEANUP_OLDER_THAN_DAYS)
  );
}

/**
 * Safely deletes old low-signal ('skip') items that are NOT bookmarked or annotated by any user.
 * Cascading foreign keys clean up associated item_analyses and read-only user_notes rows.
 */
export async function cleanupOldSkipNoise(
  env: WorkerEnv,
  olderThanDays?: number | string | null,
  dbOverride?: D1Database
): Promise<CleanupItemsResponse> {
  const effectiveDays = normalizeCleanupOlderThanDays(olderThanDays);
  const db = dbOverride ?? getD1(env);
  const cutoffIso = new Date(Date.now() - effectiveDays * 24 * 60 * 60 * 1000).toISOString();

  const deleted = await d1All<{ id: number }>(
    db,
    `DELETE FROM items
     WHERE COALESCE(published_at, fetched_at) < ?
       AND EXISTS (
         SELECT 1
         FROM item_analyses ia
         WHERE ia.item_id = items.id
           AND LOWER(ia.verdict) = 'skip'
       )
       AND NOT EXISTS (
         SELECT 1
         FROM user_notes un
         WHERE un.item_id = items.id
           AND (un.is_bookmarked = 1 OR TRIM(COALESCE(un.note_markdown, '')) <> '')
       )
     RETURNING id`,
    [cutoffIso]
  );
  return {
    deletedItems: deleted.length,
    olderThanDays: effectiveDays,
  };
}
