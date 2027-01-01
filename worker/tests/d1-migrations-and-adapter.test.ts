import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  d1All,
  d1Batch,
  d1First,
  d1Run,
  escapeLikePattern,
  fromBoolInt,
  fromJsonText,
  fromStringArrayJson,
  getD1,
  nowIso,
  toBoolInt,
  toIsoOrNull,
  toJsonText,
  toStringArrayJson,
} from '../src/dbD1';
import type { WorkerEnv } from '../src/types';
import { asD1Database, SqliteD1Database } from './helpers/sqliteD1';

const migrationsDir = resolve(dirname(fileURLToPath(import.meta.url)), '../migrations');
const initSql = readFileSync(resolve(migrationsDir, '0001_init.sql'), 'utf8');
const seedSql = readFileSync(resolve(migrationsDir, '0002_seed_sources.sql'), 'utf8');

const EXPECTED_TABLES = [
  'daily_digests',
  'item_analyses',
  'items',
  'model_catalog_entries',
  'model_catalog_refresh_runs',
  'sources',
  'study_sessions',
  'user_notes',
  'users',
  'webhooks',
];

const EXPECTED_INDEXES = [
  'idx_daily_digests_date_created',
  'idx_item_analyses_score',
  'idx_item_analyses_verdict',
  'idx_items_content_type',
  'idx_items_fetched_at',
  'idx_items_published_at',
  'idx_items_source_id',
  'idx_items_status',
  'idx_model_catalog_entries_order',
  'idx_model_catalog_refresh_runs_date',
  'idx_sources_enabled',
  'idx_sources_pack_code',
  'idx_study_sessions_item_id',
  'idx_user_notes_bookmarked',
  'idx_user_notes_is_read',
  'idx_user_notes_user_bookmarked',
  'idx_user_notes_user_is_read',
  'idx_webhooks_enabled',
];

interface SchemaSnapshot {
  tables: string[];
  indexes: string[];
  sourceCount: number;
  packCounts: Array<{ pack_code: string; count: number }>;
  userCount: number;
  mcpEndpoint: string | null;
  mcpCount: number;
  oldMcpCount: number;
  schemaSql: Array<{ name: string; sql: string }>;
}

const openDatabases: SqliteD1Database[] = [];

function createDb(): { adapter: SqliteD1Database; db: D1Database } {
  const adapter = new SqliteD1Database(':memory:');
  openDatabases.push(adapter);
  return { adapter, db: asD1Database(adapter) };
}

async function applyAllMigrations(db: D1Database): Promise<void> {
  await db.exec(initSql);
  await db.exec(seedSql);
}

async function snapshot(db: D1Database): Promise<SchemaSnapshot> {
  const tables = await d1All<{ name: string }>(
    db,
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
  );
  const indexes = await d1All<{ name: string }>(
    db,
    `SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY name`
  );
  const sourceCountRow = await d1First<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM sources');
  const packCounts = await d1All<{ pack_code: string; count: number }>(
    db,
    'SELECT pack_code, COUNT(*) AS count FROM sources GROUP BY pack_code ORDER BY pack_code'
  );
  const userCountRow = await d1First<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM users');
  const mcpRow = await d1First<{ endpoint: string }>(
    db,
    `SELECT endpoint FROM sources
     WHERE pack_code = 'ai_agent' AND source_type = 'github_search' AND name = 'GitHub Topic: mcp-server'
     LIMIT 1`
  );
  const mcpCountRow = await d1First<{ count: number }>(
    db,
    `SELECT COUNT(*) AS count FROM sources WHERE endpoint = 'topic:mcp-server stars:>=150'`
  );
  const oldMcpCountRow = await d1First<{ count: number }>(
    db,
    `SELECT COUNT(*) AS count FROM sources WHERE endpoint = 'topic:mcp-server stars:>=25'`
  );
  const schemaSql = await d1All<{ name: string; sql: string }>(
    db,
    `SELECT name, sql FROM sqlite_master WHERE type IN ('table', 'index') AND sql IS NOT NULL ORDER BY type, name`
  );

  return {
    tables: tables.map((row) => row.name),
    indexes: indexes.map((row) => row.name),
    sourceCount: Number(sourceCountRow?.count ?? 0),
    packCounts: packCounts.map((row) => ({ pack_code: row.pack_code, count: Number(row.count) })),
    userCount: Number(userCountRow?.count ?? 0),
    mcpEndpoint: mcpRow?.endpoint ?? null,
    mcpCount: Number(mcpCountRow?.count ?? 0),
    oldMcpCount: Number(oldMcpCountRow?.count ?? 0),
    schemaSql,
  };
}

afterEach(() => {
  while (openDatabases.length > 0) {
    openDatabases.pop()?.close();
  }
});

it('0005 增量迁移保留原告警和成功时间，不回填历史条目', async () => {
  const { db } = createDb();
  await applyAllMigrations(db);
  for (const migration of ['0003_content_cache.sql', '0004_feed_tasks.sql']) {
    await db.exec(readFileSync(resolve(migrationsDir, migration), 'utf8'));
  }
  await db.exec(`INSERT INTO items(id, canonical_url, title, status) VALUES (1, 'https://example.test', '旧文', 'analyzed');
    INSERT INTO item_analyses(item_id, one_liner, score) VALUES (1, '摘要', 90);
    INSERT INTO task_status(task, status, updated_at, last_success_at, failures)
    VALUES ('indexNow', 'partial', '2027-01-01', '2026-12-31', 1);`);
  await db.exec(readFileSync(resolve(migrationsDir, '0005_indexnow_queue.sql'), 'utf8'));
  expect(await d1First(db, 'SELECT status, issue, last_success_at, failures FROM task_status'))
    .toEqual({ status: 'partial', issue: 'history', last_success_at: '2026-12-31', failures: 1 });
  expect(await d1All(db, 'SELECT * FROM indexnow_queue')).toEqual([]);
});

describe('D1 migrations (0001_init + 0002_seed_sources)', () => {
  it('executes cleanly on a fresh SQLite database and creates the full V1-V9 schema', async () => {
    const { db } = createDb();
    await applyAllMigrations(db);

    const snap = await snapshot(db);
    expect(snap.tables).toEqual(EXPECTED_TABLES);
    expect(snap.indexes).toEqual(EXPECTED_INDEXES);

    // V2 (20) + V4 (14) + V6 (20) = 54 条信源
    expect(snap.sourceCount).toBe(54);
    expect(snap.packCounts).toEqual([
      { pack_code: 'ai_agent', count: 27 },
      { pack_code: 'ai_engineering', count: 18 },
      { pack_code: 'oss_design', count: 9 },
    ]);
    expect(snap.userCount).toBe(1);

    // V8 最新阈值生效，且旧阈值无残留
    expect(snap.mcpEndpoint).toBe('topic:mcp-server stars:>=150');
    expect(snap.mcpCount).toBe(1);
    expect(snap.oldMcpCount).toBe(0);

    // 所有种子信源的 config_json 都是合法 JSON
    const invalidJson = await d1First<{ count: number }>(
      db,
      'SELECT COUNT(*) AS count FROM sources WHERE json_valid(config_json) <> 1'
    );
    expect(Number(invalidJson?.count ?? 0)).toBe(0);

    // V5 / V7 / V9 关键字段存在
    const userColumns = await d1All<{ name: string }>(db, 'PRAGMA table_info(user_notes)');
    expect(userColumns.map((column) => column.name)).toEqual(
      expect.arrayContaining(['user_id', 'item_id', 'is_bookmarked', 'is_read', 'note_markdown', 'updated_at'])
    );
    const analysisColumns = await d1All<{ name: string }>(db, 'PRAGMA table_info(item_analyses)');
    expect(analysisColumns.map((column) => column.name)).toEqual(
      expect.arrayContaining([
        'title_zh',
        'title_en',
        'summary_zh',
        'summary_en',
        'highlights_zh_json',
        'highlights_en_json',
      ])
    );
    const modelColumns = await d1All<{ name: string }>(db, 'PRAGMA table_info(model_catalog_entries)');
    expect(modelColumns.map((column) => column.name)).toEqual(
      expect.arrayContaining(['slug', 'is_new', 'categories_json', 'sort_order'])
    );
  });

  it('is fully idempotent when all migration SQL is executed twice', async () => {
    const { db } = createDb();
    await applyAllMigrations(db);
    const first = await snapshot(db);

    await applyAllMigrations(db);
    const second = await snapshot(db);

    expect(second).toEqual(first);
    expect(second.tables).toEqual(EXPECTED_TABLES);
    expect(second.indexes).toEqual(EXPECTED_INDEXES);
    expect(second.sourceCount).toBe(54);
    expect(second.userCount).toBe(1);
    expect(second.mcpEndpoint).toBe('topic:mcp-server stars:>=150');
  });

  it('upgrades a legacy V2 mcp-server endpoint row to the V8 threshold without creating duplicates', async () => {
    const { db } = createDb();
    await db.exec(initSql);
    await d1Run(
      db,
      `INSERT INTO sources (pack_code, source_type, name, endpoint, config_json, fetch_interval_min, enabled)
       VALUES ('ai_agent', 'github_search', 'GitHub Topic: mcp-server', 'topic:mcp-server stars:>=25', '{}', 120, 1)`
    );

    await db.exec(seedSql);
    const rows = await d1All<{ id: number; endpoint: string }>(
      db,
      `SELECT id, endpoint FROM sources
       WHERE pack_code = 'ai_agent' AND source_type = 'github_search' AND name = 'GitHub Topic: mcp-server'`
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].endpoint).toBe('topic:mcp-server stars:>=150');

    const before = await snapshot(db);
    await db.exec(seedSql);
    expect(await snapshot(db)).toEqual(before);
  });

  it('enforces unique constraints, checks, foreign keys and cascades', async () => {
    const { db } = createDb();
    await applyAllMigrations(db);

    // sources 复合唯一约束
    await expect(
      d1Run(
        db,
        `INSERT INTO sources (pack_code, source_type, name, endpoint, config_json, fetch_interval_min, enabled)
         VALUES ('ai_agent', 'github_search', 'Duplicate', 'topic:agent-harness stars:>=10', '{}', 120, 1)`
      )
    ).rejects.toThrow();

    // 布尔 CHECK 约束
    await expect(
      d1Run(
        db,
        `INSERT INTO sources (pack_code, source_type, name, endpoint, config_json, fetch_interval_min, enabled)
         VALUES ('ai_agent', 'rss', 'Bad Bool', 'https://example.com/feed', '{}', 60, 2)`
      )
    ).rejects.toThrow();

    // items.canonical_url 唯一约束 + 外键约束
    await expect(
      d1Run(
        db,
        `INSERT INTO items (source_id, canonical_url, title) VALUES (999999, 'https://example.com/orphan', 'Orphan')`
      )
    ).rejects.toThrow();

    const itemInsert = await d1Run(
      db,
      `INSERT INTO items (source_id, canonical_url, title) VALUES (1, 'https://example.com/item-1', 'Item 1')`
    );
    expect(itemInsert.meta.changes).toBe(1);
    const itemId = Number(itemInsert.meta.last_row_id);
    expect(itemId).toBeGreaterThan(0);

    await expect(
      d1Run(
        db,
        `INSERT INTO items (canonical_url, title) VALUES ('https://example.com/item-1', 'Duplicate URL')`
      )
    ).rejects.toThrow();

    // item_analyses.item_id 唯一约束与 score CHECK
    await d1Run(
      db,
      `INSERT INTO item_analyses (item_id, one_liner, score) VALUES (?, 'first', 80)`,
      [itemId]
    );
    await expect(
      d1Run(db, `INSERT INTO item_analyses (item_id, one_liner, score) VALUES (?, 'second', 70)`, [itemId])
    ).rejects.toThrow();
    const secondItem = await d1Run(
      db,
      `INSERT INTO items (canonical_url, title) VALUES ('https://example.com/item-2', 'Item 2')`
    );
    await expect(
      d1Run(
        db,
        `INSERT INTO item_analyses (item_id, one_liner, score) VALUES (?, 'too high', 101)`,
        [Number(secondItem.meta.last_row_id)]
      )
    ).rejects.toThrow();

    // users.username / github_id 唯一约束
    await expect(
      d1Run(db, `INSERT INTO users (username, role) VALUES ('admin', 'USER')`)
    ).rejects.toThrow();
    await d1Run(
      db,
      `INSERT INTO users (github_id, username, role) VALUES ('gh-1', 'alice', 'USER')`
    );
    await expect(
      d1Run(db, `INSERT INTO users (github_id, username, role) VALUES ('gh-1', 'bob', 'USER')`)
    ).rejects.toThrow();
    const alice = await d1First<{ id: number }>(db, `SELECT id FROM users WHERE username = 'alice'`);

    // user_notes 复合唯一约束 (user_id, item_id)
    await d1Run(
      db,
      `INSERT INTO user_notes (user_id, item_id, is_bookmarked, is_read) VALUES (?, ?, 1, 0)`,
      [alice!.id, itemId]
    );
    await expect(
      d1Run(db, `INSERT INTO user_notes (user_id, item_id) VALUES (?, ?)`, [alice!.id, itemId])
    ).rejects.toThrow();

    // model_catalog_entries 主键约束
    await d1Run(
      db,
      `INSERT INTO model_catalog_entries (
         slug, name, vendor, vendor_badge, vendor_color, released_at, category, access_type,
         pricing_tier, official_url, tagline_zh, tagline_en, what_it_does_zh, what_it_does_en,
         how_to_use_zh, how_to_use_en, price_summary_zh, price_summary_en, price_detail_zh,
         price_detail_en, best_for_zh, best_for_en
       ) VALUES (
         'test-model', 'Test', 'Vendor', 'V', '#000', '2026-01', 'chat', 'overseas',
         'free', 'https://example.com', 'zh', 'en', 'zh', 'en', 'zh', 'en', 'zh', 'en', 'zh', 'en', 'zh', 'en'
       )`
    );
    await expect(
      d1Run(
        db,
        `INSERT INTO model_catalog_entries (
           slug, name, vendor, vendor_badge, vendor_color, released_at, category, access_type,
           pricing_tier, official_url, tagline_zh, tagline_en, what_it_does_zh, what_it_does_en,
           how_to_use_zh, how_to_use_en, price_summary_zh, price_summary_en, price_detail_zh,
           price_detail_en, best_for_zh, best_for_en
         ) VALUES (
           'test-model', 'Test', 'Vendor', 'V', '#000', '2026-01', 'chat', 'overseas',
           'free', 'https://example.com', 'zh', 'en', 'zh', 'en', 'zh', 'en', 'zh', 'en', 'zh', 'en', 'zh', 'en'
         )`
      )
    ).rejects.toThrow();

    // 删除 item 级联删除分析、笔记；删除 source 时 item.source_id 置空
    await d1Run(db, 'DELETE FROM items WHERE id = ?', [itemId]);
    expect(Number((await d1First<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM item_analyses'))?.count)).toBe(0);
    expect(Number((await d1First<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM user_notes'))?.count)).toBe(0);

    await d1Run(db, `UPDATE items SET source_id = 1 WHERE canonical_url = 'https://example.com/item-2'`);
    await d1Run(db, 'DELETE FROM sources WHERE id = 1');
    const orphanSourceId = await d1First<{ source_id: number | null }>(
      db,
      `SELECT source_id FROM items WHERE canonical_url = 'https://example.com/item-2'`
    );
    expect(orphanSourceId?.source_id).toBeNull();
  });
});

describe('D1 adapter helpers (dbD1.ts + sqliteD1.ts)', () => {
  it('getD1 returns the binding and throws a clear error when missing', () => {
    const { db } = createDb();
    const envWithDb = { DB: db } as unknown as WorkerEnv;
    expect(getD1(envWithDb)).toBe(db);
    const envWithoutDb = {} as unknown as WorkerEnv;
    expect(() => getD1(envWithoutDb)).toThrow(/D1 binding DB is not configured/);
  });

  it('supports d1Run/d1All/d1First/d1Batch with parameter binding', async () => {
    const { adapter, db } = createDb();
    await d1Run(
      db,
      `CREATE TABLE widgets (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         name TEXT NOT NULL UNIQUE,
         active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
       )`
    );

    const inserted = await d1Run(db, 'INSERT INTO widgets (name, active) VALUES (?, ?)', ['alpha', true]);
    expect(inserted.success).toBe(true);
    expect(inserted.meta.changes).toBe(1);
    expect(inserted.meta.last_row_id).toBe(1);

    await d1Run(db, 'INSERT INTO widgets (name, active) VALUES (?, ?)', ['beta', false]);

    const all = await d1All<{ id: number; name: string; active: number }>(
      db,
      'SELECT id, name, active FROM widgets ORDER BY id'
    );
    expect(all).toEqual([
      { id: 1, name: 'alpha', active: 1 },
      { id: 2, name: 'beta', active: 0 },
    ]);

    const first = await d1First<{ name: string }>(db, 'SELECT name FROM widgets WHERE active = ?', [0]);
    expect(first).toEqual({ name: 'beta' });
    expect(await d1First(db, 'SELECT name FROM widgets WHERE id = ?', [999])).toBeNull();

    // batch 原子执行
    const batchResults = await d1Batch(db, [
      { sql: 'INSERT INTO widgets (name) VALUES (?)', params: ['gamma'] },
      { sql: 'INSERT INTO widgets (name) VALUES (?)', params: ['delta'] },
    ]);
    expect(batchResults).toHaveLength(2);
    expect(batchResults.every((result) => result.success)).toBe(true);
    expect(Number((await d1First<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM widgets'))?.count)).toBe(4);

    // batch 中任一条失败则整体回滚
    await expect(
      d1Batch(db, [
        { sql: 'INSERT INTO widgets (name) VALUES (?)', params: ['epsilon'] },
        { sql: 'INSERT INTO widgets (name) VALUES (?)', params: ['alpha'] },
      ])
    ).rejects.toThrow();
    expect(Number((await d1First<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM widgets'))?.count)).toBe(4);

    // 适配器基础能力：first(colName)、raw、exec
    const rawBinding = db.prepare('SELECT name, active FROM widgets WHERE name = ?').bind('beta');
    expect(await rawBinding.first<string>('name')).toBe('beta');
    expect(await rawBinding.all<{ name: string; active: number }>()).toEqual({
      results: [{ name: 'beta', active: 0 }],
      success: true,
      meta: expect.any(Object),
    });
    const rawRows = await db.prepare('SELECT id, name FROM widgets ORDER BY id LIMIT 2').raw();
    expect(rawRows).toEqual([
      [1, 'alpha'],
      [2, 'beta'],
    ]);
    const rawWithColumns = await db.prepare('SELECT id, name FROM widgets ORDER BY id LIMIT 1').raw({ columnNames: true });
    expect(rawWithColumns).toEqual([
      ['id', 'name'],
      [1, 'alpha'],
    ]);

    const execResult = await adapter.exec('CREATE TABLE temp_exec (id INTEGER); INSERT INTO temp_exec (id) VALUES (1);');
    expect(execResult.count).toBe(2);
    expect(await d1First<{ id: number }>(db, 'SELECT id FROM temp_exec')).toEqual({ id: 1 });
  });

  it('converts booleans, JSON and string arrays correctly including edge cases', () => {
    expect(toBoolInt(true)).toBe(1);
    expect(toBoolInt(false)).toBe(0);
    expect(toBoolInt(1)).toBe(1);
    expect(toBoolInt(0)).toBe(0);
    expect(toBoolInt('true')).toBe(1);
    expect(toBoolInt('1')).toBe(1);
    expect(toBoolInt('false')).toBe(0);
    expect(toBoolInt('0')).toBe(0);
    expect(toBoolInt(null)).toBe(0);
    expect(toBoolInt(undefined)).toBe(0);
    expect(toBoolInt(Number.NaN)).toBe(0);

    expect(fromBoolInt(1)).toBe(true);
    expect(fromBoolInt(0)).toBe(false);
    expect(fromBoolInt('1')).toBe(true);
    expect(fromBoolInt('true')).toBe(true);
    expect(fromBoolInt('0')).toBe(false);
    expect(fromBoolInt(null)).toBe(false);
    expect(fromBoolInt(undefined)).toBe(false);
    expect(fromBoolInt(true)).toBe(true);
    expect(fromBoolInt(false)).toBe(false);

    expect(toJsonText({ a: 1, list: ['x'] })).toBe('{"a":1,"list":["x"]}');
    expect(toJsonText('hello')).toBe('"hello"');
    expect(toJsonText(null)).toBe('null');
    expect(toJsonText(undefined)).toBe('null');

    expect(fromJsonText('{"a":1}', {})).toEqual({ a: 1 });
    expect(fromJsonText('[1,2]', [] as number[])).toEqual([1, 2]);
    expect(fromJsonText('', { fallback: true })).toEqual({ fallback: true });
    expect(fromJsonText('not-json', { fallback: true })).toEqual({ fallback: true });
    expect(fromJsonText('null', 'fallback')).toBe('fallback');
    expect(fromJsonText(null, 'fallback')).toBe('fallback');
    expect(fromJsonText(undefined, 'fallback')).toBe('fallback');
    expect(fromJsonText({ already: 'parsed' }, {})).toEqual({ already: 'parsed' });

    expect(toStringArrayJson(['a', 'b'])).toBe('["a","b"]');
    expect(toStringArrayJson([])).toBe('[]');
    expect(toStringArrayJson(null)).toBe('[]');
    expect(toStringArrayJson(undefined)).toBe('[]');
    expect(toStringArrayJson(['a', 1, null, 'b'])).toBe('["a","b"]');

    expect(fromStringArrayJson('["a","b"]')).toEqual(['a', 'b']);
    expect(fromStringArrayJson('["a",1,null]')).toEqual(['a']);
    expect(fromStringArrayJson('[]')).toEqual([]);
    expect(fromStringArrayJson('')).toEqual([]);
    expect(fromStringArrayJson('{"a":1}')).toEqual([]);
    expect(fromStringArrayJson('bad-json')).toEqual([]);
    expect(fromStringArrayJson(null)).toEqual([]);
    expect(fromStringArrayJson(undefined)).toEqual([]);
    expect(fromStringArrayJson(['x', 2, 'y'])).toEqual(['x', 'y']);
  });

  it('escapes LIKE patterns and works with SQLite LIKE ... ESCAPE', async () => {
    expect(escapeLikePattern('100%_off')).toBe('100\\%\\_off');
    expect(escapeLikePattern('a\\b')).toBe('a\\\\b');
    expect(escapeLikePattern('plain')).toBe('plain');
    expect(escapeLikePattern('')).toBe('');

    const { db } = createDb();
    await d1Run(db, 'CREATE TABLE docs (body TEXT NOT NULL)');
    await d1Run(db, 'INSERT INTO docs (body) VALUES (?), (?), (?)', ['50% off', '50 percent off', '50X off']);

    const pattern = `%${escapeLikePattern('50% off')}%`;
    const rows = await d1All<{ body: string }>(
      db,
      `SELECT body FROM docs WHERE body LIKE ? ESCAPE '\\'`,
      [pattern]
    );
    expect(rows).toEqual([{ body: '50% off' }]);
  });

  it('formats ISO-8601 timestamps consistently', () => {
    const fixed = new Date('2026-12-31T08:09:10.123Z');
    expect(nowIso(fixed)).toBe('2026-12-31T08:09:10.123Z');
    const generated = nowIso();
    expect(generated).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(Number.isNaN(Date.parse(generated))).toBe(false);

    expect(toIsoOrNull(fixed)).toBe('2026-12-31T08:09:10.123Z');
    expect(toIsoOrNull(fixed.getTime())).toBe('2026-12-31T08:09:10.123Z');
    expect(toIsoOrNull('2026-12-31T08:09:10.123Z')).toBe('2026-12-31T08:09:10.123Z');
    expect(toIsoOrNull('  2026-12-31T08:09:10.123Z  ')).toBe('2026-12-31T08:09:10.123Z');
    expect(toIsoOrNull('not-a-date')).toBe('not-a-date');
    expect(toIsoOrNull('')).toBeNull();
    expect(toIsoOrNull('   ')).toBeNull();
    expect(toIsoOrNull(null)).toBeNull();
    expect(toIsoOrNull(undefined)).toBeNull();
    expect(toIsoOrNull(new Date('invalid'))).toBeNull();
    expect(toIsoOrNull(Number.NaN)).toBeNull();
    expect(toIsoOrNull({})).toBeNull();
  });
});
