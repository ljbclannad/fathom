import type { StatsSummary } from '../types';

export type FeedCountState =
  | { kind: 'loading' }
  | { kind: 'hidden' }
  | { kind: 'ratio'; current: number; total: number; hasMore: boolean }
  | { kind: 'incl_skipped'; count: number; hasMore: boolean }
  | { kind: 'current_only'; count: number; hasMore: boolean };

export interface ResolveFeedCountParams {
  isLoadingItems: boolean;
  isLoadingStats: boolean;
  hasError: boolean;
  currentCount: number;
  loadedRawCount: number;
  hasNextPage: boolean;
  stats: StatsSummary | undefined;
  pack: string;
  sourceId: number | null;
  includesSkipped: boolean;
}

export function canResultsIncludeSkipped(verdict: string, hideSkip: boolean): boolean {
  const normalizedVerdict = verdict.trim().toLowerCase();
  if (normalizedVerdict === 'skip') {
    return true;
  }
  return (!normalizedVerdict || normalizedVerdict === 'all') && !hideSkip;
}

export function resolveScopeTotal(
  stats: StatsSummary | undefined,
  pack: string,
  sourceId: number | null,
): number | null {
  if (!stats) return null;
  if (sourceId !== null) {
    return stats.bySource.find((s) => s.sourceId === sourceId)?.total ?? null;
  }
  const normalizedPack = pack.trim().toLowerCase();
  if (normalizedPack && normalizedPack !== 'all') {
    return stats.byPack.find((p) => p.packCode.toLowerCase() === normalizedPack)?.total ?? 0;
  }
  return stats.totalItems;
}

export function resolveFeedCountState(params: ResolveFeedCountParams): FeedCountState {
  const {
    isLoadingItems,
    isLoadingStats,
    hasError,
    currentCount,
    loadedRawCount,
    hasNextPage,
    stats,
    pack,
    sourceId,
    includesSkipped,
  } = params;

  if (hasError) {
    return { kind: 'hidden' };
  }

  const scopeTotal = resolveScopeTotal(stats, pack, sourceId);

  // Wait for stats when showing ratio so the UI shows a smooth skeleton instead of flashing "0 / 共 0 条" or shifting format.
  if (isLoadingItems || (isLoadingStats && !includesSkipped && scopeTotal === null)) {
    return { kind: 'loading' };
  }

  if (includesSkipped) {
    if (currentCount === 0) {
      return { kind: 'hidden' };
    }
    return { kind: 'incl_skipped', count: currentCount, hasMore: hasNextPage };
  }

  if (scopeTotal !== null && currentCount <= scopeTotal) {
    if (currentCount === 0 && scopeTotal === 0) {
      return { kind: 'hidden' };
    }
    return {
      kind: 'ratio',
      current: currentCount,
      total: scopeTotal,
      hasMore: hasNextPage && loadedRawCount < scopeTotal,
    };
  }

  if (currentCount === 0) {
    return { kind: 'hidden' };
  }

  return { kind: 'current_only', count: currentCount, hasMore: hasNextPage };
}
