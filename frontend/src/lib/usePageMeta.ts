import { useEffect } from 'react';

const DEFAULT_BASE_URL = 'https://radar.manbangbang.com';
const DEFAULT_ROBOTS = 'index, follow, max-image-preview:large';

export interface PageMetaOptions {
  title: string;
  description?: string;
  canonicalPath?: string;
  robots?: string;
}

function upsertMetaTag(name: string, content: string): void {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute('name', name);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonicalLink(href: string): void {
  let el = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

export function buildCanonicalUrl(canonicalPath?: string): string {
  const raw = canonicalPath?.trim() || '/';
  if (/^https?:\/\//i.test(raw)) {
    return raw;
  }
  const normalizedPath = raw.startsWith('/') ? raw : `/${raw}`;
  return `${DEFAULT_BASE_URL}${normalizedPath}`;
}

export function truncateMetaDescription(raw: string, maxLength = 150): string {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return '';
  }
  const chars = Array.from(normalized);
  if (chars.length <= maxLength) {
    return normalized;
  }
  const safeMax = Math.max(2, maxLength);
  return `${chars.slice(0, safeMax - 1).join('').trimEnd()}…`;
}

export function usePageMeta({
  title,
  description,
  canonicalPath,
  robots = DEFAULT_ROBOTS,
}: PageMetaOptions): void {
  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    if (title) {
      document.title = title;
    }
    if (description) {
      upsertMetaTag('description', description);
    }
    if (canonicalPath !== undefined) {
      upsertCanonicalLink(buildCanonicalUrl(canonicalPath));
    }
    upsertMetaTag('robots', robots);
  }, [title, description, canonicalPath, robots]);
}
