import type {
  AuthStatus,
  DigestItem,
  FeedProbeResult,
  FetchRunSummary,
  HealthStatus,
  ItemAskResponse,
  ItemCard,
  ItemDetail,
  LoginResponse,
  MarkReadRequest,
  MarkReadResponse,
  ModelsCatalogResponse,
  ModelsQueryParams,
  ModelsRefreshRunSummary,
  Note,
  OpmlImportResponse,
  PackSummary,
  ReanalyzeBatchRequest,
  ReanalyzeBatchResponse,
  SourceItem,
  SourcesCleanupResponse,
  StatsSummary,
  TagStat,
  WebhookItem,
  WebhookTestResult,
  WebhookUpsertPayload,
  WeeklyTopResponse,
} from '../types';

import { buildCuratedRssUrl, type BuildCuratedRssUrlOptions } from './rss';

const TOKEN_STORAGE_KEY = 'fathom_auth_token';
const LEGACY_TOKEN_STORAGE_KEY = 'fathom_admin_token';

export const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');

export function getStoredToken(): string | null {
  const token = localStorage.getItem(TOKEN_STORAGE_KEY);
  if (token) return token;
  const legacy = localStorage.getItem(LEGACY_TOKEN_STORAGE_KEY);
  if (legacy) {
    localStorage.setItem(TOKEN_STORAGE_KEY, legacy);
    localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
    return legacy;
  }
  return null;
}

// 当前页面只使用初始化时的凭据，旧组件和离线排队的写入不能借用新账号。
const pageToken = getStoredToken();
const session = new AbortController();
export const sessionSignal = session.signal;

export function syncSession() {
  if (pageToken !== getStoredToken()) session.abort();
}

function checkSession() {
  syncSession();
  sessionSignal.throwIfAborted();
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
    localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
  }
  syncSession();
}

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function sessionFetch(url: string, init: RequestInit = {}) {
  checkSession();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const login = url === `${API_BASE}/auth/login`;
  if (pageToken && !login) headers.set('Authorization', `Bearer ${pageToken}`);
  const response = await fetch(url, { ...init, headers, signal: sessionSignal });
  checkSession();
  if (pageToken && !login && (response.status === 401 || response.headers.has('X-Session-Invalid'))) {
    setStoredToken(null);
    checkSession();
  }
  return response;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await sessionFetch(`${API_BASE}${path}`, init);
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    let code: string | undefined;
    try {
      const err = await response.json();
      if (err?.message) message = err.message;
      if (err?.error) code = err.error;
    } catch {
      // ignore non-json error body
    }
    throw new ApiError(response.status, message, code);
  }

  if (response.status === 204) {
    return undefined as T;
  }
  const result = await response.json();
  checkSession();
  return result as T;
}

export const api = {
  getHealth: () => request<HealthStatus>('/health'),

  getStatsSummary: () => request<StatsSummary>('/stats/summary'),

  getTrendingTags: (params?: { days?: number; limit?: number }) => {
    const search = new URLSearchParams();
    search.set('days', String(params?.days ?? 7));
    search.set('limit', String(params?.limit ?? 10));
    return request<TagStat[]>(`/stats/tags?${search.toString()}`);
  },

  getAuthMe: () => request<AuthStatus>('/auth/me'),

  githubLoginUrl: () => `${API_BASE}/auth/github/login`,

  login: async (password: string) => {
    const res = await request<LoginResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
    checkSession();
    setStoredToken(res.token);
    return res;
  },

  logout: () => {
    syncSession();
    if (sessionSignal.aborted) return;
    setStoredToken(null);
  },

  listPacks: () => request<PackSummary[]>('/packs'),

  togglePack: (packCode: string, enabled: boolean) =>
    request<PackSummary[]>(`/packs/${encodeURIComponent(packCode)}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }),

  listSources: (pack?: string) => {
    const qs = pack && pack !== 'all' ? `?pack=${encodeURIComponent(pack)}` : '';
    return request<SourceItem[]>(`/sources${qs}`);
  },

  createSource: (payload: {
    packCode: string;
    sourceType: string;
    name: string;
    endpoint: string;
    fetchIntervalMin?: number;
    enabled?: boolean;
  }) =>
    request<SourceItem>('/sources', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSource: (
    id: number,
    payload: Partial<{
      name: string;
      endpoint: string;
      fetchIntervalMin: number;
      enabled: boolean;
    }>
  ) =>
    request<SourceItem>(`/sources/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteSource: (id: number) =>
    request<void>(`/sources/${id}`, {
      method: 'DELETE',
    }),

  fetchNow: () =>
    request<FetchRunSummary>('/sources/fetch-now', {
      method: 'POST',
    }),

  fetchSource: (id: number) =>
    request<FetchRunSummary>(`/sources/${id}/fetch`, {
      method: 'POST',
    }),

  probeSource: (url: string) =>
    request<FeedProbeResult>('/sources/probe', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),

  opmlExportUrl: () => `${API_BASE}/sources/opml/export`,

  curatedFeedUrl: (packOrOptions?: string | BuildCuratedRssUrlOptions) => {
    const options: BuildCuratedRssUrlOptions =
      typeof packOrOptions === 'string'
        ? { pack: packOrOptions }
        : (packOrOptions ?? {});
    return buildCuratedRssUrl({
      apiBase: API_BASE,
      ...options,
    });
  },

  cleanupSources: (olderThanDays = 30) =>
    request<SourcesCleanupResponse>('/sources/cleanup', {
      method: 'POST',
      body: JSON.stringify({ olderThanDays }),
    }),

  importOpml: (payload: { opmlXml: string; defaultPackCode: string }) =>
    request<OpmlImportResponse>('/sources/opml/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listItems: (params: {
    pack?: string;
    sourceId?: number | null;
    contentType?: string;
    verdict?: string;
    riskLevel?: string;
    tag?: string;
    q?: string;
    bookmarked?: boolean;
    unreadOnly?: boolean;
    days?: '1' | '3' | '7' | '30' | 'all';
    excludeSkip?: boolean;
    sort?: 'score' | 'latest';
    limit?: number;
    offset?: number;
  }) => {
    const search = new URLSearchParams();
    if (params.pack && params.pack !== 'all') search.set('pack', params.pack);
    if (typeof params.sourceId === 'number' && !Number.isNaN(params.sourceId)) {
      search.set('sourceId', String(params.sourceId));
    }
    if (params.contentType && params.contentType !== 'all') search.set('contentType', params.contentType);
    if (params.verdict && params.verdict !== 'all') search.set('verdict', params.verdict);
    if (params.riskLevel && params.riskLevel !== 'all') search.set('riskLevel', params.riskLevel);
    if (params.tag && params.tag.trim()) search.set('tag', params.tag.trim());
    if (params.q && params.q.trim()) search.set('q', params.q.trim());
    if (params.bookmarked) search.set('bookmarked', 'true');
    if (params.unreadOnly) search.set('unreadOnly', 'true');
    if (params.days && params.days !== 'all') search.set('days', params.days);
    if (params.excludeSkip && params.verdict !== 'skip') search.set('excludeSkip', 'true');
    search.set('sort', params.sort ?? 'score');
    if (typeof params.limit === 'number' && Number.isFinite(params.limit)) {
      search.set('limit', String(params.limit));
    }
    if (typeof params.offset === 'number' && Number.isFinite(params.offset) && params.offset >= 0) {
      search.set('offset', String(params.offset));
    }
    const qs = search.toString();
    return request<ItemCard[]>(`/items${qs ? `?${qs}` : ''}`);
  },

  markItemsRead: (payload: MarkReadRequest) =>
    request<MarkReadResponse>('/items/mark-read', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getItem: (id: number | string) => request<ItemDetail>(`/items/${id}`),

  askItem: (id: number | string, question: string) =>
    request<ItemAskResponse>(`/items/${id}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),

  ingestUrl: (payload: { url: string; packCode?: string; contentType?: string }) =>
    request<ItemDetail>('/items/ingest', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  reanalyzeItem: (id: number) =>
    request<ItemDetail>(`/items/${id}/reanalyze`, {
      method: 'POST',
    }),

  reanalyzeBatch: (payload?: ReanalyzeBatchRequest) =>
    request<ReanalyzeBatchResponse>('/items/reanalyze-batch', {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }),

  updateNote: (
    id: number,
    payload: { isBookmarked?: boolean; isRead?: boolean; noteMarkdown?: string }
  ) =>
    request<Note>(`/items/${id}/note`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  listLibrary: (params: { pack?: string; q?: string }) => {
    const search = new URLSearchParams();
    if (params.pack && params.pack !== 'all') search.set('pack', params.pack);
    if (params.q && params.q.trim()) search.set('q', params.q.trim());
    const qs = search.toString();
    return request<ItemCard[]>(`/library${qs ? `?${qs}` : ''}`);
  },

  libraryExportUrl: (params: { pack?: string; q?: string }) => {
    const search = new URLSearchParams();
    if (params.pack && params.pack !== 'all') search.set('pack', params.pack);
    if (params.q && params.q.trim()) search.set('q', params.q.trim());
    const qs = search.toString();
    return `${API_BASE}/library/export${qs ? `?${qs}` : ''}`;
  },

  downloadLibraryMarkdown: async (params: { pack?: string; q?: string }) => {
    const url = api.libraryExportUrl(params);
    const response = await sessionFetch(url);
    if (!response.ok) {
      throw new ApiError(response.status, `Export failed (${response.status})`);
    }
    const blob = await response.blob();
    checkSession();
    const disposition = response.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const filename =
      match?.[1] || `fathom-library-${new Date().toISOString().slice(0, 10)}.md`;

    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
  },

  listDigests: () => request<DigestItem[]>('/digests'),

  fetchWeeklyTop: (params?: { days?: number; limit?: number; pack?: string | null }) => {
    const search = new URLSearchParams();
    if (typeof params?.days === 'number' && Number.isFinite(params.days)) {
      search.set('days', String(params.days));
    }
    if (typeof params?.limit === 'number' && Number.isFinite(params.limit)) {
      search.set('limit', String(params.limit));
    }
    if (params?.pack && params.pack !== 'all') {
      search.set('pack', params.pack);
    }
    const qs = search.toString();
    return request<WeeklyTopResponse>(`/digests/weekly${qs ? `?${qs}` : ''}`);
  },

  generateDigest: (payload: { hours?: number; push?: boolean }) =>
    request<DigestItem>('/digests/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listWebhooks: () => request<WebhookItem[]>('/webhooks'),

  saveWebhook: (payload: WebhookUpsertPayload) =>
    request<WebhookItem>('/webhooks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteWebhook: (id: number) =>
    request<void>(`/webhooks/${id}`, {
      method: 'DELETE',
    }),

  testWebhook: (id: number) =>
    request<WebhookTestResult>(`/webhooks/${id}/test`, {
      method: 'POST',
    }),

  fetchModels: (params?: ModelsQueryParams) => {
    const search = new URLSearchParams();
    if (params?.category && params.category !== 'all') {
      search.set('category', params.category);
    }
    if (params?.access && params.access !== 'all') {
      search.set('access', params.access);
    }
    if (params?.freeOnly) {
      search.set('freeOnly', 'true');
    }
    if (params?.newOnly) {
      search.set('newOnly', 'true');
    }
    const trimmedQ = params?.q?.trim().slice(0, 80);
    if (trimmedQ) {
      search.set('q', trimmedQ);
    }
    const qs = search.toString();
    return request<ModelsCatalogResponse>(`/models${qs ? `?${qs}` : ''}`);
  },

  refreshModels: () =>
    // No short client-side timeout: Worker HTTP refresh allows up to 90s for LLM synthesis.
    request<ModelsRefreshRunSummary>('/models/refresh', {
      method: 'POST',
    }),
};

export function fetchWeeklyTop(params?: {
  days?: number;
  limit?: number;
  pack?: string | null;
}): Promise<WeeklyTopResponse> {
  return api.fetchWeeklyTop(params);
}

export function fetchModels(params?: ModelsQueryParams): Promise<ModelsCatalogResponse> {
  return api.fetchModels(params);
}

export function refreshModels(): Promise<ModelsRefreshRunSummary> {
  return api.refreshModels();
}
