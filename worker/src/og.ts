import type { SqlClient } from './db';
import type { WorkerEnv } from './types';

export interface ItemOgRecord {
  id: number;
  title: string;
  sourceName: string | null;
  titleZh: string | null;
  summaryZh: string | null;
  summaryEn: string | null;
  oneLiner: string | null;
  score: number | null;
}

const DEFAULT_PUBLIC_BASE_URL = 'https://radar.manbangbang.com';

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function truncateDescription(raw: string, maxLength = 150): string {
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

export function parsePositiveItemId(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^[1-9]\d*$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function stripTrailingSlashes(url: string): string {
  let result = url.trim();
  while (result.endsWith('/') && result.length > 1) {
    result = result.slice(0, -1);
  }
  return result;
}

export function resolvePublicBaseUrl(env: WorkerEnv, reqUrl: string): string {
  const configured = env.FATHOM_FRONTEND_BASE_URL?.trim();
  if (configured) {
    return stripTrailingSlashes(configured);
  }
  try {
    return stripTrailingSlashes(new URL(reqUrl).origin);
  } catch {
    return DEFAULT_PUBLIC_BASE_URL;
  }
}

function normalizeNullableText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export async function queryItemForOg(
  sql: SqlClient,
  itemId: number
): Promise<ItemOgRecord | null> {
  const queryText = `
    SELECT
      i.id,
      i.title,
      s.name AS source_name,
      a.title_zh,
      a.summary_zh,
      a.summary_en,
      a.one_liner,
      a.score
    FROM items i
    LEFT JOIN sources s ON s.id = i.source_id
    LEFT JOIN item_analyses a ON a.item_id = i.id
    WHERE i.id = $1
    LIMIT 1
  `;

  const rows = (await sql.query(queryText, [itemId])) as Record<string, unknown>[];
  if (!rows || rows.length === 0) {
    return null;
  }

  const row = rows[0];
  const rawScore = row.score;
  const parsedScore =
    rawScore !== null && rawScore !== undefined && rawScore !== '' && Number.isFinite(Number(rawScore))
      ? Math.round(Number(rawScore))
      : null;

  return {
    id: Number(row.id),
    title: String(row.title ?? ''),
    sourceName: normalizeNullableText(row.source_name),
    titleZh: normalizeNullableText(row.title_zh),
    summaryZh: normalizeNullableText(row.summary_zh),
    summaryEn: normalizeNullableText(row.summary_en),
    oneLiner: normalizeNullableText(row.one_liner),
    score: parsedScore,
  };
}

export function injectItemOgTags(
  html: string,
  item: ItemOgRecord | null,
  baseUrl: string = DEFAULT_PUBLIC_BASE_URL
): string {
  if (!item) {
    return html;
  }

  const displayTitle = item.titleZh?.trim() || item.title.trim() || 'AI 工程与开源信号';
  const scorePrefix =
    item.score !== null && Number.isFinite(item.score) ? `[${Math.round(item.score)}分] ` : '';
  const ogTitle = `${scorePrefix}${displayTitle} — Fathom`;

  const rawDescription =
    item.summaryZh?.trim() ||
    item.oneLiner?.trim() ||
    item.summaryEn?.trim() ||
    item.title.trim() ||
    'Fathom — AI 工程与开源信号雷达';
  const ogDescription = truncateDescription(rawDescription, 150);

  const cleanBase = stripTrailingSlashes(baseUrl || DEFAULT_PUBLIC_BASE_URL);
  const ogUrl = `${cleanBase}/items/${item.id}`;

  const safeTitle = escapeHtml(ogTitle);
  const safeDescription = escapeHtml(ogDescription);
  const safeUrl = escapeHtml(ogUrl);

  let result = html;
  result = result.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${safeTitle}</title>`);
  result = result.replace(
    /<link\b[^>]*\brel=["']canonical["'][^>]*>/i,
    () => `<link rel="canonical" href="${safeUrl}" />`
  );
  result = result.replace(
    /<meta\b[^>]*\bname=["']description["'][^>]*>/i,
    () => `<meta name="description" content="${safeDescription}" />`
  );
  result = result.replace(
    /<meta\b[^>]*\bproperty=["']og:type["'][^>]*>/i,
    () => `<meta property="og:type" content="article" />`
  );
  result = result.replace(
    /<meta\b[^>]*\bproperty=["']og:url["'][^>]*>/i,
    () => `<meta property="og:url" content="${safeUrl}" />`
  );
  result = result.replace(
    /<meta\b[^>]*\bproperty=["']og:title["'][^>]*>/i,
    () => `<meta property="og:title" content="${safeTitle}" />`
  );
  result = result.replace(
    /<meta\b[^>]*\bproperty=["']og:description["'][^>]*>/i,
    () => `<meta property="og:description" content="${safeDescription}" />`
  );
  result = result.replace(
    /<meta\b[^>]*\bname=["']twitter:title["'][^>]*>/i,
    () => `<meta name="twitter:title" content="${safeTitle}" />`
  );
  result = result.replace(
    /<meta\b[^>]*\bname=["']twitter:description["'][^>]*>/i,
    () => `<meta name="twitter:description" content="${safeDescription}" />`
  );

  return result;
}
