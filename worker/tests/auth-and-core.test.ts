import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  attachUser,
  parseAdminGitHubLogins,
  requireAdmin,
  requireAuth,
  resolveGitHubRole,
  signJwt,
  signOAuthState,
  verifyAdminPassword,
  verifyJwt,
  verifyOAuthState,
} from '../src/auth';
import { fromJsonText, toIso, toIsoOrNull } from '../src/dbD1';
import { app } from '../src/index';
import { buildLibraryMarkdownExport } from '../src/routes/library';
import {
  buildWebhookPayload,
  normalizeWebhookProvider,
  sendWebhookPayload,
  validateWebhookUrl,
} from '../src/routes/webhooks';
import type { AppEnv, AuthUser, ItemCard, LoginResponse, WorkerEnv } from '../src/types';
import { closeAllTestD1, createTestD1 } from './helpers/d1Harness';

const TEST_SECRET = 'test-jwt-secret-with-at-least-32-bytes-entropy!';

afterEach(() => {
  vi.restoreAllMocks();
  closeAllTestD1();
});

function makeTestEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ASSETS: { fetch: async () => new Response('ok') } as unknown as Fetcher,
    FATHOM_AUTH_JWT_SECRET: TEST_SECRET,
    FATHOM_ADMIN_PASSWORD: 'super-secret-password',
    ...overrides,
  };
}

describe('Web Crypto HS256 JWT', () => {
  const adminUser: AuthUser = {
    id: 1,
    username: 'admin',
    displayName: 'Fathom 管理员',
    avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
    role: 'ADMIN',
  };

  it('signs and verifies a valid JWT preserving Unicode claims', async () => {
    const now = 1_750_000_000;
    const issued = await signJwt({ ...adminUser, subject: 'github:42' }, TEST_SECRET, 3600, now);

    expect(issued.token.split('.')).toHaveLength(3);
    expect(issued.expiresInSeconds).toBe(3600);
    expect(issued.expiresAt).toBe(new Date((now + 3600) * 1000).toISOString());

    const claims = await verifyJwt(issued.token, TEST_SECRET, now + 10);
    expect(claims).not.toBeNull();
    expect(claims?.userId).toBe(1);
    expect(claims?.username).toBe('admin');
    expect(claims?.displayName).toBe('Fathom 管理员');
    expect(claims?.avatarUrl).toBe('https://avatars.githubusercontent.com/u/1?v=4');
    expect(claims?.role).toBe('ADMIN');
    expect(claims?.exp).toBe(now + 3600);
    expect(claims?.expiresAt).toBe(issued.expiresAt);
  });

  it('rejects expired JWTs', async () => {
    const now = 1_750_000_000;
    const issued = await signJwt({ ...adminUser, subject: 'github:42' }, TEST_SECRET, 120, now);

    expect(await verifyJwt(issued.token, TEST_SECRET, now + 119)).not.toBeNull();
    expect(await verifyJwt(issued.token, TEST_SECRET, now + 120)).toBeNull();
    expect(await verifyJwt(issued.token, TEST_SECRET, now + 500)).toBeNull();
  });

  it('rejects tampered payload, tampered signature, wrong secret, and malformed tokens', async () => {
    const now = 1_750_000_000;
    const normalUser: AuthUser = {
      id: 42,
      username: 'octocat',
      displayName: 'The Octocat',
      avatarUrl: null,
      role: 'USER',
    };
    const issued = await signJwt({ ...normalUser, subject: 'github:42' }, TEST_SECRET, 3600, now);
    const [header, payload, signature] = issued.token.split('.');

    // Tamper payload (attempt role escalation USER -> ADMIN)
    const decodedPayload = JSON.parse(
      atob(payload.replace(/-/g, '+').replace(/_/g, '/'))
    ) as Record<string, unknown>;
    decodedPayload.role = 'ADMIN';
    const tamperedPayload = btoa(JSON.stringify(decodedPayload))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
    expect(await verifyJwt(`${header}.${tamperedPayload}.${signature}`, TEST_SECRET, now + 1)).toBeNull();

    // Tamper signature
    const flippedSig = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);
    expect(await verifyJwt(`${header}.${payload}.${flippedSig}`, TEST_SECRET, now + 1)).toBeNull();

    // Wrong secret
    expect(await verifyJwt(issued.token, 'wrong-secret-value-1234567890123456', now + 1)).toBeNull();

    // Malformed tokens
    expect(await verifyJwt('', TEST_SECRET, now)).toBeNull();
    expect(await verifyJwt('not.a.valid.jwt.here', TEST_SECRET, now)).toBeNull();
    expect(await verifyJwt('only-one-segment', TEST_SECRET, now)).toBeNull();
  });
});

describe('OAuth state signing & verification', () => {
  it('signs and verifies a valid state token with unique nonces', async () => {
    const now = 1_750_000_000;
    const s1 = await signOAuthState(TEST_SECRET, 600, now);
    const s2 = await signOAuthState(TEST_SECRET, 600, now);

    expect(s1).not.toBe(s2);
    expect(s1.split('.')).toHaveLength(3);
    expect(await verifyOAuthState(s1, TEST_SECRET, now + 300)).toBe(true);
    expect(await verifyOAuthState(s2, TEST_SECRET, now + 599)).toBe(true);
  });

  it('rejects expired, tampered, or wrong-secret state tokens', async () => {
    const now = 1_750_000_000;
    const state = await signOAuthState(TEST_SECRET, 600, now);
    const [nonce, exp, sig] = state.split('.');

    // Expired
    expect(await verifyOAuthState(state, TEST_SECRET, now + 600)).toBe(false);
    expect(await verifyOAuthState(state, TEST_SECRET, now + 900)).toBe(false);

    // Tampered expiry
    expect(await verifyOAuthState(`${nonce}.${Number(exp) + 1000}.${sig}`, TEST_SECRET, now + 1)).toBe(false);

    // Tampered nonce
    expect(await verifyOAuthState(`x${nonce}.${exp}.${sig}`, TEST_SECRET, now + 1)).toBe(false);

    // Wrong secret
    expect(await verifyOAuthState(state, 'another-secret-key-999999999999', now + 1)).toBe(false);

    // Malformed
    expect(await verifyOAuthState(null, TEST_SECRET, now)).toBe(false);
    expect(await verifyOAuthState('bad-state', TEST_SECRET, now)).toBe(false);
  });
});

describe('FATHOM_ADMIN_GITHUB_LOGINS role promotion & password verification', () => {
  it('promotes matching GitHub logins case-insensitively and ignores whitespace', () => {
    const raw = ' Alice , bob-dev, , CHARLIE ';
    const parsed = parseAdminGitHubLogins(raw);
    expect(Array.from(parsed)).toEqual(['alice', 'bob-dev', 'charlie']);

    expect(resolveGitHubRole('alice', raw)).toBe('ADMIN');
    expect(resolveGitHubRole('ALICE', raw)).toBe('ADMIN');
    expect(resolveGitHubRole('  Bob-Dev  ', raw)).toBe('ADMIN');
    expect(resolveGitHubRole('dave', raw)).toBe('USER');
    expect(resolveGitHubRole('alice', '')).toBe('USER');
    expect(resolveGitHubRole('alice', undefined)).toBe('USER');
  });

  it('verifies admin passwords safely', async () => {
    expect(await verifyAdminPassword('s3cr3t!', 's3cr3t!')).toBe(true);
    expect(await verifyAdminPassword('s3cr3t?', 's3cr3t!')).toBe(false);
    expect(await verifyAdminPassword('short', 'much-longer-secret')).toBe(false);
    expect(await verifyAdminPassword('', 's3cr3t!')).toBe(false);
    expect(await verifyAdminPassword('s3cr3t!', undefined)).toBe(false);
  });
});

describe('Hono auth middlewares (attachUser, requireAuth, requireAdmin)', () => {
  function buildTestApp() {
    const app = new Hono<AppEnv>();
    app.use('*', attachUser);
    app.get('/public', (c) => c.json({ user: c.get('user') }));
    app.get('/user-only', requireAuth, (c) => c.json({ user: c.get('user') }));
    app.get('/admin-only', requireAdmin, (c) => c.json({ user: c.get('user') }));
    return app;
  }

  it('enforces anonymous, USER, and ADMIN boundaries cleanly', async () => {
    const app = buildTestApp();
    const env = makeTestEnv({ DB: createTestD1().db });

    // Anonymous
    const pubRes = await app.request('/public', {}, env);
    expect(pubRes.status).toBe(200);
    expect(await pubRes.json()).toEqual({ user: null });

    const anonUserRes = await app.request('/user-only', {}, env);
    expect(anonUserRes.status).toBe(401);
    expect(((await anonUserRes.json()) as { error: string }).error).toBe('AUTH_REQUIRED');

    const anonAdminRes = await app.request('/admin-only', {}, env);
    expect(anonAdminRes.status).toBe(401);

    // Regular USER token
    await env.DB!.prepare("INSERT INTO users (id, github_id, username, role) VALUES (7, '7', 'reader', 'USER')").run();
    const userToken = await signJwt(
      { subject: 'github:7', id: 7, username: 'reader', displayName: 'Reader', avatarUrl: null, role: 'USER' },
      TEST_SECRET
    );
    const userOk = await app.request(
      '/user-only',
      { headers: { Authorization: `Bearer ${userToken.token}` } },
      env
    );
    expect(userOk.status).toBe(200);
    expect(((await userOk.json()) as { user: AuthUser }).user.role).toBe('USER');

    const userForbidden = await app.request(
      '/admin-only',
      { headers: { Authorization: `Bearer ${userToken.token}` } },
      env
    );
    expect(userForbidden.status).toBe(403);
    expect(((await userForbidden.json()) as { error: string }).error).toBe('FORBIDDEN');

    // ADMIN token
    await env.DB!.prepare("UPDATE users SET github_id = '1' WHERE id = 1").run();
    const adminToken = await signJwt(
      { subject: 'github:1', id: 1, username: 'admin', displayName: 'Admin', avatarUrl: null, role: 'ADMIN' },
      TEST_SECRET
    );
    const adminOk = await app.request(
      '/admin-only',
      { headers: { Authorization: `Bearer ${adminToken.token}` } },
      env
    );
    expect(adminOk.status).toBe(200);
    expect(((await adminOk.json()) as { user: AuthUser }).user.role).toBe('ADMIN');
  });
});

describe('Webhook payload formatting & delivery', () => {
  it('formats Feishu payload with msg_type=text and 4000-char cap', () => {
    const payload = buildWebhookPayload('feishu', 'Daily Radar', 'Top signal summary', {
      digestDate: '2026-04-16',
      itemCount: 12,
      mustReadCount: 3,
    });
    expect(payload.msg_type).toBe('text');
    const content = payload.content as { text: string };
    expect(content.text).toContain('Daily Radar');
    expect(content.text).toContain('Date: 2026-04-16 | Signals: 12 | Must-Read: 3');
    expect(content.text).toContain('Top signal summary');

    const longPayload = buildWebhookPayload('feishu', 'Long', 'x'.repeat(5000));
    expect((longPayload.content as { text: string }).text.length).toBeLessThanOrEqual(4000);
  });

  it('formats Slack payload with text field and 3800-char cap', () => {
    const payload = buildWebhookPayload('slack', 'Daily Radar', 'Slack body');
    expect(typeof payload.text).toBe('string');
    expect(payload.text).toContain('Daily Radar');
    expect(payload.text).toContain('Slack body');

    const longPayload = buildWebhookPayload('slack', 'Long', 'y'.repeat(5000));
    expect((longPayload.text as string).length).toBeLessThanOrEqual(3800);
  });

  it('formats Discord payload with content field and 1950-char cap', () => {
    const payload = buildWebhookPayload('discord', 'Daily Radar', 'Discord body');
    expect(typeof payload.content).toBe('string');
    expect(payload.content).toContain('Daily Radar');
    expect(payload.content).toContain('Discord body');

    const longPayload = buildWebhookPayload('discord', 'Long', 'z'.repeat(3000));
    expect((longPayload.content as string).length).toBeLessThanOrEqual(1950);
  });

  it('formats generic webhook payload with structured digest metadata', () => {
    const digestPayload = buildWebhookPayload('generic', 'Fathom Digest', '## Highlights', {
      digestDate: '2026-04-16',
      itemCount: 8,
      mustReadCount: 2,
      topItems: [
        {
          itemId: 99,
          title: 'Agent Harness',
          verdict: 'must_read',
          score: 92,
          oneLiner: 'Clean harness architecture',
          canonicalUrl: 'https://example.com/harness',
        },
      ],
    });
    expect(digestPayload.event).toBe('fathom.digest');
    expect(digestPayload.title).toBe('Fathom Digest');
    expect(digestPayload.digestDate).toBe('2026-04-16');
    expect(digestPayload.itemCount).toBe(8);
    expect(digestPayload.mustReadCount).toBe(2);
    expect(digestPayload.summaryMarkdown).toBe('## Highlights');
    expect(Array.isArray(digestPayload.topItems)).toBe(true);
    expect(typeof digestPayload.sentAt).toBe('string');

    const testPayload = buildWebhookPayload('generic', 'Test Hook', 'Testing', { isTest: true });
    expect(testPayload.event).toBe('fathom.webhook.test');
  });

  it('validates providers and URLs and handles sendWebhookPayload responses', async () => {
    expect(normalizeWebhookProvider(' Feishu ')).toBe('feishu');
    expect(() => normalizeWebhookProvider('telegram')).toThrow(/Unsupported webhook provider/);
    expect(() => validateWebhookUrl('ftp://hooks.example.com/test')).toThrow(/http or https/);

    const okFetch = vi.fn(async () => new Response('{"code":0}', { status: 200 }));
    const okResult = await sendWebhookPayload(
      'feishu',
      'https://open.feishu.cn/open-apis/bot/v2/hook/abc',
      'Digest',
      'Summary',
      { fetchImpl: okFetch as unknown as typeof fetch }
    );
    expect(okResult.ok).toBe(true);
    expect(okResult.statusCode).toBe(200);
    expect(okFetch).toHaveBeenCalledTimes(1);

    const errFetch = vi.fn(async () => new Response('Bad Gateway', { status: 502 }));
    const errResult = await sendWebhookPayload(
      'slack',
      'https://hooks.slack.com/services/T/B/X',
      'Digest',
      'Summary',
      { fetchImpl: errFetch as unknown as typeof fetch }
    );
    expect(errResult.ok).toBe(false);
    expect(errResult.statusCode).toBe(502);
    expect(errResult.message).toContain('502');
  });

  it('persists webhook CRUD and test results through D1', async () => {
    const { db } = createTestD1();
    const env = makeTestEnv({ DB: db });
    await env.DB!.prepare("UPDATE users SET github_id = '1' WHERE id = 1").run();
    const adminToken = await signJwt(
      { subject: 'github:1', id: 1, username: 'admin', displayName: 'Admin', avatarUrl: null, role: 'ADMIN' },
      TEST_SECRET
    );
    const authHeaders = {
      Authorization: `Bearer ${adminToken.token}`,
      'Content-Type': 'application/json',
    };

    const createRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/webhooks', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: 'Ops Hook',
          provider: 'slack',
          webhookUrl: 'https://hooks.slack.com/services/T/B/X',
          enabled: true,
        }),
      }),
      env
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      id: number;
      name: string;
      provider: string;
      enabled: boolean;
    };
    expect(created).toMatchObject({ name: 'Ops Hook', provider: 'slack', enabled: true });

    const updateRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/webhooks', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          id: created.id,
          name: 'Ops Hook Updated',
          provider: 'slack',
          webhookUrl: 'https://hooks.slack.com/services/T/B/X',
          enabled: false,
        }),
      }),
      env
    );
    expect(updateRes.status).toBe(200);
    expect(await updateRes.json()).toMatchObject({
      id: created.id,
      name: 'Ops Hook Updated',
      enabled: false,
    });

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('ok', { status: 200 }))
      .mockResolvedValueOnce(new Response('bad gateway', { status: 502 }));
    try {
      const testOk = await app.fetch(
        new Request(`https://radar.manbangbang.com/api/webhooks/${created.id}/test`, {
          method: 'POST',
          headers: authHeaders,
        }),
        env
      );
      expect(testOk.status).toBe(200);
      expect(((await testOk.json()) as { ok: boolean }).ok).toBe(true);
      const afterOk = await db
        .prepare('SELECT last_status, last_error, last_pushed_at FROM webhooks WHERE id = ?')
        .bind(created.id)
        .first<{ last_status: string; last_error: string | null; last_pushed_at: string | null }>();
      expect(afterOk?.last_status).toBe('ok');
      expect(afterOk?.last_error).toBeNull();
      expect(afterOk?.last_pushed_at).toBeTruthy();

      const testFail = await app.fetch(
        new Request(`https://radar.manbangbang.com/api/webhooks/${created.id}/test`, {
          method: 'POST',
          headers: authHeaders,
        }),
        env
      );
      expect(testFail.status).toBe(200);
      expect(((await testFail.json()) as { ok: boolean }).ok).toBe(false);
      const afterFail = await db
        .prepare('SELECT last_status, last_error FROM webhooks WHERE id = ?')
        .bind(created.id)
        .first<{ last_status: string; last_error: string | null }>();
      expect(afterFail?.last_status).toBe('error');
      expect(afterFail?.last_error).toContain('502');
    } finally {
      fetchSpy.mockRestore();
    }

    const deleteRes = await app.fetch(
      new Request(`https://radar.manbangbang.com/api/webhooks/${created.id}`, {
        method: 'DELETE',
        headers: authHeaders,
      }),
      env
    );
    expect(deleteRes.status).toBe(204);
    const remaining = await db.prepare('SELECT COUNT(*) AS cnt FROM webhooks').first<{ cnt: number }>();
    expect(Number(remaining?.cnt ?? 0)).toBe(0);
  });
});

describe('DB helpers & library markdown export', () => {
  it('parses JSON text values and formats ISO timestamps safely', () => {
    expect(fromJsonText('{"a":1}', {})).toEqual({ a: 1 });
    expect(fromJsonText({ a: 2 }, {})).toEqual({ a: 2 });
    expect(fromJsonText('invalid-json', ['fallback'])).toEqual(['fallback']);
    expect(fromJsonText(null, ['fallback'])).toEqual(['fallback']);

    const iso = '2026-04-16T08:00:00.000Z';
    expect(toIso(new Date(iso))).toBe(iso);
    expect(toIso(iso)).toBe(iso);
    expect(toIsoOrNull(null)).toBeNull();
    expect(toIsoOrNull('')).toBeNull();
    expect(typeof toIso(null)).toBe('string');
  });

  it('persists admin login, /me lookup, and GitHub OAuth upsert against D1', async () => {
    const { db } = createTestD1();
    const env = makeTestEnv({
      DB: db,
      FATHOM_FRONTEND_BASE_URL: 'https://radar.manbangbang.com',
      FATHOM_GITHUB_OAUTH_CLIENT_ID: 'client-id',
      FATHOM_GITHUB_OAUTH_CLIENT_SECRET: 'client-secret',
    });

    const loginRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'super-secret-password' }),
      }),
      env
    );
    expect(loginRes.status).toBe(200);
    const login = (await loginRes.json()) as LoginResponse;
    expect(login.authenticated).toBe(true);
    expect(login.user).toMatchObject({ id: 1, username: 'admin', role: 'ADMIN' });

    const meRow = await db
      .prepare('UPDATE users SET display_name = ? WHERE username = ?')
      .bind('Admin D1', 'admin')
      .run();
    expect(Number(meRow.meta.changes)).toBe(1);
    const meRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/auth/me', {
        headers: { Authorization: `Bearer ${login.token}` },
      }),
      env
    );
    expect(meRes.status).toBe(200);
    const meBody = (await meRes.json()) as { authenticated: boolean; user: AuthUser; role: string };
    expect(meBody.authenticated).toBe(true);
    expect(meBody.user.displayName).toBe('Admin D1');
    expect(meBody.role).toBe('ADMIN');

    // GitHub OAuth login -> callback upsert new user and update existing user
    const oauthLoginRes = await app.fetch(
      new Request('https://radar.manbangbang.com/api/auth/github/login'),
      env
    );
    expect(oauthLoginRes.status).toBe(302);
    const authorizeLocation = oauthLoginRes.headers.get('Location')!;
    const state = new URL(authorizeLocation).searchParams.get('state')!;
    expect(state).toBeTruthy();

    let profileId = 12345;
    let profileLogin = 'octocat';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/login/oauth/access_token')) {
        return new Response(JSON.stringify({ access_token: 'oauth-token' }), { status: 200 });
      }
      if (url.includes('api.github.com/user')) {
        return new Response(
          JSON.stringify({
            id: profileId,
            login: profileLogin,
            name: 'The Octocat',
            avatar_url: 'https://avatars.example/octocat.png',
          }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    });

    try {
      const callbackRes = await app.fetch(
        new Request(
          `https://radar.manbangbang.com/api/auth/github/callback?code=abc&state=${encodeURIComponent(state)}`
        ),
        env
      );
      expect(callbackRes.status).toBe(302);
      expect(callbackRes.headers.get('Location')).toContain('#auth_token=');
      const created = await db
        .prepare('SELECT github_id, username, display_name, role FROM users WHERE github_id = ?')
        .bind('12345')
        .first<{ github_id: string; username: string; display_name: string; role: string }>();
      expect(created).toEqual({
        github_id: '12345',
        username: 'octocat',
        display_name: 'The Octocat',
        role: 'USER',
      });

      // Same GitHub user logs in with updated login -> updates existing row, no duplicate
      profileId = 12345;
      profileLogin = 'octocat-renamed';
      const oauthLoginRes2 = await app.fetch(
        new Request('https://radar.manbangbang.com/api/auth/github/login'),
        env
      );
      const state2 = new URL(oauthLoginRes2.headers.get('Location')!).searchParams.get('state')!;
      const callbackRes2 = await app.fetch(
        new Request(
          `https://radar.manbangbang.com/api/auth/github/callback?code=def&state=${encodeURIComponent(state2)}`
        ),
        env
      );
      expect(callbackRes2.status).toBe(302);
      const rows = await db
        .prepare('SELECT username, display_name FROM users WHERE github_id = ?')
        .bind('12345')
        .all<{ username: string; display_name: string }>();
      expect(rows.results).toEqual([{ username: 'octocat-renamed', display_name: 'The Octocat' }]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('builds structured Markdown export for bookmarked items', () => {
    const sample: ItemCard[] = [
      {
        id: 10,
        sourceId: 1,
        sourceName: 'Anthropic Engineering',
        packCode: 'ai_agent',
        canonicalUrl: 'https://example.com/agent-harness',
        contentType: 'article',
        provenance: 'official',
        title: 'Building Reliable Agent Harnesses',
        titleZh: '构建可靠的 Agent 执行框架实践',
        titleEn: 'Building Reliable Agent Harnesses',
        summaryZh: '工具隔离与可复现评测的实用模式。',
        summaryEn: 'Practical patterns for tool isolation.',
        highlightsZh: ['沙箱工具执行', '确定性回放'],
        highlightsEn: ['Sandboxed tool execution', 'Deterministic replay'],
        author: 'Jane Doe',
        rawSummary: 'Summary text',
        metadata: {},
        status: 'analyzed',
        publishedAt: '2026-04-15T10:00:00.000Z',
        fetchedAt: '2026-04-15T10:05:00.000Z',
        analysis: {
          oneLiner: 'Practical patterns for tool isolation.',
          titleZh: '构建可靠的 Agent 执行框架实践',
          titleEn: 'Building Reliable Agent Harnesses',
          summaryZh: '工具隔离与可复现评测的实用模式。',
          summaryEn: 'Practical patterns for tool isolation.',
          highlightsZh: ['沙箱工具执行', '确定性回放'],
          highlightsEn: ['Sandboxed tool execution', 'Deterministic replay'],
          verdict: 'must_read',
          score: 91,
          highlights: ['Sandboxed tool execution', 'Deterministic replay'],
          fitScenarios: 'Agent platform teams',
          tags: ['agent', 'harness'],
          securityReport: { risk_level: 'low', has_skill_md: false, findings: [] },
          modelName: 'deepseek-chat',
          analyzedAt: '2026-04-15T10:06:00.000Z',
        },
        note: {
          isBookmarked: true,
          isRead: true,
          noteMarkdown: 'Revisit section on eval loops.',
          updatedAt: '2026-04-15T12:00:00.000Z',
        },
        eventKey: 'url:example.com/agent-harness',
        resonanceCount: 1,
        resonanceBoost: 0,
        relatedSignals: [],
      },
    ];

    const md = buildLibraryMarkdownExport(sample, '2026-04-16T00:00:00.000Z');
    expect(md).toContain('# Fathom Library Export');
    expect(md).toContain('Bookmarked signals: 1');
    expect(md).toContain('## Building Reliable Agent Harnesses');
    expect(md).toContain('`must_read` (Score: 91/100) | **Security Risk**: `low`');
    expect(md).toContain('- Sandboxed tool execution');
    expect(md).toContain('### Personal Notes');
    expect(md).toContain('Revisit section on eval loops.');
  });
});
