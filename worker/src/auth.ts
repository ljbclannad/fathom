import { Hono, type MiddlewareHandler } from 'hono';
import { d1First, getD1, nowIso } from './dbD1';
import type {
  AppEnv,
  AuthStatus,
  AuthTokenClaims,
  AuthUser,
  LoginResponse,
  WorkerEnv,
} from './types';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const OAUTH_STATE_DOMAIN_PREFIX = 'fathom-github-oauth-state:';
const DEFAULT_OAUTH_STATE_TTL_SECONDS = 600; // 10 minutes
const DEFAULT_TOKEN_TTL_HOURS = 168; // 7 days

const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_USER_API_URL = 'https://api.github.com/user';

export const LOGIN_MAX_FAILED_ATTEMPTS = 8;
export const LOGIN_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
export const LOGIN_RETRY_AFTER_SECONDS = 600;
const LOGIN_RATE_LIMIT_PRUNE_THRESHOLD = 256;

const failedLoginAttemptsByIp = new Map<string, number[]>();

export function resolveClientIp(req: Request): string {
  const cfIp = req.headers.get('CF-Connecting-IP')?.trim();
  if (cfIp) {
    return cfIp;
  }
  const forwarded = req.headers.get('X-Forwarded-For')?.split(',')[0]?.trim();
  if (forwarded) {
    return forwarded;
  }
  return 'unknown';
}

function pruneSlidingWindow(timestamps: number[], nowMs: number): number[] {
  const cutoff = nowMs - LOGIN_WINDOW_MS;
  return timestamps.filter((ts) => ts > cutoff);
}

function pruneStaleLoginEntries(nowMs: number): void {
  if (failedLoginAttemptsByIp.size < LOGIN_RATE_LIMIT_PRUNE_THRESHOLD) {
    return;
  }
  for (const [ip, timestamps] of failedLoginAttemptsByIp.entries()) {
    const active = pruneSlidingWindow(timestamps, nowMs);
    if (active.length === 0) {
      failedLoginAttemptsByIp.delete(ip);
    } else {
      failedLoginAttemptsByIp.set(ip, active);
    }
  }
}

export function isLoginRateLimited(ip: string, nowMs = Date.now()): boolean {
  const existing = failedLoginAttemptsByIp.get(ip);
  if (!existing || existing.length === 0) {
    return false;
  }
  const active = pruneSlidingWindow(existing, nowMs);
  if (active.length === 0) {
    failedLoginAttemptsByIp.delete(ip);
    return false;
  }
  if (active.length !== existing.length) {
    failedLoginAttemptsByIp.set(ip, active);
  }
  return active.length >= LOGIN_MAX_FAILED_ATTEMPTS;
}

export function recordFailedLoginAttempt(ip: string, nowMs = Date.now()): number {
  pruneStaleLoginEntries(nowMs);
  const existing = failedLoginAttemptsByIp.get(ip) ?? [];
  const active = pruneSlidingWindow(existing, nowMs);
  active.push(nowMs);
  failedLoginAttemptsByIp.set(ip, active);
  return active.length;
}

export function clearFailedLoginAttempts(ip: string): void {
  failedLoginAttemptsByIp.delete(ip);
}

export function resetLoginRateLimiter(): void {
  failedLoginAttemptsByIp.clear();
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecodeBytes(input: string): Uint8Array | null {
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) {
    return null;
  }
  const padded = input + '='.repeat((4 - (input.length % 4)) % 4);
  const base64 = padded.replace(/-/g, '+').replace(/_/g, '/');
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string, usages: ('sign' | 'verify')[]): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    usages
  );
}

async function hmacSign(data: string, secret: string): Promise<Uint8Array> {
  const key = await importHmacKey(secret, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
  return new Uint8Array(sig);
}

async function hmacVerify(data: string, signature: Uint8Array, secret: string): Promise<boolean> {
  const key = await importHmacKey(secret, ['verify']);
  return crypto.subtle.verify('HMAC', key, signature, encoder.encode(data));
}

function normalizeRole(raw: unknown): 'ADMIN' | 'USER' | null {
  if (typeof raw !== 'string') return null;
  const upper = raw.trim().toUpperCase();
  if (upper === 'ADMIN') return 'ADMIN';
  if (upper === 'USER') return 'USER';
  return null;
}

export function getJwtSecret(env: WorkerEnv): string | null {
  const configured = env.FATHOM_AUTH_JWT_SECRET?.trim();
  if (!configured || encoder.encode(configured).length < 32 ||
      configured.startsWith('change-me-') || configured === env.FATHOM_ADMIN_PASSWORD?.trim()) {
    return null;
  }
  return configured;
}

export function getTokenTtlSeconds(env: WorkerEnv): number {
  const parsed = Number(env.FATHOM_AUTH_TOKEN_TTL_HOURS);
  const hours = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TOKEN_TTL_HOURS;
  return Math.max(60, Math.floor(hours * 3600));
}

export function isGitHubOAuthConfigured(env: WorkerEnv): boolean {
  return Boolean(
    getJwtSecret(env) && env.FATHOM_GITHUB_OAUTH_CLIENT_ID?.trim() && env.FATHOM_GITHUB_OAUTH_CLIENT_SECRET?.trim()
  );
}

export function parseAdminGitHubLogins(raw?: string): Set<string> {
  const set = new Set<string>();
  if (!raw) return set;
  for (const part of raw.split(',')) {
    const trimmed = part.trim().toLowerCase();
    if (trimmed) {
      set.add(trimmed);
    }
  }
  return set;
}

export function resolveGitHubRole(login: string, adminLoginsRaw?: string): 'ADMIN' | 'USER' {
  const trimmed = login.trim().toLowerCase();
  if (!trimmed) return 'USER';
  return parseAdminGitHubLogins(adminLoginsRaw).has(trimmed) ? 'ADMIN' : 'USER';
}

export async function verifyAdminPassword(
  provided: string | null | undefined,
  expected: string | null | undefined
): Promise<boolean> {
  if (!provided || !expected) {
    return false;
  }
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(provided)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

export async function signJwt(
  user: AuthUser & { subject: string },
  secret: string,
  ttlSeconds = DEFAULT_TOKEN_TTL_HOURS * 3600,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<{ token: string; expiresAt: string; expiresInSeconds: number }> {
  const effectiveTtl = Math.max(60, Math.floor(ttlSeconds));
  const exp = nowSec + effectiveTtl;
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload: Record<string, unknown> = {
    iss: 'fathom-d1',
    sub: user.subject,
    userId: user.id,
    username: user.username,
    role: user.role,
    iat: nowSec,
    exp,
  };
  if (user.displayName !== null && user.displayName !== undefined) {
    payload.displayName = user.displayName;
  }
  if (user.avatarUrl !== null && user.avatarUrl !== undefined) {
    payload.avatarUrl = user.avatarUrl;
  }

  const encodedHeader = base64UrlEncodeBytes(encoder.encode(JSON.stringify(header)));
  const encodedPayload = base64UrlEncodeBytes(encoder.encode(JSON.stringify(payload)));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = base64UrlEncodeBytes(await hmacSign(signingInput, secret));

  return {
    token: `${signingInput}.${signature}`,
    expiresAt: new Date(exp * 1000).toISOString(),
    expiresInSeconds: effectiveTtl,
  };
}

export async function verifyJwt(
  token: string | null | undefined,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<AuthTokenClaims | null> {
  if (!token || !token.trim()) {
    return null;
  }
  const parts = token.trim().split('.');
  if (parts.length !== 3) {
    return null;
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const sigBytes = base64UrlDecodeBytes(sigB64);
  if (!sigBytes) {
    return null;
  }

  const signingInput = `${headerB64}.${payloadB64}`;
  const validSig = await hmacVerify(signingInput, sigBytes, secret);
  if (!validSig) {
    return null;
  }

  const headerBytes = base64UrlDecodeBytes(headerB64);
  const payloadBytes = base64UrlDecodeBytes(payloadB64);
  if (!headerBytes || !payloadBytes) {
    return null;
  }

  try {
    const header = JSON.parse(decoder.decode(headerBytes)) as Record<string, unknown>;
    if (header.alg !== 'HS256') {
      return null;
    }
    const payload = JSON.parse(decoder.decode(payloadBytes)) as Record<string, unknown>;
    const exp = typeof payload.exp === 'number' ? payload.exp : Number(payload.exp);
    if (!Number.isFinite(exp) || exp <= nowSec) {
      return null;
    }
    const role = normalizeRole(payload.role);
    if (!role) {
      return null;
    }
    const userId = typeof payload.userId === 'number' ? payload.userId : Number(payload.userId);
    if (!Number.isFinite(userId) || userId <= 0) {
      return null;
    }
    const sub = payload.sub;
    if (payload.iss !== 'fathom-d1' || typeof sub !== 'string' || !sub) return null;
    const username =
      typeof payload.username === 'string' && payload.username.trim() ? payload.username : sub;
    const displayName =
      typeof payload.displayName === 'string' ? payload.displayName : username;
    const avatarUrl = typeof payload.avatarUrl === 'string' ? payload.avatarUrl : null;
    const iat = typeof payload.iat === 'number' ? payload.iat : Number(payload.iat) || 0;

    return {
      userId,
      username,
      displayName,
      avatarUrl,
      sub,
      role,
      iat,
      exp,
      expiresAt: new Date(exp * 1000).toISOString(),
    };
  } catch {
    return null;
  }
}

export async function signOAuthState(
  secret: string,
  ttlSeconds = DEFAULT_OAUTH_STATE_TTL_SECONDS,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<string> {
  const nonceBytes = new Uint8Array(18);
  crypto.getRandomValues(nonceBytes);
  const nonce = base64UrlEncodeBytes(nonceBytes);
  const exp = nowSec + Math.max(30, Math.floor(ttlSeconds));
  const payload = `${nonce}.${exp}`;
  const sig = base64UrlEncodeBytes(
    await hmacSign(`${OAUTH_STATE_DOMAIN_PREFIX}${payload}`, secret)
  );
  return `${payload}.${sig}`;
}

export async function verifyOAuthState(
  state: string | null | undefined,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<boolean> {
  if (!state || !state.trim()) {
    return false;
  }
  const parts = state.trim().split('.');
  if (parts.length !== 3) {
    return false;
  }
  const [nonce, expStr, sigB64] = parts;
  if (!nonce || !expStr || !sigB64) {
    return false;
  }
  if (!/^\d+$/.test(expStr)) {
    return false;
  }
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp <= nowSec) {
    return false;
  }
  const sigBytes = base64UrlDecodeBytes(sigB64);
  if (!sigBytes) {
    return false;
  }
  const payload = `${nonce}.${expStr}`;
  return hmacVerify(`${OAUTH_STATE_DOMAIN_PREFIX}${payload}`, sigBytes, secret);
}

function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

export const attachUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.get('user') !== undefined) return next();
  c.set('user', null);
  c.set('tokenClaims', null);
  const token = extractBearerToken(c.req.header('Authorization'));
  if (!token) return next();
  c.header('Cache-Control', 'private, no-store');
  const secret = getJwtSecret(c.env);
  const claims = secret && await verifyJwt(token, secret);
  if (claims) {
    try {
      const row = await d1First<Record<string, unknown>>(
        getD1(c.env),
        'SELECT id, github_id, username, display_name, avatar_url, role, created_at FROM users WHERE id = ?',
        [claims.userId]
      );
      if (row && claims.sub === sessionSubject(row)) {
        const user = mapUserRow(row);
        c.set('user', user);
        c.set('tokenClaims', { ...claims, role: user.role, username: user.username });
      }
    } catch {
      return c.json({ error: 'AUTH_UNAVAILABLE', message: '暂时无法验证登录身份' }, 503);
    }
  }
  // 公开接口仍允许访客访问，同时通知前端清除已经失效的私有状态。
  if (!c.get('user')) c.header('X-Session-Invalid', '1');
  await next();
};

// GitHub 改名不影响身份，本地账号用创建时间区分重建的同名用户。
function sessionSubject(row: Record<string, unknown>): string {
  return row.github_id ? `github:${row.github_id}` : `local:${row.username}:${row.created_at}`;
}

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = c.get('user');
  if (!user) {
    return c.json(
      {
        error: 'AUTH_REQUIRED',
        message: 'Authentication required. Sign in via GitHub OAuth or POST /api/auth/login.',
      },
      401
    );
  }
  await next();
};

export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = c.get('user');
  if (!user) {
    return c.json(
      {
        error: 'AUTH_REQUIRED',
        message: 'Admin Bearer token required for administrative operations.',
      },
      401
    );
  }
  if (user.role !== 'ADMIN') {
    return c.json(
      {
        error: 'FORBIDDEN',
        message: 'Admin role is required for this operation.',
      },
      403
    );
  }
  await next();
};

function mapUserRow(row: Record<string, unknown>): AuthUser {
  const role = normalizeRole(row.role) ?? 'USER';
  return {
    id: Number(row.id),
    username: String(row.username),
    displayName: row.display_name !== null && row.display_name !== undefined ? String(row.display_name) : null,
    avatarUrl: row.avatar_url !== null && row.avatar_url !== undefined ? String(row.avatar_url) : null,
    role,
  };
}

function getFrontendBaseUrl(env: WorkerEnv, reqUrl: string): string {
  const configured = env.FATHOM_FRONTEND_BASE_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  return new URL(reqUrl).origin.replace(/\/+$/, '');
}

function getGitHubCallbackUrl(env: WorkerEnv, reqUrl: string): string {
  const configured = env.FATHOM_GITHUB_OAUTH_CALLBACK_URL?.trim();
  if (configured) {
    return configured;
  }
  return `${new URL(reqUrl).origin}/api/auth/github/callback`;
}

async function upsertGitHubUser(
  env: WorkerEnv,
  githubId: string,
  login: string,
  name: string | null,
  avatarUrl: string | null
): Promise<AuthUser & { subject: string }> {
  const db = getD1(env);
  const trimmedGithubId = githubId.trim();
  const trimmedLogin = login.trim();
  const displayName = name && name.trim() ? name.trim() : trimmedLogin;
  const resolvedRole = resolveGitHubRole(trimmedLogin, env.FATHOM_ADMIN_GITHUB_LOGINS);

  const existing = await d1First<Record<string, unknown>>(
    db,
    `SELECT id, github_id, username, display_name, avatar_url, role
     FROM users
     WHERE github_id = ?
     LIMIT 1`,
    [trimmedGithubId]
  );

  if (existing) {
    const existingId = Number(existing.id);
    let nextUsername = String(existing.username);

    if (trimmedLogin !== nextUsername) {
      const conflict = await d1First<Record<string, unknown>>(
        db,
        'SELECT id FROM users WHERE username = ? LIMIT 1',
        [trimmedLogin]
      );
      if (!conflict || Number(conflict.id) === existingId) {
        nextUsername = trimmedLogin;
      }
    }

    const updated = await d1First<Record<string, unknown>>(
      db,
      `UPDATE users
       SET username = ?,
           display_name = ?,
           avatar_url = ?,
           role = ?,
           updated_at = ?
       WHERE id = ? AND github_id = ?
       RETURNING id, github_id, username, display_name, avatar_url, role, created_at`,
      [nextUsername, displayName, avatarUrl, resolvedRole, nowIso(), existingId, trimmedGithubId]
    );
    return { ...mapUserRow(updated!), subject: sessionSubject(updated!) };
  }

  let candidateUsername = trimmedLogin;
  const usernameConflict = await d1First<Record<string, unknown>>(
    db,
    'SELECT id FROM users WHERE username = ? LIMIT 1',
    [candidateUsername]
  );
  if (usernameConflict) {
    candidateUsername = `${trimmedLogin}-${trimmedGithubId}`;
  }

  const timestamp = nowIso();
  const inserted = await d1First<Record<string, unknown>>(
    db,
    `INSERT INTO users (github_id, username, display_name, avatar_url, role, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     RETURNING id, github_id, username, display_name, avatar_url, role, created_at`,
    [trimmedGithubId, candidateUsername, displayName, avatarUrl, resolvedRole, timestamp, timestamp]
  );
  return { ...mapUserRow(inserted!), subject: sessionSubject(inserted!) };
}

export const authRoutes = new Hono<AppEnv>();

authRoutes.get('/me', attachUser, async (c) => {
  const githubOAuthEnabled = isGitHubOAuthConfigured(c.env);
  const effective = c.get('user');
  const claims = c.get('tokenClaims');
  if (effective) {
    const status: AuthStatus = {
      authenticated: true,
      githubOAuthEnabled,
      user: effective,
      role: effective.role,
      expiresAt: claims?.expiresAt ?? null,
    };
    return c.json(status);
  }

  const status: AuthStatus = {
    authenticated: false,
    githubOAuthEnabled,
    user: null,
    role: 'VISITOR',
    expiresAt: null,
  };
  return c.json(status);
});

authRoutes.post('/login', async (c) => {
  const secret = getJwtSecret(c.env);
  if (!secret) return c.json({ error: 'AUTH_NOT_CONFIGURED', message: '登录签名密钥未配置或不符合要求' }, 503);
  const clientIp = resolveClientIp(c.req.raw);
  if (isLoginRateLimited(clientIp)) {
    c.header('Retry-After', String(LOGIN_RETRY_AFTER_SECONDS));
    return c.json(
      {
        error: 'TOO_MANY_ATTEMPTS',
        message: 'Too many login attempts. Please try again later.',
      },
      429
    );
  }

  let body: { password?: string } = {};
  try {
    body = (await c.req.json()) as { password?: string };
  } catch {
    return c.json({ error: 'BAD_REQUEST', message: 'Invalid JSON request body.' }, 400);
  }

  const expectedPassword = c.env.FATHOM_ADMIN_PASSWORD?.trim();
  const valid = await verifyAdminPassword(body.password, expectedPassword);
  if (!valid) {
    recordFailedLoginAttempt(clientIp);
    return c.json(
      { error: 'INVALID_CREDENTIALS', message: 'Invalid admin password.' },
      401
    );
  }

  clearFailedLoginAttempts(clientIp);

  const db = getD1(c.env);
  const timestamp = nowIso();
  const row = await d1First<Record<string, unknown>>(
    db,
    `INSERT INTO users (username, display_name, role, created_at, updated_at)
     VALUES (CASE WHEN EXISTS (SELECT 1 FROM users WHERE username = 'admin@local' AND github_id IS NULL)
                       OR EXISTS (SELECT 1 FROM users WHERE username = 'admin' AND github_id IS NOT NULL)
                  THEN 'admin@local' ELSE 'admin' END, 'Admin', 'ADMIN', ?, ?)
     ON CONFLICT (username) DO UPDATE SET updated_at = users.updated_at WHERE users.github_id IS NULL
     RETURNING id, github_id, username, display_name, avatar_url, role, created_at`,
    [timestamp, timestamp]
  );
  if (!row || row.role !== 'ADMIN') return c.json({ error: 'FORBIDDEN' }, 403);
  const adminUser = mapUserRow(row);
  const issued = await signJwt({ ...adminUser, subject: sessionSubject(row) }, secret, getTokenTtlSeconds(c.env));

  const response: LoginResponse = {
    token: issued.token,
    user: adminUser,
    expiresInSeconds: issued.expiresInSeconds,
    expiresAt: issued.expiresAt,
    authenticated: true,
  };
  return c.json(response);
});

authRoutes.get('/github/login', async (c) => {
  if (!isGitHubOAuthConfigured(c.env)) {
    return c.json(
      {
        error: 'GITHUB_OAUTH_NOT_CONFIGURED',
        message:
          'GitHub OAuth is not configured. Set FATHOM_GITHUB_OAUTH_CLIENT_ID and FATHOM_GITHUB_OAUTH_CLIENT_SECRET.',
      },
      503
    );
  }

  const state = await signOAuthState(getJwtSecret(c.env)!);
  const callbackUrl = getGitHubCallbackUrl(c.env, c.req.url);
  const params = new URLSearchParams({
    client_id: c.env.FATHOM_GITHUB_OAUTH_CLIENT_ID!.trim(),
    redirect_uri: callbackUrl,
    scope: 'read:user',
    state,
  });
  return c.redirect(`${GITHUB_AUTHORIZE_URL}?${params.toString()}`, 302);
});

authRoutes.get('/github/callback', async (c) => {
  const frontendBase = getFrontendBaseUrl(c.env, c.req.url);
  const redirectError = (reason: string) =>
    c.redirect(`${frontendBase}/#auth_error=${encodeURIComponent(reason || 'oauth_failed')}`, 302);

  if (!isGitHubOAuthConfigured(c.env)) {
    return redirectError('oauth_not_configured');
  }

  const oauthError = c.req.query('error');
  if (oauthError && oauthError.trim()) {
    return redirectError(oauthError.trim());
  }

  const code = c.req.query('code')?.trim();
  if (!code) {
    return redirectError('missing_code');
  }

  const state = c.req.query('state');
  const validState = await verifyOAuthState(state, getJwtSecret(c.env)!);
  if (!validState) {
    return redirectError('invalid_state');
  }

  try {
    const callbackUrl = getGitHubCallbackUrl(c.env, c.req.url);
    const tokenRes = await fetch(GITHUB_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': 'Fathom',
      },
      body: JSON.stringify({
        client_id: c.env.FATHOM_GITHUB_OAUTH_CLIENT_ID!.trim(),
        client_secret: c.env.FATHOM_GITHUB_OAUTH_CLIENT_SECRET!.trim(),
        code,
        redirect_uri: callbackUrl,
      }),
    });

    if (!tokenRes.ok) {
      return redirectError('token_exchange_failed');
    }

    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      error?: string;
    };
    if (tokenJson.error || !tokenJson.access_token?.trim()) {
      return redirectError('token_exchange_failed');
    }

    const profileRes = await fetch(GITHUB_USER_API_URL, {
      headers: {
        Authorization: `Bearer ${tokenJson.access_token.trim()}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Fathom',
      },
    });
    if (!profileRes.ok) {
      return redirectError('profile_fetch_failed');
    }

    const profile = (await profileRes.json()) as {
      id?: number | string;
      login?: string;
      name?: string | null;
      avatar_url?: string | null;
    };
    if (!profile.id || !profile.login?.trim()) {
      return redirectError('profile_fetch_failed');
    }

    const user = await upsertGitHubUser(
      c.env,
      String(profile.id),
      profile.login,
      profile.name ?? null,
      profile.avatar_url ?? null
    );
    const issued = await signJwt(user, getJwtSecret(c.env)!, getTokenTtlSeconds(c.env));
    return c.redirect(`${frontendBase}/#auth_token=${encodeURIComponent(issued.token)}`, 302);
  } catch {
    return redirectError('oauth_exchange_failed');
  }
});
