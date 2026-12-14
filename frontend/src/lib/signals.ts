import type { ItemCard } from '../types';

const GITHUB_RELEASE_URL_RE = /github\.com\/([^/\s]+\/[^/\s]+)\/releases(?:\/|$)/i;
const NOISY_SOURCE_PREFIX_RE = /^(?:GitHub Radar|GitHub Topic|Releases|Show HN):\s*/i;
const TRAILING_UPVOTE_THRESHOLD_RE = /\s*\(Upvotes\s*>=\s*\d+\)\s*$/i;
const MIN_ONELINER_LENGTH = 12;

/**
 * Produces a calm, compact source display label for list cards by stripping
 * verbose stream prefixes while preserving the core meaningful name.
 * Full source names remain intact in detail/preview headers.
 */
export function formatShortSourceName(sourceName?: string | null): string {
  const raw = (sourceName || '').trim();
  if (!raw) return '';
  const stripped = raw
    .replace(NOISY_SOURCE_PREFIX_RE, '')
    .replace(TRAILING_UPVOTE_THRESHOLD_RE, '')
    .trim();
  return stripped || raw;
}

/**
 * Formats large engagement counts compactly (e.g. 86406 -> "86.4k", 12000 -> "12k").
 */
export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (abs >= 1_000) {
    return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(Math.round(value));
}

function decodeBasicHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

/**
 * Strips raw Markdown & light HTML formatting into clean, readable plain text
 * suitable for card summaries and compact triage previews.
 */
export function cleanMarkdownToPlainText(raw?: string | null): string {
  if (!raw) return '';
  let text = raw;

  // Remove fenced code block delimiters while keeping short inline context readable
  text = text.replace(/```[^\n]*\n([\s\S]*?)```/g, ' $1 ');
  // Convert markdown images ![alt](url) -> alt
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  // Convert markdown links [label](url) -> label
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  // Strip reference-style link definitions [id]: https://...
  text = text.replace(/^\s*\[[^\]]+\]:\s*\S+.*$/gm, '');
  // Strip HTML tags (common in RSS summaries)
  text = text.replace(/<[^>]+>/g, ' ');
  text = decodeBasicHtmlEntities(text);
  // Strip headings, blockquotes, horizontal rules, list markers
  text = text.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  text = text.replace(/^\s*>\s?/gm, '');
  text = text.replace(/^\s*([-*_])\1{2,}\s*$/gm, ' ');
  text = text.replace(/^\s*[-*+]\s+/gm, '');
  text = text.replace(/^\s*\d+\.\s+/gm, '');
  // Strip inline emphasis, strikethrough, and code backticks
  text = text.replace(/`([^`]+)`/g, '$1');
  text = text.replace(/(\*\*|__|~~)(.*?)\1/g, '$2');
  text = text.replace(/(^|[\s(])([*_])([^*_\n]+)\2(?=[\s).,!?:;]|$)/g, '$1$3');
  // Remove stray markdown symbols left over from partial fragments
  text = text.replace(/[*_`#]{2,}/g, '');
  // Collapse whitespace
  text = text.replace(/\s+/g, ' ').trim();

  return text;
}

function trimWithEllipsis(text: string, maxLen: number): string {
  if (!text || text.length <= maxLen) return text;
  const sliced = text.slice(0, maxLen).trimEnd();
  return `${sliced.replace(/[，,、;；:\s-]+$/, '')}…`;
}

function normalizeForComparison(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .trim();
}

/**
 * Primary compelling summary text for any card/row view.
 * Prefers `item.analysis?.oneLiner`; falls back to cleaned `item.rawSummary`
 * when blank or too short to be informative.
 */
export function getCardSummary(item: ItemCard, maxLen = 220): string {
  const oneLiner = cleanMarkdownToPlainText(item.analysis?.oneLiner);
  if (oneLiner.length >= MIN_ONELINER_LENGTH) {
    return trimWithEllipsis(oneLiner, maxLen);
  }
  const raw = cleanMarkdownToPlainText(item.rawSummary);
  if (raw.length > oneLiner.length) {
    return trimWithEllipsis(raw, maxLen);
  }
  return trimWithEllipsis(oneLiner || raw, maxLen);
}

/**
 * Clean, deduplicated highlights for Cards & Split views.
 */
export function getCardHighlights(item: ItemCard, maxCount = 2): string[] {
  const rawHighlights = item.analysis?.highlights;
  if (!Array.isArray(rawHighlights) || rawHighlights.length === 0) {
    return [];
  }
  const result: string[] = [];
  const seen = new Set<string>();

  for (const entry of rawHighlights) {
    const cleaned = cleanMarkdownToPlainText(entry);
    if (!cleaned) continue;
    const norm = normalizeForComparison(cleaned);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    result.push(cleaned);
    if (result.length >= maxCount) break;
  }

  return result;
}

/**
 * Returns the first highlight that adds distinct context beyond the primary summary
 * (avoids repeating the same sentence directly below the one-liner in Split view).
 */
export function getDistinctTopHighlight(item: ItemCard, summary: string): string | null {
  const candidates = getCardHighlights(item, 3);
  if (candidates.length === 0) return null;

  const normSummary = normalizeForComparison(summary);
  for (const candidate of candidates) {
    const normCandidate = normalizeForComparison(candidate);
    if (!normCandidate) continue;
    if (!normSummary) return candidate;
    if (normSummary.includes(normCandidate) || normCandidate.includes(normSummary)) {
      continue;
    }
    return candidate;
  }
  return null;
}

/**
 * Clean fit-scenario one-liner for Cards view.
 */
export function getCardFitScenario(item: ItemCard, maxLen = 140): string {
  const cleaned = cleanMarkdownToPlainText(item.analysis?.fitScenarios);
  return trimWithEllipsis(cleaned, maxLen);
}

/**
 * Resolves a stable repository grouping key for GitHub Release streams so
 * multiple versions of the same repository can be folded cleanly.
 */
export function getReleaseRepoKey(item: ItemCard): string | null {
  const meta = item.metadata ?? {};
  const repoFullName =
    typeof meta.repo_full_name === 'string' ? meta.repo_full_name.trim().toLowerCase() : '';
  const sourceName = (item.sourceName || '').trim();
  const isReleaseSourceName = /^releases:/i.test(sourceName);
  const urlMatch = (item.canonicalUrl || '').match(GITHUB_RELEASE_URL_RE);
  const isGithubReleaseMeta =
    meta.source_type === 'github_release' ||
    typeof meta.tag_name === 'string' ||
    typeof meta.release_tag === 'string';

  if (repoFullName && (isReleaseSourceName || Boolean(urlMatch) || isGithubReleaseMeta)) {
    return `repo:${repoFullName}`;
  }
  if (urlMatch?.[1]) {
    return `repo:${urlMatch[1].toLowerCase()}`;
  }
  if (isReleaseSourceName || isGithubReleaseMeta) {
    if (item.sourceId !== null) {
      return `source:${item.sourceId}`;
    }
    if (sourceName) {
      return `name:${sourceName.toLowerCase()}`;
    }
  }
  return null;
}

export interface DisplaySignal {
  primary: ItemCard;
  olderReleases: ItemCard[];
  repoKey: string | null;
}

/**
 * Groups consecutive or scattered releases from the same GitHub repository,
 * keeping the highest-ranked (first in current sort order) release as primary
 * and attaching the rest under `olderReleases`.
 */
export function groupSignalItems(items: ItemCard[], groupReleases: boolean): DisplaySignal[] {
  if (!groupReleases) {
    return items.map((item) => ({ primary: item, olderReleases: [], repoKey: null }));
  }

  const groups: DisplaySignal[] = [];
  const byRepoKey = new Map<string, DisplaySignal>();

  for (const item of items) {
    const repoKey = getReleaseRepoKey(item);
    if (!repoKey) {
      groups.push({ primary: item, olderReleases: [], repoKey: null });
      continue;
    }

    const existing = byRepoKey.get(repoKey);
    if (existing) {
      existing.olderReleases.push(item);
    } else {
      const group: DisplaySignal = {
        primary: item,
        olderReleases: [],
        repoKey,
      };
      byRepoKey.set(repoKey, group);
      groups.push(group);
    }
  }

  return groups;
}
