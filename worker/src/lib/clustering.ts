import type { Analysis, ItemCard, ItemDetail, Note, RelatedSignal } from '../types';

export const DEFAULT_PROXIMITY_DAYS = 14;
export const MAX_RELATED_SIGNALS = 8;
export const MAX_BOOSTED_SCORE = 98;
export const MUST_READ_SCORE_THRESHOLD = 80;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const ARXIV_URL_PATTERN =
  /(?:arxiv\.org\/(?:abs|pdf|html)|huggingface\.co\/papers)\/(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?(?:[/?#]|$)/i;
const ARXIV_ID_PATTERN = /^(?:arxiv:)?(\d{4}\.\d{4,5})(?:v\d+)?$/i;
const REPO_FULL_NAME_PATTERN = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;
const GITHUB_REPO_SEGMENT_PATTERN = /^[A-Za-z0-9_.-]+$/;

const NON_REPO_ROOTS = new Set([
  'topics',
  'explore',
  'marketplace',
  'settings',
  'notifications',
  'issues',
  'pulls',
  'search',
  'trending',
  'orgs',
  'sponsors',
  'features',
  'pricing',
  'login',
  'signup',
  'about',
  'collections',
  'events',
  'apps',
  'site',
  'security',
  'customer-stories',
  'enterprise',
  'team',
]);

const TRACKING_PARAMS = new Set(['ref', 'source', 'fbclid', 'gclid', 's']);

function getMetaString(
  metadata: Record<string, unknown> | null | undefined,
  key: string
): string | null {
  if (!metadata) return null;
  const val = metadata[key];
  if (typeof val === 'string' && val.trim().length > 0) {
    return val.trim();
  }
  return null;
}

function firstNonBlank(...values: Array<string | null | undefined>): string | null {
  for (const v of values) {
    if (typeof v === 'string' && v.trim().length > 0) {
      return v.trim();
    }
  }
  return null;
}

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === '/') {
    end--;
  }
  return value.slice(0, end);
}

function stripGitSuffix(repo: string): string {
  return repo.toLowerCase().endsWith('.git') ? repo.slice(0, -4) : repo;
}

function stripWww(host: string): string {
  return host.startsWith('www.') ? host.slice(4) : host;
}

function ensureScheme(raw: string): string {
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

function parseSafeUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function extractArxivIdFromUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  const match = ARXIV_URL_PATTERN.exec(rawUrl.trim());
  return match ? match[1] : null;
}

function extractArxivIdFromRaw(rawId: string | null | undefined): string | null {
  if (!rawId || !rawId.trim()) return null;
  const match = ARXIV_ID_PATTERN.exec(rawId.trim());
  return match ? match[1] : null;
}

function extractGitHubRepo(
  raw: string | null | undefined,
  allowBareFullName: boolean
): string | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = stripTrailingSlashes(raw.trim());
  if (!trimmed) return null;

  if (allowBareFullName && !/^https?:\/\//i.test(trimmed)) {
    const bareMatch = REPO_FULL_NAME_PATTERN.exec(trimmed);
    if (bareMatch) {
      const owner = bareMatch[1];
      const repo = stripGitSuffix(bareMatch[2]);
      if (owner && repo && !NON_REPO_ROOTS.has(owner.toLowerCase())) {
        return `${owner}/${repo}`.toLowerCase();
      }
      return null;
    }
  }

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    const lower = candidate.toLowerCase();
    if (lower.startsWith('github.com/') || lower.startsWith('www.github.com/')) {
      candidate = `https://${candidate}`;
    } else {
      return null;
    }
  }

  const parsed = parseSafeUrl(candidate);
  if (!parsed || !parsed.hostname) return null;
  const host = parsed.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') {
    return null;
  }

  const segments = parsed.pathname.replace(/^\/+/, '').split('/').filter(Boolean);
  if (segments.length < 2) return null;

  const owner = segments[0].trim();
  const repo = stripGitSuffix(segments[1].trim());
  if (!owner || !repo) return null;
  if (!GITHUB_REPO_SEGMENT_PATTERN.test(owner) || !GITHUB_REPO_SEGMENT_PATTERN.test(repo)) {
    return null;
  }
  if (NON_REPO_ROOTS.has(owner.toLowerCase())) {
    return null;
  }
  return `${owner}/${repo}`.toLowerCase();
}

function isDiscussionOnlyUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || !rawUrl.trim()) return false;
  const parsed = parseSafeUrl(ensureScheme(rawUrl.trim()));
  if (!parsed || !parsed.hostname) return false;
  const host = stripWww(parsed.hostname.toLowerCase());
  const path = parsed.pathname || '';
  return (
    (host === 'news.ycombinator.com' && path.startsWith('/item')) ||
    (host === 'lobste.rs' && path.startsWith('/s/'))
  );
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function buildSortedCleanQuery(rawSearch: string): string {
  if (!rawSearch) return '';
  const raw = rawSearch.startsWith('?') ? rawSearch.slice(1) : rawSearch;
  if (!raw) return '';

  const pairs: Array<[string, string]> = [];
  for (const param of raw.split('&')) {
    if (!param) continue;
    const eqIdx = param.indexOf('=');
    const key = eqIdx >= 0 ? param.slice(0, eqIdx) : param;
    const lowerKey = key.toLowerCase();
    if (lowerKey.startsWith('utm_') || TRACKING_PARAMS.has(lowerKey)) {
      continue;
    }
    pairs.push([lowerKey, param]);
  }
  if (pairs.length === 0) return '';

  pairs.sort((a, b) => compareAscii(a[0], b[0]) || compareAscii(a[1], b[1]));
  return pairs.map((p) => p[1]).join('&');
}

function normalizeCanonicalUrlKey(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  const parsed = parseSafeUrl(ensureScheme(rawUrl.trim()));
  if (!parsed || !parsed.hostname) return null;

  const host = stripWww(parsed.hostname.toLowerCase());
  if (!host) return null;

  const portPart =
    parsed.port && parsed.port !== '80' && parsed.port !== '443' ? `:${parsed.port}` : '';
  const cleanPath = stripTrailingSlashes(parsed.pathname || '');
  const sortedQuery = buildSortedCleanQuery(parsed.search || '');

  return sortedQuery
    ? `url:${host}${portPart}${cleanPath}?${sortedQuery}`
    : `url:${host}${portPart}${cleanPath}`;
}

export function extractEventKey(
  canonicalUrl: string | null | undefined,
  metadata?: Record<string, unknown> | null,
  _title?: string | null,
  _rawSummary?: string | null
): string | null {
  const externalUrl = getMetaString(metadata, 'external_url');
  const storyUrl = getMetaString(metadata, 'story_url');
  const arxivUrl = firstNonBlank(
    getMetaString(metadata, 'arxiv_url'),
    getMetaString(metadata, 'arxivUrl')
  );
  const arxivIdMeta = firstNonBlank(
    getMetaString(metadata, 'arxiv_id'),
    getMetaString(metadata, 'arxivId')
  );

  // Priority 1: ArXiv / Hugging Face Paper ID
  const arxivId = firstNonBlank(
    extractArxivIdFromUrl(canonicalUrl),
    extractArxivIdFromUrl(externalUrl),
    extractArxivIdFromUrl(storyUrl),
    extractArxivIdFromUrl(arxivUrl),
    extractArxivIdFromRaw(arxivIdMeta)
  );
  if (arxivId) {
    return `arxiv:${arxivId}`;
  }

  // Priority 2: GitHub Repository Identity
  const repoFullName =
    extractGitHubRepo(getMetaString(metadata, 'repo_full_name'), true) ??
    extractGitHubRepo(canonicalUrl, false) ??
    extractGitHubRepo(externalUrl, false) ??
    extractGitHubRepo(storyUrl, false);
  if (repoFullName) {
    return `repo:${repoFullName}`;
  }

  // Priority 3: Normalized Canonical URL
  let targetUrl = canonicalUrl;
  if (isDiscussionOnlyUrl(canonicalUrl)) {
    const candidateExternal = firstNonBlank(externalUrl, storyUrl);
    if (candidateExternal) {
      targetUrl = candidateExternal;
    }
  }
  return normalizeCanonicalUrlKey(targetUrl);
}

export function extractEventKeyFromCard(
  card: Pick<ItemCard, 'canonicalUrl' | 'metadata' | 'title' | 'rawSummary'>
): string | null {
  return extractEventKey(card.canonicalUrl, card.metadata, card.title, card.rawSummary);
}

export function extractSearchToken(eventKey: string | null | undefined): string | null {
  if (!eventKey || !eventKey.trim()) return null;
  if (eventKey.startsWith('arxiv:')) {
    return eventKey.slice('arxiv:'.length) || null;
  }
  if (eventKey.startsWith('repo:')) {
    return eventKey.slice('repo:'.length) || null;
  }
  if (eventKey.startsWith('url:')) {
    const rest = eventKey.slice('url:'.length);
    const qIdx = rest.indexOf('?');
    const base = qIdx >= 0 ? rest.slice(0, qIdx) : rest;
    return base.trim() ? base : null;
  }
  return null;
}

export function extractBatchSearchToken(eventKey: string | null | undefined): string | null {
  if (!eventKey || !eventKey.trim()) return null;
  // Preserve query ID for HN discussion-only URLs so batch LIKE matching stays selective
  if (eventKey.startsWith('url:news.ycombinator.com/item?')) {
    return eventKey.slice('url:'.length) || null;
  }
  return extractSearchToken(eventKey);
}

export function collectSiblingLikePatterns(
  cards: Array<Pick<ItemCard, 'canonicalUrl' | 'metadata' | 'title' | 'rawSummary' | 'eventKey'>>,
  maxKeys = 60
): string[] {
  if (!cards || cards.length === 0 || maxKeys <= 0) {
    return [];
  }
  const seenKeys = new Set<string>();
  const seenPatterns = new Set<string>();
  const patterns: string[] = [];

  for (const card of cards) {
    if (seenKeys.size >= maxKeys) {
      break;
    }
    const eventKey = card.eventKey ?? extractEventKeyFromCard(card);
    if (!eventKey || seenKeys.has(eventKey)) {
      continue;
    }
    seenKeys.add(eventKey);
    const token = extractBatchSearchToken(eventKey);
    const pattern = toSqlLikePattern(token);
    if (pattern && !seenPatterns.has(pattern)) {
      seenPatterns.add(pattern);
      patterns.push(pattern);
    }
  }
  return patterns;
}

export function toSqlLikePattern(token: string | null | undefined): string | null {
  if (!token || !token.trim()) return null;
  const escaped = token
    .replace(/\\/g, '\\\\')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_');
  return `%${escaped}%`;
}

function isSkipAnalysis(analysis: Analysis | null | undefined): boolean {
  return Boolean(analysis?.verdict && analysis.verdict.trim().toLowerCase() === 'skip');
}

function hasBilingual(card: Pick<ItemCard, 'titleZh' | 'summaryZh'>): boolean {
  return Boolean(card.titleZh && card.titleZh.trim() && card.summaryZh && card.summaryZh.trim());
}

function extractNonNegativeInt(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.trunc(raw));
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Number.parseInt(raw.trim(), 10);
    if (Number.isFinite(parsed)) {
      return Math.max(0, parsed);
    }
  }
  return 0;
}

function extractStars(metadata: Record<string, unknown> | null | undefined): number {
  if (!metadata) return 0;
  return Math.max(
    extractNonNegativeInt(metadata.stars),
    extractNonNegativeInt(metadata.stargazers_count)
  );
}

export function computeTractionRank(
  metadata: Record<string, unknown> | null | undefined
): number {
  if (!metadata) return 0;
  const stars = extractStars(metadata);
  const points = Math.max(
    extractNonNegativeInt(metadata.points),
    extractNonNegativeInt(metadata.hn_points),
    extractNonNegativeInt(metadata.upvotes)
  );
  return Math.max(stars, points * 20);
}

function provenanceRank(card: Pick<ItemCard, 'provenance' | 'metadata'>): number {
  const metaSourceType = getMetaString(card.metadata, 'source_type');
  if (metaSourceType && metaSourceType.toLowerCase() === 'hf_papers') {
    return 4;
  }
  const prov = (card.provenance ?? '').trim().toLowerCase();
  switch (prov) {
    case 'official':
    case 'lab_blog':
      return 5;
    case 'github_radar':
    case 'hf_papers':
      return 4;
    case 'engineering_blog':
      return 3;
    case 'show_hn':
    case 'lobsters':
    case 'community':
      return 2;
    default:
      return 1;
  }
}

function sourceIdentity(sourceId: number | null | undefined, sourceName: string | null | undefined): string {
  if (typeof sourceId === 'number' && Number.isFinite(sourceId)) {
    return `id:${sourceId}`;
  }
  if (typeof sourceName === 'string' && sourceName.trim()) {
    return `name:${sourceName.trim().toLowerCase()}`;
  }
  return 'manual';
}

function effectiveTimestampMs(
  publishedAt: string | null | undefined,
  fetchedAt: string | null | undefined
): number | null {
  const raw = publishedAt || fetchedAt;
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? null : ms;
}

function withinProximity(
  anchorMs: number | null,
  otherMs: number | null,
  proximityMs: number
): boolean {
  if (anchorMs === null || otherMs === null || !Number.isFinite(proximityMs)) {
    return true;
  }
  return Math.abs(anchorMs - otherMs) <= proximityMs;
}

function comparePrimaryCandidate(a: ItemCard, b: ItemCard): number {
  // 1. Non-skip before skip
  const skipA = isSkipAnalysis(a.analysis) ? 1 : 0;
  const skipB = isSkipAnalysis(b.analysis) ? 1 : 0;
  if (skipA !== skipB) return skipA - skipB;

  // 2. Highest base score
  const scoreA = typeof a.analysis?.score === 'number' ? a.analysis.score : -1;
  const scoreB = typeof b.analysis?.score === 'number' ? b.analysis.score : -1;
  if (scoreB !== scoreA) return scoreB - scoreA;

  // 3. Bilingual completeness when scores tie
  const biA = hasBilingual(a) ? 1 : 0;
  const biB = hasBilingual(b) ? 1 : 0;
  if (biB !== biA) return biB - biA;

  // 4. Highest stars
  const starsDiff = extractStars(b.metadata) - extractStars(a.metadata);
  if (starsDiff !== 0) return starsDiff;

  // 5. Richest provenance
  const provDiff = provenanceRank(b) - provenanceRank(a);
  if (provDiff !== 0) return provDiff;

  // 6. Newest publishedAt (fallback fetchedAt)
  const tsA = effectiveTimestampMs(a.publishedAt, a.fetchedAt) ?? Number.NEGATIVE_INFINITY;
  const tsB = effectiveTimestampMs(b.publishedAt, b.fetchedAt) ?? Number.NEGATIVE_INFINITY;
  if (tsB !== tsA) return tsB - tsA;

  // 7. Highest id
  return b.id - a.id;
}

function compareRelatedSignal(a: ItemCard, b: ItemCard): number {
  const scoreA = typeof a.analysis?.score === 'number' ? a.analysis.score : -1;
  const scoreB = typeof b.analysis?.score === 'number' ? b.analysis.score : -1;
  if (scoreB !== scoreA) return scoreB - scoreA;

  const tsA = effectiveTimestampMs(a.publishedAt, a.fetchedAt) ?? Number.NEGATIVE_INFINITY;
  const tsB = effectiveTimestampMs(b.publishedAt, b.fetchedAt) ?? Number.NEGATIVE_INFINITY;
  if (tsB !== tsA) return tsB - tsA;

  return b.id - a.id;
}

export function computeResonanceBoost(
  resonanceCount: number,
  analysis: Analysis | null | undefined
): number {
  if (!analysis || typeof analysis.score !== 'number' || !Number.isFinite(analysis.score) || isSkipAnalysis(analysis)) {
    return 0;
  }
  if (resonanceCount >= 3) return 6;
  if (resonanceCount === 2) return 3;
  return 0;
}

export function applyResonanceBoost(
  analysis: Analysis | null,
  resonanceBoost: number
): Analysis | null {
  if (
    !analysis ||
    typeof analysis.score !== 'number' ||
    !Number.isFinite(analysis.score) ||
    resonanceBoost <= 0 ||
    isSkipAnalysis(analysis)
  ) {
    return analysis;
  }
  const baseScore = analysis.score;
  const effectiveScore =
    baseScore > MAX_BOOSTED_SCORE
      ? baseScore
      : Math.min(MAX_BOOSTED_SCORE, baseScore + resonanceBoost);
  const effectiveVerdict =
    effectiveScore >= MUST_READ_SCORE_THRESHOLD ? 'must_read' : analysis.verdict;
  return {
    ...analysis,
    score: effectiveScore,
    verdict: effectiveVerdict,
  };
}

function buildRelatedSignals(
  primarySourceIdentity: string,
  siblings: ItemCard[]
): RelatedSignal[] {
  if (siblings.length === 0) return [];
  const sorted = [...siblings].sort(compareRelatedSignal);

  const prioritized: ItemCard[] = [];
  const seenSources = new Set<string>([primarySourceIdentity]);
  const selectedIds = new Set<number>();

  // Pass 1: distinct sources (excluding primary's source) first
  for (const sibling of sorted) {
    if (prioritized.length >= MAX_RELATED_SIGNALS) break;
    const srcKey = sourceIdentity(sibling.sourceId, sibling.sourceName);
    if (!seenSources.has(srcKey)) {
      seenSources.add(srcKey);
      prioritized.push(sibling);
      selectedIds.add(sibling.id);
    }
  }

  // Pass 2: remaining siblings in score DESC, publishedAt DESC order up to cap
  for (const sibling of sorted) {
    if (prioritized.length >= MAX_RELATED_SIGNALS) break;
    if (selectedIds.has(sibling.id)) continue;
    prioritized.push(sibling);
    selectedIds.add(sibling.id);
  }

  return prioritized.map((s) => ({
    id: s.id,
    sourceId: s.sourceId,
    sourceName: s.sourceName,
    provenance: s.provenance,
    title: s.title,
    titleZh: s.titleZh,
    canonicalUrl: s.canonicalUrl,
    publishedAt: s.publishedAt || s.fetchedAt,
    score: typeof s.analysis?.score === 'number' ? s.analysis.score : null,
  }));
}

function buildClusteredCard(
  primary: ItemCard,
  clusterMembers: ItemCard[],
  eventKey: string
): ItemCard {
  const distinctSources = new Set<string>();
  const siblings: ItemCard[] = [];
  let anySiblingBookmarked = Boolean(primary.note?.isBookmarked);

  for (const member of clusterMembers) {
    distinctSources.add(sourceIdentity(member.sourceId, member.sourceName));
    if (member.id !== primary.id) {
      siblings.push(member);
      if (member.note?.isBookmarked) {
        anySiblingBookmarked = true;
      }
    }
  }

  const resonanceCount = Math.max(1, distinctSources.size);
  const resonanceBoost = computeResonanceBoost(resonanceCount, primary.analysis);
  const boostedAnalysis = applyResonanceBoost(primary.analysis, resonanceBoost);
  const primarySourceId = sourceIdentity(primary.sourceId, primary.sourceName);
  const relatedSignals = buildRelatedSignals(primarySourceId, siblings);

  const effectiveNote: Note =
    primary.note && !primary.note.isBookmarked && anySiblingBookmarked
      ? { ...primary.note, isBookmarked: true }
      : primary.note;

  return {
    ...primary,
    analysis: boostedAnalysis,
    note: effectiveNote,
    eventKey,
    resonanceCount,
    resonanceBoost,
    relatedSignals,
  };
}

export function clusterItems(
  candidates: ItemCard[],
  proximityDays = DEFAULT_PROXIMITY_DAYS
): ItemCard[] {
  return clusterItemsWithSiblings(candidates, [], proximityDays);
}

export function clusterItemsWithSiblings(
  candidates: ItemCard[],
  externalSiblings: ItemCard[] = [],
  proximityDays = DEFAULT_PROXIMITY_DAYS
): ItemCard[] {
  if (!candidates || candidates.length === 0) return [];
  const proximityMs = proximityDays > 0 ? proximityDays * MS_PER_DAY : Number.POSITIVE_INFINITY;

  const groupedByKey = new Map<string, ItemCard[]>();
  const unkeyed: ItemCard[] = [];

  for (const card of candidates) {
    const key = extractEventKeyFromCard(card);
    if (!key) {
      unkeyed.push({
        ...card,
        eventKey: null,
        resonanceCount: 1,
        resonanceBoost: 0,
        relatedSignals: [],
      });
    } else {
      const bucket = groupedByKey.get(key);
      if (bucket) {
        bucket.push(card);
      } else {
        groupedByKey.set(key, [card]);
      }
    }
  }

  const siblingsByKey = new Map<string, ItemCard[]>();
  if (externalSiblings && externalSiblings.length > 0 && groupedByKey.size > 0) {
    for (const sibling of externalSiblings) {
      if (!sibling) continue;
      const sibKey = extractEventKeyFromCard(sibling);
      if (!sibKey || !groupedByKey.has(sibKey)) {
        continue;
      }
      const bucket = siblingsByKey.get(sibKey);
      if (bucket) {
        bucket.push(sibling);
      } else {
        siblingsByKey.set(sibKey, [sibling]);
      }
    }
  }

  const result: ItemCard[] = [...unkeyed];

  for (const [eventKey, bucket] of groupedByKey.entries()) {
    const sorted = [...bucket].sort(comparePrimaryCandidate);
    const keySiblings = siblingsByKey.get(eventKey) ?? [];
    let remaining = sorted;

    while (remaining.length > 0) {
      const primary = remaining[0];
      const anchorMs = effectiveTimestampMs(primary.publishedAt, primary.fetchedAt);
      const members: ItemCard[] = [primary];
      const seenIds = new Set<number>([primary.id]);
      const nextRemaining: ItemCard[] = [];

      for (let i = 1; i < remaining.length; i++) {
        const other = remaining[i];
        const otherMs = effectiveTimestampMs(other.publishedAt, other.fetchedAt);
        if (withinProximity(anchorMs, otherMs, proximityMs)) {
          members.push(other);
          seenIds.add(other.id);
        } else {
          nextRemaining.push(other);
        }
      }

      // Enrich primary cluster with eligible 14-day cross-source siblings without resurrecting them as primaries
      for (const sibling of keySiblings) {
        if (seenIds.has(sibling.id)) {
          continue;
        }
        const sibMs = effectiveTimestampMs(sibling.publishedAt, sibling.fetchedAt);
        if (!withinProximity(anchorMs, sibMs, proximityMs)) {
          continue;
        }
        members.push(sibling);
        seenIds.add(sibling.id);
      }

      result.push(buildClusteredCard(primary, members, eventKey));
      remaining = nextRemaining;
    }
  }

  return result;
}

export function enrichItemDetail(
  target: ItemDetail,
  candidateSiblings: ItemCard[],
  proximityDays = DEFAULT_PROXIMITY_DAYS
): ItemDetail {
  const eventKey = extractEventKeyFromCard(target);
  if (!eventKey) {
    return {
      ...target,
      eventKey: null,
      resonanceCount: 1,
      resonanceBoost: 0,
      relatedSignals: [],
    };
  }

  const proximityMs = proximityDays > 0 ? proximityDays * MS_PER_DAY : Number.POSITIVE_INFINITY;
  const anchorMs = effectiveTimestampMs(target.publishedAt, target.fetchedAt);

  const matchedSiblings: ItemCard[] = [];
  for (const candidate of candidateSiblings) {
    if (!candidate || candidate.id === target.id) continue;
    const candKey = extractEventKeyFromCard(candidate);
    if (candKey !== eventKey) continue;
    const candMs = effectiveTimestampMs(candidate.publishedAt, candidate.fetchedAt);
    if (!withinProximity(anchorMs, candMs, proximityMs)) continue;
    matchedSiblings.push(candidate);
  }

  if (matchedSiblings.length === 0) {
    return {
      ...target,
      eventKey,
      resonanceCount: 1,
      resonanceBoost: 0,
      relatedSignals: [],
    };
  }

  const distinctSources = new Set<string>([sourceIdentity(target.sourceId, target.sourceName)]);
  for (const sibling of matchedSiblings) {
    distinctSources.add(sourceIdentity(sibling.sourceId, sibling.sourceName));
  }

  const resonanceCount = Math.max(1, distinctSources.size);
  const resonanceBoost = computeResonanceBoost(resonanceCount, target.analysis);
  const boostedAnalysis = applyResonanceBoost(target.analysis, resonanceBoost);
  const targetSourceId = sourceIdentity(target.sourceId, target.sourceName);
  const relatedSignals = buildRelatedSignals(targetSourceId, matchedSiblings);

  return {
    ...target,
    analysis: boostedAnalysis,
    eventKey,
    resonanceCount,
    resonanceBoost,
    relatedSignals,
  };
}

export function sortItemCards(cards: ItemCard[], sortMode: 'score' | 'latest'): ItemCard[] {
  const copy = [...cards];
  copy.sort((a, b) => {
    const scoreA = typeof a.analysis?.score === 'number' ? a.analysis.score : 0;
    const scoreB = typeof b.analysis?.score === 'number' ? b.analysis.score : 0;
    const tsA = effectiveTimestampMs(a.publishedAt, a.fetchedAt) ?? Number.NEGATIVE_INFINITY;
    const tsB = effectiveTimestampMs(b.publishedAt, b.fetchedAt) ?? Number.NEGATIVE_INFINITY;
    if (sortMode === 'latest') {
      return tsB - tsA || scoreB - scoreA || b.id - a.id;
    }
    const resA = typeof a.resonanceCount === 'number' ? a.resonanceCount : 1;
    const resB = typeof b.resonanceCount === 'number' ? b.resonanceCount : 1;
    const tractionA = computeTractionRank(a.metadata);
    const tractionB = computeTractionRank(b.metadata);
    return (
      scoreB - scoreA ||
      resB - resA ||
      tractionB - tractionA ||
      tsB - tsA ||
      b.id - a.id
    );
  });
  return copy;
}
