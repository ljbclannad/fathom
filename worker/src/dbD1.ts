import type { WorkerEnv } from './types';

export interface D1Statement {
  sql: string;
  params?: readonly unknown[];
}

/** D1 单条 SQL 绑定参数上限为 100，IN 查询按 80 分块留出安全余量。 */
export const D1_IN_CHUNK_SIZE = 80;

export function chunkArray<T>(values: readonly T[], size: number = D1_IN_CHUNK_SIZE): T[][] {
  const safeSize = Math.max(1, Math.trunc(size));
  const chunks: T[][] = [];
  for (let index = 0; index < values.length; index += safeSize) {
    chunks.push(values.slice(index, index + safeSize));
  }
  return chunks;
}

export function sqlPlaceholders(count: number): string {
  if (count <= 0) {
    return '';
  }
  return Array.from({ length: count }, () => '?').join(', ');
}

/**
 * 从 Worker 环境中获取 Cloudflare D1 绑定，缺失时抛出明确错误。
 */
export function getD1(env: WorkerEnv): D1Database {
  const db = env.DB;
  if (!db) {
    throw new Error('D1 binding DB is not configured');
  }
  return db;
}

function bindParams(statement: D1PreparedStatement, params: readonly unknown[] = []): D1PreparedStatement {
  return params.length > 0 ? statement.bind(...params) : statement;
}

// 仅累计当前实例实际收到的行数。冷启动会清零，无法据此推断账户剩余额度。
const UTC_DAY_MS = 86_400_000;
const WARN_READS = 3_500_000;
const REDUCE_READS = 4_000_000;
export const D1_QUOTA_RETRY_SECONDS = 5 * 60;
let readDay = -1;
let localReads = 0;
let quotaUntil = 0;

export function isD1DailyLimitError(error: unknown): boolean {
  return error instanceof Error && /daily row (?:read|write) limit/i.test(error.message);
}

export function reduceDetailReads(): boolean {
  const now = Date.now();
  return Math.floor(now / UTC_DAY_MS) === readDay &&
    (localReads >= REDUCE_READS || now < quotaUntil);
}

async function observeD1<T extends D1Result | D1Result[]>(execute: () => Promise<T>): Promise<T> {
  const day = Math.floor(Date.now() / UTC_DAY_MS);
  if (day !== readDay) {
    readDay = day;
    localReads = 0;
    quotaUntil = 0;
  }
  try {
    const result = await execute();
    if (readDay !== day) return result;
    const previous = localReads;
    for (const statement of Array.isArray(result) ? result : [result]) {
      localReads += statement.meta.rows_read;
    }
    if (previous < REDUCE_READS && localReads >= REDUCE_READS) {
      console.warn('[fathom-worker] 本实例今日 D1 读取量较高，暂停详情附加查询', { localReads });
    } else if (previous < WARN_READS && localReads >= WARN_READS) {
      console.warn('[fathom-worker] 本实例 D1 读取预警，请核对账户用量', { localReads });
    }
    return result;
  } catch (error) {
    const now = Date.now();
    if (readDay === day && isD1DailyLimitError(error) && now >= quotaUntil) {
      quotaUntil = now + D1_QUOTA_RETRY_SECONDS * 1000;
      console.warn('[fathom-worker] D1 已报告日限额错误，暂时跳过详情附加查询');
    }
    throw error;
  }
}

/**
 * 查询多行结果。
 */
export async function d1All<T>(
  db: D1Database,
  sql: string,
  params: readonly unknown[] = []
): Promise<T[]> {
  const result = await observeD1(() => bindParams(db.prepare(sql), params).all<T>());
  return result.results ?? [];
}

/**
 * 查询单行结果，无匹配时返回 null。
 */
export async function d1First<T>(
  db: D1Database,
  sql: string,
  params: readonly unknown[] = []
): Promise<T | null> {
  // first() 不返回读取计量，复用同一次查询的结果和 meta。
  const rows = await d1All<T>(db, sql, params);
  return rows[0] ?? null;
}

/**
 * 执行写入/DDL 语句并返回 D1Result（含 meta）。
 */
export async function d1Run<T = Record<string, unknown>>(
  db: D1Database,
  sql: string,
  params: readonly unknown[] = []
): Promise<D1Result<T>> {
  return observeD1(() => bindParams(db.prepare(sql), params).run<T>());
}

/**
 * 以单个 D1 batch 原子执行多条语句。
 */
export async function d1Batch<T = unknown>(
  db: D1Database,
  statements: readonly D1Statement[]
): Promise<D1Result<T>[]> {
  const prepared = statements.map(({ sql, params }) =>
    bindParams(db.prepare(sql), params ?? [])
  );
  return observeD1(() => db.batch<T>(prepared));
}

/**
 * 将布尔值/常见数据库布尔表示转换为 SQLite 的 0 / 1。
 */
export function toBoolInt(value: unknown): 0 | 1 {
  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) && value !== 0 ? 1 : 0;
  }
  if (typeof value === 'bigint') {
    return value !== 0n ? 1 : 0;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    return normalized === '1' || normalized === 'true' ? 1 : 0;
  }
  return 0;
}

/**
 * 将从 SQLite INTEGER 列读取的布尔值还原为 boolean。
 */
export function fromBoolInt(value: unknown): boolean {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) && value !== 0;
  }
  if (typeof value === 'bigint') {
    return value !== 0n;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    return normalized === '1' || normalized === 'true';
  }
  return false;
}

/**
 * 序列化为合法 JSON 文本（undefined 等不可序列化值回退为 'null'）。
 */
export function toJsonText(value: unknown): string {
  const json = JSON.stringify(value ?? null);
  return json === undefined ? 'null' : json;
}

/**
 * 解析 JSON 文本，空值或非法 JSON 时返回 fallback。
 */
export function fromJsonText<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) {
    return fallback;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return fallback;
    }
    try {
      const parsed = JSON.parse(trimmed);
      return parsed === null || parsed === undefined ? fallback : (parsed as T);
    } catch {
      return fallback;
    }
  }
  return value as T;
}

/**
 * 将字符串数组序列化为 JSON 文本。
 */
export function toStringArrayJson(values: readonly unknown[] | null | undefined): string {
  const strings = Array.isArray(values)
    ? values.filter((entry): entry is string => typeof entry === 'string')
    : [];
  return JSON.stringify(strings);
}

/**
 * 解析字符串数组 JSON，非法输入或非数组时返回空数组，并过滤非字符串元素。
 */
export function fromStringArrayJson(value: unknown): string[] {
  let candidate: unknown = value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return [];
    }
    try {
      candidate = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(candidate)) {
    return [];
  }
  return candidate.filter((entry): entry is string => typeof entry === 'string');
}

/**
 * 转义 SQLite LIKE 模式中的通配符与转义符，配合 `LIKE ? ESCAPE '\'`。
 */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * 返回当前 UTC 时间的 ISO-8601 字符串。
 */
export function nowIso(date: Date = new Date()): string {
  return date.toISOString();
}

/**
 * 将 Date、时间戳数字或时间字符串转换为 ISO-8601 字符串，缺失/非法时返回 null。
 */
export function toIsoOrNull(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (typeof value === 'number') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    const date = new Date(trimmed);
    return Number.isNaN(date.getTime()) ? trimmed : date.toISOString();
  }
  return null;
}

/**
 * 将任意时间值转换为非空 ISO-8601 字符串（缺失/非法时回退为当前 UTC 时间）。
 */
export function toIso(value: unknown): string {
  return toIsoOrNull(value) ?? nowIso();
}
