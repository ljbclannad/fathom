import { afterEach, describe, expect, it } from 'vitest';
import { signJwt } from '../src/auth';
import { app } from '../src/index';
import type { PackSummary, StatsSummary, WorkerEnv } from '../src/types';
import { closeAllTestD1, createTestD1, insertRow } from './helpers/d1Harness';

const TEST_JWT_SECRET = 'test-jwt-secret-with-at-least-32-chars!';

function createTestEnv(db: D1Database): WorkerEnv {
  return {
    ASSETS: { fetch: async () => new Response('ok') } as unknown as Fetcher,
    FATHOM_ADMIN_PASSWORD: 'test-admin-password',
    FATHOM_AUTH_JWT_SECRET: TEST_JWT_SECRET,
    DB: db,
  };
}

afterEach(() => {
  closeAllTestD1();
});

async function seedMixedDataset(db: D1Database): Promise<void> {
  const nowMs = Date.now();
  const hoursAgo = (hours: number) => new Date(nowMs - hours * 60 * 60 * 1000).toISOString();
  const daysAgo = (days: number) => new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString();

  await insertRow(db, 'users', {
    id: 1,
    username: 'admin',
    display_name: 'Admin',
    role: 'ADMIN',
  });
  await insertRow(db, 'users', {
    id: 10,
    username: 'reader',
    display_name: 'Reader',
    role: 'USER',
  });

  await insertRow(db, 'sources', {
    id: 1,
    pack_code: 'ai_agent',
    source_type: 'rss',
    name: 'Agent Feed',
    endpoint: 'https://agent.example.com/rss',
    config_json: {},
    fetch_interval_min: 60,
    enabled: 1,
  });
  await insertRow(db, 'sources', {
    id: 2,
    pack_code: 'ai_engineering',
    source_type: 'rss',
    name: 'Engineering Feed',
    endpoint: 'https://eng.example.com/rss',
    config_json: {},
    fetch_interval_min: 60,
    enabled: 1,
  });
  await insertRow(db, 'sources', {
    id: 3,
    pack_code: 'oss_design',
    source_type: 'rss',
    name: 'OSS Design Feed',
    endpoint: 'https://oss.example.com/rss',
    config_json: {},
    fetch_interval_min: 60,
    enabled: 0,
  });

  // 1. must_read recent (2h ago), unread
  await insertRow(db, 'items', {
    id: 1,
    source_id: 1,
    canonical_url: 'https://example.com/item-1',
    title: 'Must Read Recent',
    metadata_json: {},
    status: 'analyzed',
    published_at: hoursAgo(2),
    fetched_at: hoursAgo(2),
  });
  await insertRow(db, 'item_analyses', {
    item_id: 1,
    one_liner: 'Must read recent item',
    verdict: 'must_read',
    score: 92,
    highlights_json: [],
    tags_json: ['agent'],
    security_report_json: {},
    model_name: 'test',
    analyzed_at: hoursAgo(2),
  });

  // 2. must_read old (3 days ago), read by user 10
  await insertRow(db, 'items', {
    id: 2,
    source_id: 1,
    canonical_url: 'https://example.com/item-2',
    title: 'Must Read Old',
    metadata_json: {},
    status: 'analyzed',
    published_at: daysAgo(3),
    fetched_at: daysAgo(3),
  });
  await insertRow(db, 'item_analyses', {
    item_id: 2,
    one_liner: 'Must read old item',
    verdict: 'must_read',
    score: 86,
    highlights_json: [],
    tags_json: ['agent'],
    security_report_json: {},
    model_name: 'test',
    analyzed_at: daysAgo(3),
  });

  // 3. skim recent (3h ago), read & bookmarked by user 10
  await insertRow(db, 'items', {
    id: 3,
    source_id: 2,
    canonical_url: 'https://example.com/item-3',
    title: 'Skim Recent',
    metadata_json: {},
    status: 'analyzed',
    published_at: hoursAgo(3),
    fetched_at: hoursAgo(3),
  });
  await insertRow(db, 'item_analyses', {
    item_id: 3,
    one_liner: 'Skim recent item',
    verdict: 'skim',
    score: 65,
    highlights_json: [],
    tags_json: ['evals'],
    security_report_json: {},
    model_name: 'test',
    analyzed_at: hoursAgo(3),
  });

  // 4. pending (no item_analyses row) recent (1h ago), unread
  await insertRow(db, 'items', {
    id: 4,
    source_id: 2,
    canonical_url: 'https://example.com/item-4',
    title: 'Pending Recent',
    metadata_json: {},
    status: 'pending',
    published_at: hoursAgo(1),
    fetched_at: hoursAgo(1),
  });

  // 5. skip (lowercase) recent (1h ago), unread, unbookmarked -> excluded everywhere
  await insertRow(db, 'items', {
    id: 5,
    source_id: 1,
    canonical_url: 'https://example.com/item-5',
    title: 'Skip Noise Recent',
    metadata_json: {},
    status: 'analyzed',
    published_at: hoursAgo(1),
    fetched_at: hoursAgo(1),
  });
  await insertRow(db, 'item_analyses', {
    item_id: 5,
    one_liner: 'Low value noise',
    verdict: 'skip',
    score: 20,
    highlights_json: [],
    tags_json: ['noise'],
    security_report_json: {},
    model_name: 'test',
    analyzed_at: hoursAgo(1),
  });

  // 6. SKIP (uppercase) old (2 days ago), unread, bookmarked by user 10
  // Excluded from all valid counts/pack counts, INCLUDED only in user 10 bookmarkedItems
  await insertRow(db, 'items', {
    id: 6,
    source_id: 2,
    canonical_url: 'https://example.com/item-6',
    title: 'SKIP Uppercase Bookmarked',
    metadata_json: {},
    status: 'analyzed',
    published_at: daysAgo(2),
    fetched_at: daysAgo(2),
  });
  await insertRow(db, 'item_analyses', {
    item_id: 6,
    one_liner: 'Skip item bookmarked by user',
    verdict: 'SKIP',
    score: 18,
    highlights_json: [],
    tags_json: ['misc'],
    security_report_json: {},
    model_name: 'test',
    analyzed_at: daysAgo(2),
  });

  // 7. manual-ingest skip (source_id=null) recent (1h ago) -> excluded everywhere
  await insertRow(db, 'items', {
    id: 7,
    source_id: null,
    canonical_url: 'https://example.com/item-7',
    title: 'Manual Skip Noise',
    metadata_json: { pack_code: 'ai_engineering' },
    status: 'analyzed',
    published_at: hoursAgo(1),
    fetched_at: hoursAgo(1),
  });
  await insertRow(db, 'item_analyses', {
    item_id: 7,
    one_liner: 'Manual noise',
    verdict: 'skip',
    score: 12,
    highlights_json: [],
    tags_json: ['noise'],
    security_report_json: {},
    model_name: 'test',
    analyzed_at: hoursAgo(1),
  });

  // 8. manual-ingest pending (source_id=null) old (4 days ago) -> included in oss_design
  await insertRow(db, 'items', {
    id: 8,
    source_id: null,
    canonical_url: 'https://example.com/item-8',
    title: 'Manual Pending OSS',
    metadata_json: { pack_code: 'oss_design' },
    status: 'pending',
    published_at: daysAgo(4),
    fetched_at: daysAgo(4),
  });

  // User 10 notes
  await insertRow(db, 'user_notes', {
    user_id: 10,
    item_id: 2,
    is_read: 1,
    is_bookmarked: 0,
    note_markdown: '',
    updated_at: hoursAgo(1),
  });
  await insertRow(db, 'user_notes', {
    user_id: 10,
    item_id: 3,
    is_read: 1,
    is_bookmarked: 1,
    note_markdown: 'Worth referencing',
    updated_at: hoursAgo(1),
  });
  await insertRow(db, 'user_notes', {
    user_id: 10,
    item_id: 6,
    is_read: 0,
    is_bookmarked: 1,
    note_markdown: 'Explicitly saved skip item',
    updated_at: hoursAgo(1),
  });
}

describe('GET /api/stats/summary & /api/packs exclude verdict=skip', () => {
  it('excludes skip/SKIP while keeping must_read, skim, pending, and bookmarkedItems accuracy', async () => {
    const { db } = createTestD1({ seedSources: false });
    await seedMixedDataset(db);
    const env = createTestEnv(db);

    await env.DB!.prepare("UPDATE users SET github_id = '10' WHERE id = 10").run();
    const userJwt = await signJwt(
      { subject: 'github:10', id: 10, username: 'reader', displayName: 'Reader', avatarUrl: null, role: 'USER' },
      TEST_JWT_SECRET
    );
    await env.DB!.prepare("UPDATE users SET github_id = '1' WHERE id = 1").run();
    const adminJwt = await signJwt(
      { subject: 'github:1', id: 1, username: 'admin', displayName: 'Admin', avatarUrl: null, role: 'ADMIN' },
      TEST_JWT_SECRET
    );

    // 1. Anonymous GET /api/stats/summary
    const anonRes = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/stats/summary'),
      env
    );
    expect(anonRes.status).toBe(200);
    const anonStats = (await anonRes.json()) as StatsSummary;

    // Non-skip items: 1 (ai_agent, recent, must_read), 2 (ai_agent, old, must_read),
    // 3 (ai_engineering, recent, skim), 4 (ai_engineering, recent, pending),
    // 8 (oss_design, old, pending manual)
    expect(anonStats).toEqual({
      totalItems: 5,
      unreadItems: 5,
      bookmarkedItems: 0,
      todayItems: 3,
      mustReadUnread: 2,
      byPack: [
        { packCode: 'ai_agent', total: 2, unread: 2 },
        { packCode: 'ai_engineering', total: 2, unread: 2 },
        { packCode: 'oss_design', total: 1, unread: 1 },
      ],
      bySource: [
        { sourceId: 1, sourceName: 'Agent Feed', packCode: 'ai_agent', total: 2, unread: 2 },
        {
          sourceId: 2,
          sourceName: 'Engineering Feed',
          packCode: 'ai_engineering',
          total: 2,
          unread: 2,
        },
        { sourceId: 3, sourceName: 'OSS Design Feed', packCode: 'oss_design', total: 0, unread: 0 },
      ],
    });

    // 2. Authenticated GET /api/stats/summary (user 10)
    const userRes = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/stats/summary', {
        headers: { Authorization: `Bearer ${userJwt.token}` },
      }),
      env
    );
    expect(userRes.status).toBe(200);
    const userStats = (await userRes.json()) as StatsSummary;

    // bookmarkedItems = 2 (item 3 skim + item 6 SKIP); all other counters strictly exclude skip/SKIP
    // Read non-skip items for user 10: item 2 (must_read, ai_agent), item 3 (skim, ai_engineering)
    expect(userStats).toEqual({
      totalItems: 5,
      unreadItems: 3,
      bookmarkedItems: 2,
      todayItems: 3,
      mustReadUnread: 1,
      byPack: [
        { packCode: 'ai_agent', total: 2, unread: 1 },
        { packCode: 'ai_engineering', total: 2, unread: 1 },
        { packCode: 'oss_design', total: 1, unread: 1 },
      ],
      bySource: [
        { sourceId: 1, sourceName: 'Agent Feed', packCode: 'ai_agent', total: 2, unread: 1 },
        {
          sourceId: 2,
          sourceName: 'Engineering Feed',
          packCode: 'ai_engineering',
          total: 2,
          unread: 1,
        },
        { sourceId: 3, sourceName: 'OSS Design Feed', packCode: 'oss_design', total: 0, unread: 0 },
      ],
    });

    // 3. GET /api/packs itemCount matches byPack[].total and excludes skip/SKIP
    const packsRes = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/packs'),
      env
    );
    expect(packsRes.status).toBe(200);
    const packs = (await packsRes.json()) as PackSummary[];
    expect(packs.map((p) => ({ code: p.code, itemCount: p.itemCount, enabled: p.enabled }))).toEqual([
      { code: 'ai_agent', itemCount: 2, enabled: true },
      { code: 'ai_engineering', itemCount: 2, enabled: true },
      { code: 'oss_design', itemCount: 1, enabled: false },
    ]);

    // 4. PATCH /api/packs/oss_design returns PackSummary[] with skip-excluded itemCount too
    const patchRes = await app.fetch(
      new Request('https://fathom.example.workers.dev/api/packs/oss_design', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminJwt.token}`,
        },
        body: JSON.stringify({ enabled: true }),
      }),
      env
    );
    expect(patchRes.status).toBe(200);
    const patchedPacks = (await patchRes.json()) as PackSummary[];
    expect(
      patchedPacks.map((p) => ({ code: p.code, itemCount: p.itemCount, enabled: p.enabled }))
    ).toEqual([
      { code: 'ai_agent', itemCount: 2, enabled: true },
      { code: 'ai_engineering', itemCount: 2, enabled: true },
      { code: 'oss_design', itemCount: 1, enabled: true },
    ]);
  });
});
