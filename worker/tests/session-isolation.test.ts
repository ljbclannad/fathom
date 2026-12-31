import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authRoutes, verifyJwt } from '../src/auth';
import { app } from '../src/index';
import type { LoginResponse, WorkerEnv } from '../src/types';
import { closeAllTestD1, createFailingD1, createTestD1, insertRow } from './helpers/d1Harness';

const secret = 'test-only-session-key-32-random-characters';
const password = 'test-admin-password';

function createEnv(): WorkerEnv {
  return {
    ASSETS: { fetch: async () => new Response() } as unknown as Fetcher,
    DB: createTestD1({ seedSources: false }).db,
    FATHOM_ADMIN_PASSWORD: password,
    FATHOM_AUTH_JWT_SECRET: secret,
    FATHOM_GITHUB_OAUTH_CLIENT_ID: 'test-client',
    FATHOM_GITHUB_OAUTH_CLIENT_SECRET: 'test-client-secret',
  };
}

function request(env: WorkerEnv, path: string, token?: string, method = 'GET', body?: unknown) {
  return app.request('/api' + path, {
    method,
    headers: token ? { Authorization: 'Bearer ' + token } : {},
    body: JSON.stringify(body),
  }, env);
}

async function adminLogin(env: WorkerEnv) {
  const response = await request(env, '/auth/login', undefined, 'POST', { password });
  expect(response.status).toBe(200);
  return await response.json() as LoginResponse;
}

async function githubLogin(env: WorkerEnv, id: number, login: string) {
  const start = await request(env, '/auth/github/login');
  const state = new URL(start.headers.get('Location')!).searchParams.get('state');
  const fetchSpy = vi.spyOn(globalThis, 'fetch')
    .mockImplementation(async () => { throw new Error('意外的外部请求'); })
    .mockResolvedValueOnce(Response.json({ access_token: 'test-access' }))
    .mockResolvedValueOnce(Response.json({ id, login }));
  const callback = await request(env, '/auth/github/callback?code=test&state=' + state);
  fetchSpy.mockRestore();
  const token = new URLSearchParams(new URL(callback.headers.get('Location')!).hash.slice(1)).get('auth_token');
  expect(token).toBeTruthy();
  return token!;
}

afterEach(() => {
  vi.restoreAllMocks();
  closeAllTestD1();
});

describe('D1 登录身份隔离', () => {
  it('即便签名密钥、数字 ID 和用户名均未改变，旧会话也不能访问重用 ID 的账号', async () => {
    const env = createEnv();
    await insertRow(env.DB!, 'users', { id: 7, github_id: '222', username: 'reader' });
    // 按迁移前的格式签名，避免今后的签发逻辑改变旧令牌测试样本。
    const iat = Math.floor(Date.now() / 1000);
    const data = [
      { alg: 'HS256', typ: 'JWT' },
      { sub: 'reader', userId: 7, username: 'reader', role: 'ADMIN', iat, exp: iat + 600 },
    ].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.');
    const token = data + '.' + createHmac('sha256', secret).update(data).digest('base64url');

    const me = await request(env, '/auth/me', token);
    expect(me.headers.get('X-Session-Invalid')).toBe('1');
    expect.soft(await me.json()).toMatchObject({
      authenticated: false, user: null,
    });
    expect.soft((await request(env, '/library/export', token)).status).toBe(401);
    expect.soft((await request(env, '/webhooks', token)).status).toBe(401);
    expect.soft((await request(env, '/items/mark-read', token, 'POST', { itemIds: [1] })).status).toBe(401);
    expect(await verifyJwt(token, secret)).toBeNull();
  });

  it('OAuth 改名后仍按 GitHub ID 识别，每个请求以 D1 当前角色为准，换绑后立即拒绝', async () => {
    const env = createEnv();
    env.FATHOM_ADMIN_GITHUB_LOGINS = 'reader';
    const token = await githubLogin(env, 111, 'reader');
    const authorized = await request(env, '/webhooks', token);
    expect(authorized.status).toBe(200);
    expect(authorized.headers.has('X-Session-Invalid')).toBe(false);
    await githubLogin(env, 111, 'renamed');
    expect(await (await request(env, '/auth/me', token)).json()).toMatchObject({
      authenticated: true, user: { username: 'renamed', role: 'USER' }, role: 'USER',
    });
    expect.soft((await request(env, '/webhooks', token)).status).toBe(403);
    await env.DB!.prepare("UPDATE users SET github_id = '222'").run();
    expect.soft((await request(env, '/library/export', token)).status).toBe(401);
    const me = await authRoutes.request('/me', { headers: { Authorization: 'Bearer ' + token } }, env);
    expect(await me.json()).toMatchObject({ authenticated: false, user: null });
  });

  it('用户已删除、查询失败或同 ID 的本地管理员已重建时均不沿用令牌权限', async () => {
    const env = createEnv();
    const { token, user } = await adminLogin(env);
    const failed = { ...env, DB: createFailingD1() };
    expect.soft((await request(failed, '/auth/me', token)).status).toBe(503);
    expect.soft((await request(failed, '/library/export', token)).status).toBe(503);
    await env.DB!.prepare('DELETE FROM users WHERE id = ?').bind(user.id).run();
    expect.soft(await (await request(env, '/auth/me', token)).json()).toMatchObject({ authenticated: false });
    expect.soft((await request(env, '/webhooks', token)).status).toBe(401);
    await insertRow(env.DB!, 'users', {
      id: user.id, username: 'admin', role: 'ADMIN', created_at: '2025-01-01T00:00:00.000Z',
    });
    expect((await request(env, '/webhooks', token)).status).toBe(401);
  });

  it('GitHub 用户占用 admin 名称时，密码登录仍使用独立的本地管理员账号', async () => {
    const env = createEnv();
    const oauthToken = await githubLogin(env, 333, 'admin');
    const { token, user } = await adminLogin(env);
    expect.soft(user.role).toBe('ADMIN');
    expect.soft((await request(env, '/webhooks', token)).status).toBe(200);
    expect((await request(env, '/webhooks', oauthToken)).status).toBe(403);
    expect((await adminLogin(env)).user.id).toBe(user.id);
    const oauth = await (await request(env, '/auth/me', oauthToken)).json() as LoginResponse;
    expect(oauth.user.id).not.toBe(user.id);
  });

  it.each([undefined, '  ', 'short', 'change-me-at-least-32-bytes-random-jwt-secret'])(
    '未配置独立的安全签名密钥时拒绝签发登录令牌和 OAuth 状态（样本 %#）',
    async (value) => {
      const env = createEnv();
      env.FATHOM_AUTH_JWT_SECRET = value;
      expect.soft((await request(env, '/auth/login', undefined, 'POST', { password })).status).toBe(503);
      expect.soft((await request(env, '/auth/github/login')).status).toBe(503);
      expect.soft(await (await request(env, '/auth/me')).json()).toMatchObject({
        authenticated: false, githubOAuthEnabled: false,
      });
      const callback = await request(env, '/auth/github/callback?code=test&state=test');
      expect(callback.headers.get('Location')).toContain('auth_error=oauth_not_configured');
    }
  );
});

it('两位用户对同一条目的收藏、笔记和已读状态互不影响', async () => {
  const env = createEnv();
  const first = await githubLogin(env, 111, 'first');
  const second = await githubLogin(env, 222, 'second');
  await insertRow(env.DB!, 'items', {
    id: 1, title: '测试文章', canonical_url: 'https://example.test/1', status: 'analyzed',
  });
  await insertRow(env.DB!, 'item_analyses', { item_id: 1, one_liner: '测试摘要' });
  expect((await request(env, '/items/1/note', first, 'PUT', {
    isBookmarked: true, noteMarkdown: '甲的笔记',
  })).status).toBe(200);
  expect((await request(env, '/items/mark-read', first, 'POST', { itemIds: [1] })).status).toBe(200);
  expect(await (await request(env, '/library', second)).json()).toEqual([]);
  expect(await (await request(env, '/items/1/note', second, 'PUT', {
    noteMarkdown: '乙的笔记',
  })).json()).toMatchObject({ isRead: false, isBookmarked: false, noteMarkdown: '乙的笔记' });
  expect(await (await request(env, '/library', first)).json()).toMatchObject([
    { note: { isRead: true, isBookmarked: true, noteMarkdown: '甲的笔记' } },
  ]);
});

describe('前端会话切换', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it.each(['https://reader.example.test', 'https://api.example.test'])(
    '来自 %s 的公开请求仅在会话失效时清理凭据和私有缓存',
    async (origin) => {
      const env = createEnv();
      env.FATHOM_CORS_ALLOWED_ORIGINS = 'https://reader.example.test';
      const base = 'https://api.example.test';
      const { token, user } = await adminLogin(env);
      const storage = new Map([['fathom_auth_token', token]]);
      vi.stubGlobal('localStorage', {
        getItem: (key: string) => storage.get(key) ?? null,
        removeItem: (key: string) => storage.delete(key),
      });
      vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
        const headers = new Headers(init.headers);
        headers.set('Origin', origin);
        const res = await app.request(new URL(path, base).href, { headers }, env);
        expect(res.status).toBe(200);
        expect(res.headers.get('Access-Control-Allow-Origin')).toBe(origin);
        if (origin === base) return res;

        // 模拟浏览器对跨域自定义响应头的过滤，避免直接读取 Worker 内部响应。
        const exposed = res.headers.get('Access-Control-Expose-Headers')?.toLowerCase().split(/,\s*/);
        const visible = new Headers();
        for (const name of exposed ?? []) {
          const value = res.headers.get(name);
          if (value !== null) visible.set(name, value);
        }
        return new Response(res.body, { headers: visible });
      });

      const path = '../../frontend/src/lib/api.ts';
      const { api, sessionSignal } = await import(path);
      const cache = new Map([['library', '私有笔记']]);
      sessionSignal.addEventListener('abort', () => cache.clear());
      const download = await fetch('/api/library/export', { headers: { Authorization: 'Bearer ' + token } });
      expect(download.headers.get('Content-Disposition')).toContain('attachment; filename=');
      await expect(api.listLibrary({})).resolves.toEqual([]);
      expect(cache.size).toBe(1);
      expect(storage.get('fathom_auth_token')).toBe(token);

      await env.DB!.prepare('DELETE FROM users WHERE id = ?').bind(user.id).run();
      await expect(api.listLibrary({})).rejects.toMatchObject({ name: 'AbortError' });
      expect(storage.has('fathom_auth_token')).toBe(false);
      expect(cache.size).toBe(0);
    }
  );

  it.each(['退出', '同页换号', '跨标签换号', '身份失效', '公开接口提示失效'])('%s 后拒绝旧响应和旧页面排队的写入', async (mode) => {
    const storage = new Map([['fathom_auth_token', 'first']]);
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      removeItem: (key: string) => storage.delete(key),
      setItem: (key: string, value: string) => storage.set(key, value),
    });
    let resolve!: (response: Response) => void;
    const pending = new Promise<Response>((done) => { resolve = done; });
    const fetchMock = vi.fn().mockReturnValueOnce(pending);
    vi.stubGlobal('fetch', fetchMock);
    // 由 Vitest 加载前端源码，保持两个项目各自的 TypeScript 编译范围。
    const path = '../../frontend/src/lib/api.ts';
    const { api, setStoredToken } = await import(path);
    const response = api.listLibrary({});
    if (mode === '同页换号') setStoredToken('second');
    if (mode === '退出') api.logout();
    if (mode === '跨标签换号') storage.set('fathom_auth_token', 'second');
    const result = mode === '身份失效' ? new Response(null, { status: 401 }) : Response.json(['旧笔记']);
    if (mode === '公开接口提示失效') result.headers.set('X-Session-Invalid', '1');
    resolve(result);
    await expect(response).rejects.toBeDefined();
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    await expect(api.updateNote(1, { noteMarkdown: '旧草稿' })).rejects.toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(storage.get('fathom_auth_token')).toBe(mode.endsWith('换号') ? 'second' : undefined);
  });
});
