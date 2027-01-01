import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { d1Run, sqlPlaceholders } from '../../src/dbD1';
import { asD1Database, SqliteD1Database } from './sqliteD1';

const migrationsDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../migrations');
export const TEST_INIT_SQL = readFileSync(resolve(migrationsDir, '0001_init.sql'), 'utf8');
export const TEST_SEED_SQL = readFileSync(resolve(migrationsDir, '0002_seed_sources.sql'), 'utf8');
export const TEST_CONTENT_CACHE_SQL = readFileSync(resolve(migrationsDir, '0003_content_cache.sql'), 'utf8');
export const TEST_EFFECTIVE_TIME_SQL = readFileSync(resolve(migrationsDir, '0006_items_effective_time.sql'), 'utf8');

const openAdapters: SqliteD1Database[] = [];

export interface TestD1Context {
  adapter: SqliteD1Database;
  db: D1Database;
  close: () => void;
}

export interface CreateTestD1Options {
  migrate?: boolean;
  seedSources?: boolean;
}

export function createTestD1(options: CreateTestD1Options = {}): TestD1Context {
  const adapter = new SqliteD1Database(':memory:');
  openAdapters.push(adapter);
  const db = asD1Database(adapter);
  if (options.migrate !== false) {
    adapter.rawDb.exec(TEST_INIT_SQL);
    if (options.seedSources !== false) {
      adapter.rawDb.exec(TEST_SEED_SQL);
    }
    adapter.rawDb.exec(TEST_CONTENT_CACHE_SQL);
    adapter.rawDb.exec(readFileSync(resolve(migrationsDir, '0004_feed_tasks.sql'), 'utf8'));
    adapter.rawDb.exec(readFileSync(resolve(migrationsDir, '0005_indexnow_queue.sql'), 'utf8'));
    adapter.rawDb.exec(TEST_EFFECTIVE_TIME_SQL);
  }
  const close = () => {
    const index = openAdapters.indexOf(adapter);
    if (index >= 0) {
      openAdapters.splice(index, 1);
    }
    adapter.close();
  };
  return { adapter, db, close };
}

export function closeAllTestD1(): void {
  while (openAdapters.length > 0) {
    const adapter = openAdapters.pop();
    try {
      adapter?.close();
    } catch {
      // 忽略已关闭连接
    }
  }
}

function encodeTestValue(value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === 'object' && !(value instanceof Uint8Array)) {
    return JSON.stringify(value);
  }
  return value;
}

/** 向指定表插入测试数据（对象/数组自动序列化为 JSON 文本，布尔转为 0/1）。 */
export async function insertRow(
  db: D1Database,
  table: string,
  row: Record<string, unknown>
): Promise<number> {
  const columns = Object.keys(row);
  const params = columns.map((column) => encodeTestValue(row[column]));
  const result = await d1Run(
    db,
    `INSERT INTO ${table} (${columns.map((column) => `"${column}"`).join(', ')})
     VALUES (${sqlPlaceholders(columns.length)})`,
    params
  );
  return Number(result.meta.last_row_id);
}

/** 构造一个 prepare 即失败的 D1，用于验证数据库异常降级路径。 */
export function createFailingD1(message = 'simulated D1 failure'): D1Database {
  return {
    prepare() {
      throw new Error(message);
    },
    batch() {
      return Promise.reject(new Error(message));
    },
    exec() {
      return Promise.reject(new Error(message));
    },
  } as unknown as D1Database;
}
