import type {
  AuthStatus,
  FetchRunSummary,
  HealthStatus,
  ItemCard,
  ItemDetail,
  Note,
  PackSummary,
  SourceItem,
} from '../types';

const TOKEN_STORAGE_KEY = 'fathom_admin_token';

export const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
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

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  const token = getStoredToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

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
  return response.json() as Promise<T>;
}

export const api = {
  getHealth: () => request<HealthStatus>('/health'),

  getAuthMe: () => request<AuthStatus>('/auth/me'),

  login: async (password: string) => {
    const res = await request<{ token: string; expiresAt: string; authenticated: boolean }>(
      '/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ password }),
      }
    );
    setStoredToken(res.token);
    return res;
  },

  logout: () => {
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

  listItems: (params: {
    pack?: string;
    contentType?: string;
    verdict?: string;
    riskLevel?: string;
    q?: string;
    bookmarked?: boolean;
    unread?: boolean;
  }) => {
    const search = new URLSearchParams();
    if (params.pack && params.pack !== 'all') search.set('pack', params.pack);
    if (params.contentType && params.contentType !== 'all') search.set('contentType', params.contentType);
    if (params.verdict && params.verdict !== 'all') search.set('verdict', params.verdict);
    if (params.riskLevel && params.riskLevel !== 'all') search.set('riskLevel', params.riskLevel);
    if (params.q && params.q.trim()) search.set('q', params.q.trim());
    if (params.bookmarked) search.set('bookmarked', 'true');
    if (params.unread) search.set('unread', 'true');
    const qs = search.toString();
    return request<ItemCard[]>(`/items${qs ? `?${qs}` : ''}`);
  },

  getItem: (id: number | string) => request<ItemDetail>(`/items/${id}`),

  ingestUrl: (payload: { url: string; packCode?: string; contentType?: string }) =>
    request<ItemDetail>('/items/ingest', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  reanalyzeItem: (id: number) =>
    request<ItemDetail>(`/items/${id}/reanalyze`, {
      method: 'POST',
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
};
