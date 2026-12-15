import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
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
import { asJson, toIso, toIsoOrNull } from '../src/db';
import { buildLibraryMarkdownExport } from '../src/routes/library';
import {
  buildWebhookPayload,
  normalizeWebhookProvider,
  sendWebhookPayload,
  validateWebhookUrl,
} from '../src/routes/webhooks';
import type { AppEnv, AuthUser, ItemCard, WorkerEnv } from '../src/types';

const TEST_SECRET = 'test-jwt-secret-with-at-least-32-bytes-entropy!';

function makeTestEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ASSETS: { fetch: async () => new Response('ok') } as unknown as Fetcher,
    DATABASE_URL: 'postgresql://user:pass@localhost/fathom',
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
    const issued = await signJwt(adminUser, TEST_SECRET, 3600, now);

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
    const issued = await signJwt(adminUser, TEST_SECRET, 120, now);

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
    const issued = await signJwt(normalUser, TEST_SECRET, 3600, now);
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
    const env = makeTestEnv();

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
    const userToken = await signJwt(
      { id: 7, username: 'reader', displayName: 'Reader', avatarUrl: null, role: 'USER' },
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
    const adminToken = await signJwt(
      { id: 1, username: 'admin', displayName: 'Admin', avatarUrl: null, role: 'ADMIN' },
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
});

describe('DB helpers & library markdown export', () => {
  it('parses JSONB values and formats ISO timestamps safely', () => {
    expect(asJson('{"a":1}', {})).toEqual({ a: 1 });
    expect(asJson({ a: 2 }, {})).toEqual({ a: 2 });
    expect(asJson('invalid-json', ['fallback'])).toEqual(['fallback']);
    expect(asJson(null, ['fallback'])).toEqual(['fallback']);

    const iso = '2026-04-16T08:00:00.000Z';
    expect(toIso(new Date(iso))).toBe(iso);
    expect(toIso(iso)).toBe(iso);
    expect(toIsoOrNull(null)).toBeNull();
    expect(toIsoOrNull('')).toBeNull();
    expect(typeof toIso(null)).toBe('string');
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
