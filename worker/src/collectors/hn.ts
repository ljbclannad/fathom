import type { SourceItem } from '../types';
import { canonicalizeUrl, extractRepoRef, type CollectedSignal } from './github';

const ALGOLIA_BASE = 'https://hn.algolia.com/api/v1/search_by_date';
const ALGOLIA_SEARCH = 'https://hn.algolia.com/api/v1/search';

interface AlgoliaHit {
  objectID?: string;
  title?: string | null;
  url?: string | null;
  author?: string | null;
  points?: number | null;
  num_comments?: number | null;
  story_text?: string | null;
  created_at_i?: number | null;
}

interface AlgoliaResponse {
  hits?: AlgoliaHit[];
}

function parseIntConfig(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number.parseInt(value.trim(), 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function inferRepoType(title: string): string {
  const lower = title.toLowerCase();
  if (lower.includes('skill')) return 'skill';
  if (lower.includes('harness') || lower.includes('mcp')) return 'harness';
  if (lower.includes('agent')) return 'agent';
  return 'repo';
}

export function parseAlgoliaResponse(
  raw: string | AlgoliaResponse,
  defaultContentType = 'article',
  provenance = 'community'
): CollectedSignal[] {
  if (!raw) return [];
  const root: AlgoliaResponse = typeof raw === 'string' ? (JSON.parse(raw) as AlgoliaResponse) : raw;
  if (!root || !Array.isArray(root.hits)) {
    return [];
  }

  const results: CollectedSignal[] = [];
  for (const hit of root.hits) {
    const title = hit.title?.trim() ?? '';
    if (!title) continue;

    const objectId = hit.objectID?.trim() ?? '';
    let url = hit.url?.trim() ?? '';
    if (!url && objectId) {
      url = `https://news.ycombinator.com/item?id=${objectId}`;
    }
    if (!url) continue;

    const canonicalUrl = canonicalizeUrl(url);
    const author = hit.author?.trim() || 'hn';
    const points = Number(hit.points ?? 0);
    const comments = Number(hit.num_comments ?? 0);
    const storyText = hit.story_text?.trim() ?? '';

    const createdAtI = Number(hit.created_at_i ?? 0);
    const publishedAt =
      createdAtI > 0 ? new Date(createdAtI * 1000).toISOString() : new Date().toISOString();

    const metadata: Record<string, unknown> = {
      hn_id: objectId,
      hn_points: points,
      hn_comments: comments,
      hn_discussion_url: `https://news.ycombinator.com/item?id=${objectId}`,
    };

    const contentType = extractRepoRef(canonicalUrl) ? inferRepoType(title) : defaultContentType;
    const summary = storyText || `Hacker News signal (${points} points, ${comments} comments).`;

    results.push({
      canonicalUrl,
      contentType,
      provenance,
      title,
      author,
      rawSummary: summary,
      rawContent: storyText,
      metadata,
      publishedAt,
    });
  }

  return results;
}

export async function collectHackerNews(source: SourceItem): Promise<CollectedSignal[]> {
  const cfg = source.configJson ?? {};
  const tags = String(cfg.tags ?? 'story');
  const minPoints = parseIntConfig(cfg.minPoints, 40);
  const hitsPerPage = Math.min(Math.max(parseIntConfig(cfg.hitsPerPage, 15), 1), 30);
  const defaultContentType = String(cfg.defaultContentType ?? 'article');
  const provenance = String(cfg.provenance ?? 'community');
  const baseEndpoint = cfg.mode === 'search' ? ALGOLIA_SEARCH : ALGOLIA_BASE;

  const url = new URL(baseEndpoint);
  url.searchParams.set('tags', tags);
  url.searchParams.set('numericFilters', `points>=${minPoints}`);
  url.searchParams.set('hitsPerPage', String(hitsPerPage));
  if (source.endpoint && source.endpoint.trim()) {
    url.searchParams.set('query', source.endpoint.trim());
  }

  const response = await fetch(url.toString(), {
    headers: {
      'User-Agent': 'Fathom-Worker',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    throw new Error(`HN Algolia HTTP ${response.status} for query "${source.endpoint}"`);
  }
  const rawJson = await response.text();
  return parseAlgoliaResponse(rawJson, defaultContentType, provenance);
}
