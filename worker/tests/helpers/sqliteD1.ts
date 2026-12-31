import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';

function normalizeParam(value: unknown): SQLInputValue {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }
  if (
    typeof value === 'number' ||
    typeof value === 'bigint' ||
    typeof value === 'string' ||
    value instanceof Uint8Array
  ) {
    return value;
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  return value as SQLInputValue;
}

function normalizeRow<T>(row: Record<string, unknown>): T {
  return { ...row } as T;
}

function buildMeta(changes = 0, lastRowId = 0, duration = 0): D1Result['meta'] {
  return {
    duration,
    size_after: 0,
    rows_read: 0,
    rows_written: changes,
    last_row_id: lastRowId,
    changed_db: changes > 0,
    changes,
  };
}

function returnsRows(sql: string): boolean {
  const withoutComments = sql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').trim();
  return /^(select|with|pragma|explain)\b/i.test(withoutComments) || /\breturning\b/i.test(withoutComments);
}

class SqliteD1PreparedStatement {
  constructor(
    private readonly db: SqliteD1Database,
    private readonly sql: string,
    private readonly params: readonly unknown[] = []
  ) {}

  bind(...values: unknown[]): SqliteD1PreparedStatement {
    return new SqliteD1PreparedStatement(this.db, this.sql, [...this.params, ...values]);
  }

  private prepareStatement(): StatementSync {
    return this.db.rawDb.prepare(this.sql);
  }

  private boundParams(): SQLInputValue[] {
    return this.params.map(normalizeParam);
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const startedAt = Date.now();
    const statement = this.prepareStatement();
    const rows = statement.all(...this.boundParams()) as Record<string, unknown>[];
    return {
      success: true,
      results: rows.map((row) => normalizeRow<T>(row)),
      meta: buildMeta(0, 0, Date.now() - startedAt),
    };
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const statement = this.prepareStatement();
    const row = statement.get(...this.boundParams()) as Record<string, unknown> | undefined;
    if (!row) {
      return null;
    }
    if (colName !== undefined) {
      return (row[colName] ?? null) as T | null;
    }
    return normalizeRow<T>(row);
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const startedAt = Date.now();
    const statement = this.prepareStatement();
    const info = statement.run(...this.boundParams());
    const changes = Number(info.changes ?? 0);
    const lastRowId = Number(info.lastInsertRowid ?? 0);
    return {
      success: true,
      results: [] as T[],
      meta: buildMeta(changes, lastRowId, Date.now() - startedAt),
    };
  }

  async raw<T = unknown[]>(
    options?: { columnNames?: boolean }
  ): Promise<T[] | [string[], ...T[]]> {
    const statement = this.prepareStatement();
    const columnNames = statement.columns().map((column) => column.name);
    statement.setReturnArrays(true);
    const rows = statement.all(...this.boundParams()) as unknown as T[];
    if (options?.columnNames) {
      return [columnNames, ...rows] as [string[], ...T[]];
    }
    return rows as T[];
  }

  executeForBatch(): Promise<D1Result<unknown>> {
    return returnsRows(this.sql) ? this.all<unknown>() : this.run<unknown>();
  }
}

/**
 * 基于 Node 内置 node:sqlite（DatabaseSync）的最小 D1Database 测试适配器。
 * 仅用于测试，不进入 Worker 运行时依赖。
 */
export class SqliteD1Database {
  readonly rawDb: DatabaseSync;
  private batchQueue: Promise<void> = Promise.resolve();

  constructor(filename = ':memory:') {
    this.rawDb = new DatabaseSync(filename, { enableForeignKeyConstraints: true });
  }

  prepare(query: string): SqliteD1PreparedStatement {
    return new SqliteD1PreparedStatement(this, query);
  }

  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    const sqliteStatements = statements.map((statement) => {
      if (!(statement instanceof SqliteD1PreparedStatement)) {
        throw new TypeError('SqliteD1Database.batch only accepts statements prepared by the same adapter');
      }
      return statement;
    });

    // 串行化并发 batch，避免 Node SQLite 同步事务出现嵌套 BEGIN。
    const previous = this.batchQueue;
    let release!: () => void;
    this.batchQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;

    this.rawDb.exec('BEGIN');
    try {
      const results: D1Result<T>[] = [];
      for (const statement of sqliteStatements) {
        results.push((await statement.executeForBatch()) as D1Result<T>);
      }
      this.rawDb.exec('COMMIT');
      return results;
    } catch (error) {
      try {
        this.rawDb.exec('ROLLBACK');
      } catch {
        // 忽略回滚失败，保留原始错误
      }
      throw error;
    } finally {
      release();
    }
  }

  async exec(query: string): Promise<D1ExecResult> {
    const startedAt = Date.now();
    const count = query
      .replace(/--.*$/gm, '')
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean).length;
    this.rawDb.exec(query);
    return { count, duration: Date.now() - startedAt };
  }

  close(): void {
    this.rawDb.close();
  }
}

export function asD1Database(adapter: SqliteD1Database): D1Database {
  return adapter as unknown as D1Database;
}
