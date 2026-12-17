export type RssLang = 'zh' | 'en';

export const DEFAULT_RSS_MIN_SCORE = 75;
export const MAX_RSS_QUERY_LENGTH = 80;

export interface BuildCuratedRssUrlOptions {
  origin?: string;
  apiBase?: string;
  lang?: RssLang | 'zh-CN' | string | null;
  pack?: string | null;
  q?: string | null;
  minScore?: number | null;
}

export function localeToRssLang(locale: string | null | undefined): RssLang {
  if (!locale) return 'zh';
  const lower = locale.trim().toLowerCase();
  if (lower === 'en' || lower.startsWith('en-') || lower.startsWith('en_')) {
    return 'en';
  }
  return 'zh';
}

export function normalizeRssQuery(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_RSS_QUERY_LENGTH) {
    trimmed = trimmed.slice(0, MAX_RSS_QUERY_LENGTH).trim();
  }
  return trimmed.length > 0 ? trimmed : null;
}

export function buildCuratedRssUrl(options: BuildCuratedRssUrlOptions = {}): string {
  const apiBase = (options.apiBase ?? '/api').replace(/\/+$/, '');
  const resolvedOrigin = (
    options.origin ?? (typeof window !== 'undefined' ? window.location.origin : '')
  ).replace(/\/+$/, '');
  const base = /^https?:\/\//i.test(apiBase) ? apiBase : `${resolvedOrigin}${apiBase}`;

  const params = new URLSearchParams();

  const normalizedPack = options.pack?.trim();
  if (normalizedPack && normalizedPack.toLowerCase() !== 'all') {
    params.set('pack', normalizedPack);
  }

  if (typeof options.minScore === 'number' && Number.isFinite(options.minScore)) {
    const clamped = Math.max(0, Math.min(Math.trunc(options.minScore), 100));
    if (clamped !== DEFAULT_RSS_MIN_SCORE) {
      params.set('minScore', String(clamped));
    }
  }

  const resolvedLang = localeToRssLang(options.lang);
  if (resolvedLang === 'en') {
    params.set('lang', 'en');
  }

  const normalizedQuery = normalizeRssQuery(options.q);
  if (normalizedQuery) {
    params.set('q', normalizedQuery);
  }

  const qs = params.toString();
  return `${base}/feed.xml${qs ? `?${qs}` : ''}`;
}
