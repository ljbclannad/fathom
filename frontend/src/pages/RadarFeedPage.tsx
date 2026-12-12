import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownWideNarrow,
  ArrowUp,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  ExternalLink,
  EyeOff,
  Flame,
  Hash,
  Languages,
  Layers,
  Loader2,
  Newspaper,
  RefreshCw,
  Rss,
  Search,
  SlidersHorizontal,
  Star,
  X,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { copyTextToClipboard } from '../lib/clipboard';
import { useI18n } from '../lib/i18n';
import {
  formatDateTime,
  formatMonthDay,
  formatRelativeDate,
  formatShortDate,
} from '../lib/packs';
import {
  getCardFitScenario,
  getCardHighlights,
  getCardSummary,
  getDistinctTopHighlight,
  groupSignalItems,
  type DisplaySignal,
} from '../lib/signals';
import { useWorkbench } from '../lib/workbench';
import type { ItemCard } from '../types';
import {
  ContentTypeBadge,
  ProvenanceBadge,
  ScoreDial,
  SecurityBadge,
  VerdictBadge,
} from '../components/Badges';
import { FathomMascot } from '../components/FathomMascot';
import { SplitPreviewPane } from '../components/SplitPreviewPane';

const PULSE_COLLAPSED_KEY = 'fathom_pulse_collapsed';
const HIDE_SKIP_STORAGE_KEY = 'fathom_hide_skip';
const GROUP_RELEASES_STORAGE_KEY = 'fathom_group_releases';
const FEED_DAYS_STORAGE_KEY = 'fathom_feed_days_v2';
const PAGE_SIZE = 40;

type TimeWindow = 'all' | '1' | '3' | '7' | '30';

const DEFAULT_TIME_WINDOW: TimeWindow = '1';

function parseTimeWindow(value: string | null): TimeWindow | null {
  if (value === 'all' || value === '1' || value === '3' || value === '7' || value === '30') {
    return value;
  }
  return null;
}

function loadSavedTimeWindow(): TimeWindow {
  try {
    return parseTimeWindow(localStorage.getItem(FEED_DAYS_STORAGE_KEY)) ?? DEFAULT_TIME_WINDOW;
  } catch {
    return DEFAULT_TIME_WINDOW;
  }
}

const TIME_WINDOWS: Array<{
  value: '1' | '3' | '7' | 'all';
  labelKey: 'feed.time24h' | 'feed.time3d' | 'feed.time7d' | 'feed.timeAll';
}> = [
  { value: '1', labelKey: 'feed.time24h' },
  { value: '3', labelKey: 'feed.time3d' },
  { value: '7', labelKey: 'feed.time7d' },
  { value: 'all', labelKey: 'feed.timeAll' },
];

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (target.isContentEditable) return true;
  return false;
}

function getScoreTone(score: number): string {
  if (score >= 80) return 'border-sem-green/30 bg-sem-green/[0.08] text-sem-green';
  if (score >= 55) return 'border-sem-amber/30 bg-sem-amber/[0.08] text-sem-amber';
  return 'border-sem-red/30 bg-sem-red/[0.08] text-sem-red';
}

const CONTENT_TYPES = ['skill', 'harness', 'agent', 'repo', 'article'] as const;
const VERDICTS = ['must_read', 'skim', 'skip'] as const;
const RISKS = ['low', 'medium', 'high'] as const;

export function RadarFeedPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { isAuthenticated, isAdmin, requireAuth, requireAdmin, loginModalOpen } = useAuth();
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();
  const {
    viewMode,
    unreadOnly,
    setUnreadOnly,
    search,
    setSearch,
    searchInputRef,
    ingestOpen,
    triggerFetchNow,
    isFetchingNow,
    setBannerMessage,
  } = useWorkbench();

  const packParam = searchParams.get('pack') || 'all';
  const sourceIdRaw = searchParams.get('sourceId');
  const parsedSourceId = sourceIdRaw ? Number(sourceIdRaw) : null;
  const sourceId = parsedSourceId !== null && !Number.isNaN(parsedSourceId) ? parsedSourceId : null;
  const pack = sourceId !== null ? 'all' : packParam;
  const verdict = searchParams.get('verdict') || 'all';
  const activeTag = (searchParams.get('tag') || '').trim();
  const [savedDays, setSavedDays] = useState<TimeWindow>(loadSavedTimeWindow);
  const urlDays = parseTimeWindow(searchParams.get('days'));
  const days: TimeWindow = urlDays ?? savedDays;
  const sort: 'score' | 'latest' = searchParams.get('sort') === 'latest' ? 'latest' : 'score';

  const [contentType, setContentType] = useState('all');
  const [riskLevel, setRiskLevel] = useState('all');
  const [hideSkip, setHideSkip] = useState<boolean>(() => {
    try {
      return localStorage.getItem(HIDE_SKIP_STORAGE_KEY) !== 'false';
    } catch {
      return true;
    }
  });
  const [groupReleases, setGroupReleases] = useState<boolean>(() => {
    try {
      return localStorage.getItem(GROUP_RELEASES_STORAGE_KEY) !== 'false';
    } catch {
      return true;
    }
  });
  const [pulseCollapsed, setPulseCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(PULSE_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [previewOverrideId, setPreviewOverrideId] = useState<number | null>(null);
  const [expandedReleaseIds, setExpandedReleaseIds] = useState<Set<number>>(() => new Set());
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [rssCopied, setRssCopied] = useState(false);
  const rssCopyTimerRef = useRef<number | null>(null);

  const itemRefs = useRef<Map<number, HTMLElement>>(new Map());

  useEffect(() => {
    return () => {
      if (rssCopyTimerRef.current !== null) {
        window.clearTimeout(rssCopyTimerRef.current);
      }
    };
  }, []);

  const handleCopyCuratedRss = async () => {
    const url = api.curatedFeedUrl(pack);
    const ok = await copyTextToClipboard(url);
    if (!ok) return;
    setRssCopied(true);
    setBannerMessage(t('rss.curatedCopiedNotice', { url }));
    if (rssCopyTimerRef.current !== null) {
      window.clearTimeout(rssCopyTimerRef.current);
    }
    rssCopyTimerRef.current = window.setTimeout(() => {
      setRssCopied(false);
      rssCopyTimerRef.current = null;
    }, 2000);
  };

  useEffect(() => {
    try {
      localStorage.setItem(HIDE_SKIP_STORAGE_KEY, String(hideSkip));
    } catch {
      // ignore
    }
  }, [hideSkip]);

  useEffect(() => {
    try {
      localStorage.setItem(GROUP_RELEASES_STORAGE_KEY, String(groupReleases));
    } catch {
      // ignore
    }
  }, [groupReleases]);

  useEffect(() => {
    try {
      localStorage.setItem(PULSE_COLLAPSED_KEY, String(pulseCollapsed));
    } catch {
      // ignore
    }
  }, [pulseCollapsed]);

  const effectiveExcludeSkip = hideSkip && verdict !== 'skip';

  const { data: stats } = useQuery({
    queryKey: ['stats'],
    queryFn: api.getStatsSummary,
    staleTime: 15_000,
    retry: 1,
  });

  const { data: trendingTags = [] } = useQuery({
    queryKey: ['stats', 'tags', 7, 10],
    queryFn: () => api.getTrendingTags({ days: 7, limit: 10 }),
    staleTime: 60_000,
    retry: 1,
  });

  // Top must-read item for the Compact Signal Pulse Strip
  const { data: featuredCandidates = [] } = useQuery({
    queryKey: ['items', 'hero-featured'],
    queryFn: () => api.listItems({ verdict: 'must_read', limit: 10, offset: 0 }),
    staleTime: 30_000,
    retry: 1,
  });

  const {
    data: pagesData,
    isLoading,
    error,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useInfiniteQuery({
    queryKey: [
      'items',
      {
        pack,
        sourceId,
        contentType,
        verdict,
        riskLevel,
        unreadOnly,
        days,
        excludeSkip: effectiveExcludeSkip,
        tag: activeTag,
        search,
        sort,
      },
    ],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api.listItems({
        pack,
        sourceId,
        contentType,
        verdict,
        riskLevel,
        unreadOnly,
        days: days === 'all' ? undefined : days,
        excludeSkip: effectiveExcludeSkip,
        tag: activeTag || undefined,
        q: search,
        sort,
        limit: PAGE_SIZE,
        offset: pageParam,
      }),
    getNextPageParam: (lastPage, allPages) => {
      if (lastPage.length < PAGE_SIZE) return undefined;
      return allPages.reduce((sum, page) => sum + page.length, 0);
    },
  });

  const items = useMemo<ItemCard[]>(() => {
    const pages = pagesData?.pages ?? [];
    const seen = new Set<number>();
    const flattened: ItemCard[] = [];
    for (const page of pages) {
      for (const item of page) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          flattened.push(item);
        }
      }
    }
    return flattened;
  }, [pagesData]);

  const displaySignals = useMemo<DisplaySignal[]>(
    () => groupSignalItems(items, groupReleases),
    [items, groupReleases]
  );

  const featuredItem = useMemo<ItemCard | null>(() => {
    const unreadMustRead = featuredCandidates.find((i) => !i.note.isRead);
    if (unreadMustRead) return unreadMustRead;
    if (featuredCandidates.length > 0) return featuredCandidates[0];
    return items[0] ?? null;
  }, [featuredCandidates, items]);

  // Clamp selection cleanly when list or filters change; default to 0 in split mode so right pane is alive
  useEffect(() => {
    setSelectedIndex((prev) => {
      if (displaySignals.length === 0) return -1;
      if (prev < 0) return viewMode === 'split' ? 0 : -1;
      if (prev >= displaySignals.length) return displaySignals.length - 1;
      return prev;
    });
  }, [
    displaySignals.length,
    viewMode,
    pack,
    sourceId,
    unreadOnly,
    contentType,
    verdict,
    riskLevel,
    days,
    effectiveExcludeSkip,
    activeTag,
    search,
    sort,
  ]);

  // Reset to first item & collapse expanded release drawers when switching scope
  useEffect(() => {
    setSelectedIndex(viewMode === 'split' ? 0 : -1);
    setPreviewOverrideId(null);
    setExpandedReleaseIds(new Set());
  }, [
    pack,
    sourceId,
    contentType,
    verdict,
    riskLevel,
    unreadOnly,
    days,
    effectiveExcludeSkip,
    activeTag,
    sort,
    groupReleases,
    viewMode,
  ]);

  // Keep keyboard-selected row scrolled into view
  useEffect(() => {
    if (selectedIndex < 0 || selectedIndex >= displaySignals.length) return;
    const item = displaySignals[selectedIndex].primary;
    const el = itemRefs.current.get(item.id);
    if (el) {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [selectedIndex, displaySignals]);

  const toggleNoteMutation = useMutation({
    mutationFn: ({
      id,
      isBookmarked,
      isRead,
    }: {
      id: number;
      isBookmarked?: boolean;
      isRead?: boolean;
    }) => api.updateNote(id, { isBookmarked, isRead }),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['item', String(vars.id)] });
      void queryClient.invalidateQueries({ queryKey: ['library'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
    },
  });

  const reanalyzeBatchMutation = useMutation({
    mutationFn: () => api.reanalyzeBatch({ limit: 8, minScore: 50, onlyNonChinese: true }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
      void queryClient.invalidateQueries({ queryKey: ['item'] });
      if (res.updated === 0 && res.remaining === 0) {
        setBannerMessage(t('admin.reanalyzeBatchEmpty'));
      } else if (res.remaining > 0) {
        setBannerMessage(
          t('admin.reanalyzeBatchProgress', {
            updated: res.updated,
            remaining: res.remaining,
          })
        );
      } else {
        setBannerMessage(t('admin.reanalyzeBatchDone', { updated: res.updated }));
      }
    },
    onError: (err) => {
      setBannerMessage(err instanceof ApiError ? err.message : t('admin.reanalyzeBatchError'));
    },
  });

  const handleToggleBookmark = (item: ItemCard) => {
    if (!isAuthenticated) return;
    requireAuth(() =>
      toggleNoteMutation.mutate({
        id: item.id,
        isBookmarked: !item.note.isBookmarked,
      })
    );
  };

  const handleToggleRead = (item: ItemCard) => {
    if (!isAuthenticated) return;
    requireAuth(() =>
      toggleNoteMutation.mutate({
        id: item.id,
        isRead: !item.note.isRead,
      })
    );
  };

  const toggleExpandedReleases = (primaryId: number) => {
    setExpandedReleaseIds((prev) => {
      const next = new Set(prev);
      if (next.has(primaryId)) {
        next.delete(primaryId);
      } else {
        next.add(primaryId);
      }
      return next;
    });
  };

  // Keyboard shortcuts handler (j/k/o/Enter/m/b///Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (loginModalOpen || ingestOpen) return;

      if (e.key === 'Escape') {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        return;
      }

      if (isTypingTarget(e.target)) return;

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (displaySignals.length === 0) return;

      if (e.key === 'j') {
        e.preventDefault();
        setPreviewOverrideId(null);
        setSelectedIndex((prev) =>
          prev < 0 ? 0 : Math.min(prev + 1, displaySignals.length - 1)
        );
        return;
      }

      if (e.key === 'k') {
        e.preventDefault();
        setPreviewOverrideId(null);
        setSelectedIndex((prev) => (prev <= 0 ? 0 : prev - 1));
        return;
      }

      const activeItem =
        (previewOverrideId !== null ? items.find((i) => i.id === previewOverrideId) : null) ??
        (selectedIndex >= 0 && selectedIndex < displaySignals.length
          ? displaySignals[selectedIndex].primary
          : null);
      if (!activeItem) return;

      if (e.key === 'o' || e.key === 'Enter') {
        e.preventDefault();
        navigate(`/items/${activeItem.id}`);
        return;
      }

      if (e.key === 'm') {
        if (!isAuthenticated) return;
        e.preventDefault();
        requireAuth(() =>
          toggleNoteMutation.mutate({
            id: activeItem.id,
            isRead: !activeItem.note.isRead,
          })
        );
        return;
      }

      if (e.key === 'b') {
        if (!isAuthenticated) return;
        e.preventDefault();
        requireAuth(() =>
          toggleNoteMutation.mutate({
            id: activeItem.id,
            isBookmarked: !activeItem.note.isBookmarked,
          })
        );
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    displaySignals,
    items,
    selectedIndex,
    previewOverrideId,
    navigate,
    isAuthenticated,
    requireAuth,
    toggleNoteMutation,
    loginModalOpen,
    ingestOpen,
    searchInputRef,
  ]);

  const setVerdictFilter = (next: string) => {
    const params = new URLSearchParams(searchParams);
    if (next === 'all') {
      params.delete('verdict');
    } else {
      params.set('verdict', next);
    }
    setSearchParams(params);
  };

  const setTagFilter = (nextTag: string) => {
    const normalized = nextTag.trim();
    const params = new URLSearchParams(searchParams);
    if (!normalized || normalized.toLowerCase() === activeTag.toLowerCase()) {
      params.delete('tag');
    } else {
      params.set('tag', normalized);
    }
    setSearchParams(params);
  };

  const setSortOrder = (next: 'score' | 'latest') => {
    const params = new URLSearchParams(searchParams);
    if (next === 'score') {
      params.delete('sort');
    } else {
      params.set('sort', next);
    }
    setSearchParams(params);
  };

  const setTimeWindow = (next: TimeWindow) => {
    setSavedDays(next);
    try {
      localStorage.setItem(FEED_DAYS_STORAGE_KEY, next);
    } catch {
      // ignore
    }
    const params = new URLSearchParams(searchParams);
    if (next === DEFAULT_TIME_WINDOW) {
      params.delete('days');
    } else {
      params.set('days', next);
    }
    setSearchParams(params);
  };

  const handleToggleHideSkip = () => {
    if (verdict === 'skip') {
      setHideSkip(true);
      setVerdictFilter('all');
      return;
    }
    setHideSkip((prev) => !prev);
  };

  const hasActiveFilters =
    contentType !== 'all' ||
    verdict !== 'all' ||
    riskLevel !== 'all' ||
    days !== 'all' ||
    activeTag.length > 0 ||
    unreadOnly ||
    search.trim().length > 0;

  const activeSecondaryFilterCount =
    (contentType !== 'all' ? 1 : 0) +
    (verdict !== 'all' ? 1 : 0) +
    (riskLevel !== 'all' ? 1 : 0) +
    (!hideSkip && verdict !== 'skip' ? 1 : 0) +
    (!groupReleases ? 1 : 0);

  const resetFilters = () => {
    setContentType('all');
    setRiskLevel('all');
    setUnreadOnly(false);
    setSearch('');
    const params = new URLSearchParams(searchParams);
    params.delete('verdict');
    params.set('days', 'all');
    params.delete('tag');
    setSearchParams(params);
  };

  const registerItemRef = (id: number, el: HTMLElement | null) => {
    if (el) {
      itemRefs.current.set(id, el);
    } else {
      itemRefs.current.delete(id);
    }
  };

  const unreadCount = stats?.unreadItems ?? 0;
  const mustReadUnread = stats?.mustReadUnread ?? 0;
  const todayItems = stats?.todayItems ?? 0;

  const selectedItem: ItemCard | null = useMemo(() => {
    if (previewOverrideId !== null) {
      const override = items.find((i) => i.id === previewOverrideId);
      if (override) return override;
    }
    if (selectedIndex >= 0 && selectedIndex < displaySignals.length) {
      return displaySignals[selectedIndex].primary;
    }
    return displaySignals[0]?.primary ?? null;
  }, [previewOverrideId, items, selectedIndex, displaySignals]);

  const activeTagInTrending = useMemo(
    () =>
      Boolean(activeTag) &&
      trendingTags.some((entry) => entry.tag.toLowerCase() === activeTag.toLowerCase()),
    [activeTag, trendingTags]
  );

  const isSplitMode = viewMode === 'split';
  const foldedCount = items.length - displaySignals.length;

  // Shared Compact Collapsible Signal Pulse Strip
  const pulseStrip = (
    <section
      className={`border-b border-line bg-rail ${
        isSplitMode ? 'shrink-0 px-4 py-2' : 'rounded-card border bg-rail px-4 py-2.5'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {/* Left: Crisp tabular-nums counters */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <div className="inline-flex items-center gap-1.5">
            <span className="text-muted">{t('hero.todayLabel')}</span>
            <span className="font-mono font-semibold tabular-nums text-ink">{todayItems}</span>
          </div>
          {isAuthenticated && (
            <>
              <span className="h-3 w-px bg-line" aria-hidden="true" />
              <button
                type="button"
                onClick={() => setUnreadOnly(true)}
                className="inline-flex items-center gap-1.5 transition-opacity hover:opacity-80"
              >
                <span className="text-muted">{t('hero.unreadLabel')}</span>
                <span className="font-mono font-semibold tabular-nums text-ink">{unreadCount}</span>
              </button>
            </>
          )}
          <span className="h-3 w-px bg-line" aria-hidden="true" />
          <button
            type="button"
            onClick={() => {
              setVerdictFilter('must_read');
              if (isAuthenticated && mustReadUnread > 0) setUnreadOnly(true);
            }}
            className="inline-flex items-center gap-1.5 transition-opacity hover:opacity-80"
          >
            <span className="text-muted">{t('hero.mustReadLabel')}</span>
            <span className="rounded bg-sem-green/[0.10] px-1.5 py-0.5 font-mono font-semibold leading-none tabular-nums text-sem-green">
              {mustReadUnread}
            </span>
          </button>
        </div>

        {/* Middle: Spotlight Must-Read Headline (hidden when collapsed) */}
        {!pulseCollapsed && featuredItem && (
          <div className="hidden min-w-0 flex-1 items-center gap-2 lg:flex">
            <span className="shrink-0 rounded border border-sem-green/25 bg-sem-green/[0.08] px-1.5 py-0.5 text-[11px] font-medium text-sem-green">
              {t('hero.featuredLabel')}
            </span>
            <Link
              to={`/items/${featuredItem.id}`}
              className="fathom-link min-w-0 truncate text-xs font-medium text-ink"
            >
              {featuredItem.title}
            </Link>
            <time
              dateTime={featuredItem.publishedAt}
              className="shrink-0 font-mono text-[11px] tabular-nums text-muted"
            >
              {formatMonthDay(featuredItem.publishedAt, locale)}
            </time>
          </div>
        )}

        {/* Right: Quick Digest / Curated RSS / Admin Re-analyze / Fetch CTA + Collapse Toggle */}
        <div className="flex shrink-0 items-center gap-1.5">
          {!pulseCollapsed && (
            <>
              <button
                type="button"
                onClick={() => void handleCopyCuratedRss()}
                title={rssCopied ? t('rss.curatedCopied') : t('rss.curatedTitle')}
                aria-label={t('rss.curatedTitle')}
                className={`inline-flex h-9 w-9 items-center justify-center rounded-md border text-xs font-medium transition-colors md:h-7 md:w-7 ${
                  rssCopied
                    ? 'border-sem-green/30 bg-sem-green/[0.08] text-sem-green'
                    : 'border-line bg-surface text-muted hover:bg-elevated hover:text-ink'
                }`}
              >
                {rssCopied ? <Check className="h-3.5 w-3.5" /> : <Rss className="h-3.5 w-3.5" />}
              </button>
              <Link
                to="/digest"
                className="inline-flex min-h-[36px] items-center gap-1 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:bg-elevated md:h-7 md:min-h-0"
              >
                <Newspaper className="h-3 w-3 text-muted" />
                <span>{t('hero.openDigest')}</span>
              </Link>
              {isAdmin && (
                <>
                  <button
                    type="button"
                    onClick={() => requireAdmin(() => reanalyzeBatchMutation.mutate())}
                    disabled={reanalyzeBatchMutation.isPending}
                    title={t('admin.reanalyzeBatchTitle')}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:bg-elevated disabled:opacity-50 md:h-7 md:min-h-0"
                  >
                    {reanalyzeBatchMutation.isPending ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Languages className="h-3 w-3 text-muted" />
                    )}
                    <span className="hidden sm:inline">
                      {reanalyzeBatchMutation.isPending
                        ? t('admin.reanalyzeBatchRunning')
                        : t('admin.reanalyzeBatchBtn')}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={triggerFetchNow}
                    disabled={isFetchingNow}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-md bg-selected px-2.5 text-xs font-medium text-selected-ink transition-opacity hover:opacity-90 disabled:opacity-50 md:h-7 md:min-h-0"
                  >
                    <RefreshCw className={`h-3 w-3 ${isFetchingNow ? 'animate-spin' : ''}`} />
                    <span>{isFetchingNow ? t('hero.fetching') : t('hero.fetchNow')}</span>
                  </button>
                </>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => setPulseCollapsed((v) => !v)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-line bg-surface text-muted transition-colors hover:bg-elevated hover:text-ink md:h-7 md:w-7"
            aria-label={pulseCollapsed ? t('hero.expandAria') : t('hero.collapseAria')}
            aria-expanded={!pulseCollapsed}
          >
            {pulseCollapsed ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Spotlight row on smaller screens when expanded */}
      {!pulseCollapsed && featuredItem && (
        <div className="mt-2 flex items-center gap-2 border-t border-line pt-2 lg:hidden">
          <span className="shrink-0 rounded border border-sem-green/25 bg-sem-green/[0.08] px-1.5 py-0.5 text-[11px] font-medium text-sem-green">
            {t('hero.featuredLabel')}
          </span>
          <Link
            to={`/items/${featuredItem.id}`}
            className="fathom-link min-w-0 truncate text-xs font-medium text-ink"
          >
            {featuredItem.title}
          </Link>
        </div>
      )}
    </section>
  );

  // Shared Inline Filter Strip + Trending Tags Strip
  const filterStrip = (
    <div
      className={`space-y-2 ${
        isSplitMode ? 'shrink-0 border-b border-line bg-canvas px-4 py-2' : ''
      }`}
    >
      {/* Mobile Search + Unread Toggle */}
      <div className="flex items-center gap-2 md:hidden">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('feed.searchPlaceholder')}
            className="h-9 w-full rounded-md border border-line bg-rail pl-8 pr-3 text-xs text-ink outline-none focus:border-ink focus:bg-canvas"
          />
        </div>
        {isAuthenticated && (
          <div className="inline-flex h-9 items-center rounded-md border border-line bg-rail p-0.5 sm:hidden">
            <button
              type="button"
              onClick={() => setUnreadOnly(true)}
              className={`inline-flex h-full items-center rounded px-2.5 text-xs font-medium ${
                unreadOnly ? 'bg-selected text-selected-ink' : 'text-muted'
              }`}
            >
              {t('feed.unreadOnly')}
            </button>
            <button
              type="button"
              onClick={() => setUnreadOnly(false)}
              className={`inline-flex h-full items-center rounded px-2.5 text-xs font-medium ${
                !unreadOnly ? 'bg-selected text-selected-ink' : 'text-muted'
              }`}
            >
              {t('feed.all')}
            </button>
          </div>
        )}
      </div>

      {/* Inline Pill Filters: Collapsible secondary filters on mobile (< md), full single bar on desktop (>= md) */}
      <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:justify-between">
        {/* Mobile Quick Controls (Filters Toggle + Time Window + Sort) & Desktop Right Controls */}
        <div className="order-1 flex flex-wrap items-center justify-between gap-2 md:order-2 md:justify-end">
          <button
            type="button"
            onClick={() => setMobileFiltersOpen((v) => !v)}
            aria-expanded={mobileFiltersOpen}
            aria-label={t('feed.filtersToggleAria')}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors md:hidden ${
              mobileFiltersOpen || activeSecondaryFilterCount > 0
                ? 'border-selected bg-selected text-selected-ink'
                : 'border-line bg-surface text-ink hover:bg-elevated'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
            <span>{t('feed.filtersToggle')}</span>
            {activeSecondaryFilterCount > 0 && (
              <span
                className={`inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 font-mono text-[10px] font-semibold leading-none tabular-nums ${
                  mobileFiltersOpen || activeSecondaryFilterCount > 0
                    ? 'bg-selected-ink/20 text-selected-ink'
                    : 'bg-elevated text-ink'
                }`}
              >
                {activeSecondaryFilterCount}
              </span>
            )}
            {mobileFiltersOpen ? (
              <ChevronUp className="h-3 w-3 shrink-0 opacity-80" />
            ) : (
              <ChevronDown className="h-3 w-3 shrink-0 opacity-80" />
            )}
          </button>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {/* Segmented Time-Window Pills */}
            <div
              className="inline-flex min-h-[36px] items-center rounded-md border border-line bg-rail p-0.5 md:h-[26px] md:min-h-0"
              role="group"
              aria-label={t('feed.timeWindowAria')}
            >
              {TIME_WINDOWS.map((win) => {
                const active = days === win.value;
                return (
                  <button
                    key={win.value}
                    type="button"
                    onClick={() => setTimeWindow(win.value)}
                    aria-pressed={active}
                    className={`inline-flex min-h-[30px] items-center rounded px-2 py-0.5 text-xs font-medium leading-none transition-colors md:min-h-0 ${
                      active
                        ? 'bg-selected text-selected-ink'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    {t(win.labelKey)}
                  </button>
                );
              })}
            </div>

            <div className="inline-flex items-center gap-1">
              <ArrowDownWideNarrow className="hidden h-3.5 w-3.5 text-muted sm:block" aria-hidden="true" />
              <select
                value={sort}
                onChange={(e) => setSortOrder(e.target.value === 'latest' ? 'latest' : 'score')}
                aria-label={t('feed.sortAria')}
                className="min-h-[36px] rounded-md border border-line bg-surface px-2 text-xs font-medium text-ink outline-none transition-colors hover:bg-elevated focus:border-ink md:h-[26px] md:min-h-0"
              >
                <option value="score">{t('feed.sortScore')}</option>
                <option value="latest">{t('feed.sortLatest')}</option>
              </select>
            </div>

            <span className="hidden font-mono text-xs tabular-nums text-muted sm:inline">
              {t('feed.shownCount', { count: displaySignals.length })}
            </span>
          </div>
        </div>

        {/* Secondary Filters: Collapsible drawer on < md, always inline on md+ */}
        <div
          className={`order-2 flex-wrap items-center gap-1.5 md:order-1 md:flex ${
            mobileFiltersOpen
              ? 'flex rounded-lg border border-line bg-rail/60 p-2.5 md:rounded-none md:border-0 md:bg-transparent md:p-0'
              : 'hidden'
          }`}
        >
          {/* Content Type Pills */}
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label={t('feed.filterTypeAria')}>
            {CONTENT_TYPES.map((ct) => {
              const active = contentType === ct;
              return (
                <button
                  key={ct}
                  type="button"
                  onClick={() => setContentType(active ? 'all' : ct)}
                  aria-pressed={active}
                  className={`inline-flex min-h-[36px] items-center rounded-md border px-2.5 py-1 text-xs font-medium transition-colors md:min-h-0 md:px-2 ${
                    active
                      ? 'border-selected bg-selected text-selected-ink'
                      : 'border-line bg-surface text-muted hover:bg-elevated hover:text-ink'
                  }`}
                >
                  {t(`badge.type.${ct}`)}
                </button>
              );
            })}
          </div>

          <span className="mx-0.5 hidden h-3.5 w-px bg-line sm:inline-block" aria-hidden="true" />

          {/* Verdict Pills */}
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label={t('feed.filterVerdictAria')}>
            {VERDICTS.map((v) => {
              const active = verdict === v;
              return (
                <button
                  key={v}
                  type="button"
                  onClick={() => setVerdictFilter(active ? 'all' : v)}
                  aria-pressed={active}
                  className={`inline-flex min-h-[36px] items-center rounded-md border px-2.5 py-1 text-xs font-medium transition-colors md:min-h-0 md:px-2 ${
                    active
                      ? 'border-selected bg-selected text-selected-ink'
                      : 'border-line bg-surface text-muted hover:bg-elevated hover:text-ink'
                  }`}
                >
                  {t(`badge.verdict.${v}`)}
                </button>
              );
            })}
          </div>

          {/* Hide Skip Noise Toggle Pill */}
          <button
            type="button"
            onClick={handleToggleHideSkip}
            aria-pressed={effectiveExcludeSkip}
            title={
              verdict === 'skip'
                ? t('feed.hideSkipBypassedTitle')
                : t('feed.hideSkipTitle')
            }
            className={`inline-flex min-h-[36px] items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors md:h-[26px] md:min-h-0 md:px-2 ${
              effectiveExcludeSkip
                ? 'border-line bg-elevated text-ink'
                : 'border-line bg-surface text-muted hover:bg-elevated hover:text-ink'
            } ${verdict === 'skip' ? 'opacity-55 hover:opacity-100' : ''}`}
          >
            <EyeOff className="h-3 w-3 shrink-0" />
            <span>{t('feed.hideSkip')}</span>
          </button>

          {/* Same-Repo Release Folding Toggle Pill */}
          <button
            type="button"
            onClick={() => setGroupReleases((v) => !v)}
            aria-pressed={groupReleases}
            title={t('feed.groupReleasesTitle')}
            className={`inline-flex min-h-[36px] items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors md:h-[26px] md:min-h-0 md:px-2 ${
              groupReleases
                ? 'border-line bg-elevated text-ink'
                : 'border-line bg-surface text-muted hover:bg-elevated hover:text-ink'
            }`}
          >
            <Layers className="h-3 w-3 shrink-0" />
            <span>{t('feed.groupReleases')}</span>
          </button>

          <span className="mx-0.5 hidden h-3.5 w-px bg-line sm:inline-block" aria-hidden="true" />

          {/* Risk Filter Select */}
          <select
            value={riskLevel}
            onChange={(e) => setRiskLevel(e.target.value)}
            aria-label={t('feed.filterRiskAria')}
            className={`min-h-[36px] rounded-md border px-2 text-xs font-medium outline-none transition-colors md:h-[26px] md:min-h-0 ${
              riskLevel !== 'all'
                ? 'border-selected bg-selected text-selected-ink'
                : 'border-line bg-surface text-muted hover:text-ink'
            }`}
          >
            <option value="all">{t('feed.allRisks')}</option>
            {RISKS.map((r) => (
              <option key={r} value={r}>
                {t(`badge.risk.${r}`)}
              </option>
            ))}
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-md px-2 text-xs text-muted transition-colors hover:bg-elevated hover:text-ink md:h-[26px] md:min-h-0"
            >
              <X className="h-3 w-3" />
              <span>{t('feed.clearFilters')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Trending Tags Horizontal Strip */}
      {(trendingTags.length > 0 || activeTag) && (
        <div
          className="fathom-scroll flex items-center gap-1.5 overflow-x-auto border-t border-line/60 pt-2 pb-0.5"
          role="group"
          aria-label={t('feed.trendingTagsAria')}
        >
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-muted">
            <Hash className="h-3 w-3" aria-hidden="true" />
            <span>{t('feed.trendingTags')}</span>
          </span>

          {activeTag && !activeTagInTrending && (
            <button
              type="button"
              onClick={() => setTagFilter(activeTag)}
              aria-pressed
              title={t('feed.clearTagTitle', { tag: activeTag })}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-selected bg-selected px-2 py-0.5 font-mono text-[11px] font-medium text-selected-ink transition-opacity hover:opacity-90"
            >
              <span>#{activeTag}</span>
              <X className="h-2.5 w-2.5" />
            </button>
          )}

          {trendingTags.map(({ tag, count }) => {
            const isActive =
              Boolean(activeTag) && activeTag.toLowerCase() === tag.toLowerCase();
            return (
              <button
                key={tag}
                type="button"
                onClick={() => setTagFilter(tag)}
                aria-pressed={isActive}
                title={
                  isActive
                    ? t('feed.clearTagTitle', { tag })
                    : t('feed.filterByTagTitle', { tag })
                }
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                  isActive
                    ? 'border-selected bg-selected font-medium text-selected-ink'
                    : 'border-line bg-surface text-muted hover:border-ink/30 hover:bg-elevated hover:text-ink'
                }`}
              >
                <span>#{tag}</span>
                <span className="text-[10px] tabular-nums opacity-65">{count}</span>
                {isActive && <X className="h-2.5 w-2.5" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );

  // Shared Pagination / Load More Bar
  const renderPaginationBar = (compactPadding: boolean) => {
    if (items.length === 0) return null;
    return (
      <div
        className={`flex flex-wrap items-center justify-between gap-2 text-xs text-muted ${
          compactPadding
            ? 'border-t border-line bg-rail/50 px-4 py-3'
            : 'rounded-card border border-line bg-surface px-4 py-3'
        }`}
      >
        <span className="font-mono text-[11px] tabular-nums">
          {foldedCount > 0
            ? t('feed.loadedWithFolded', {
                total: items.length,
                visible: displaySignals.length,
              })
            : t('feed.loadedCount', { count: items.length })}
        </span>

        {hasNextPage ? (
          <button
            type="button"
            onClick={() => void fetchNextPage()}
            disabled={isFetchingNextPage}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-elevated disabled:opacity-50"
          >
            {isFetchingNextPage && <Loader2 className="h-3 w-3 animate-spin" />}
            <span>{isFetchingNextPage ? t('feed.loadingMore') : t('feed.loadMore')}</span>
          </button>
        ) : (
          <span className="text-[11px] text-muted/85">{t('feed.endOfFeed')}</span>
        )}
      </div>
    );
  };

  // Loading / Error / Empty states helper
  const renderEmptyOrStatus = () => {
    if (isLoading) {
      return (
        <div className={isSplitMode ? 'space-y-2 p-4' : 'space-y-3'}>
          {[1, 2, 3, 4, 5].map((n) => (
            <div
              key={n}
              className={`animate-pulse rounded-card border border-line bg-surface ${
                viewMode === 'compact' ? 'h-12' : viewMode === 'split' ? 'h-28' : 'h-44'
              }`}
            />
          ))}
        </div>
      );
    }

    if (error) {
      return (
        <div className="m-4 rounded-card border border-sem-red/30 bg-sem-red/[0.06] p-4 text-sm text-sem-red">
          {t('feed.loadError')}
        </div>
      );
    }

    if (displaySignals.length === 0) {
      return (
        <div
          className={
            isSplitMode
              ? 'flex min-h-[360px] flex-1 items-center justify-center p-6'
              : 'rounded-card border border-line bg-surface p-10 text-center'
          }
        >
          <div className="mx-auto flex max-w-sm flex-col items-center text-center">
            <FathomMascot variant="reading" size="lg" />
            <p className="mt-4 text-sm font-semibold tracking-tight text-ink">
              {unreadOnly ? t('feed.emptyUnreadTitle') : t('feed.emptyTitle')}
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">
              {unreadOnly ? t('feed.emptyUnreadHint') : t('feed.emptyDefaultHint')}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="mt-4 rounded-md border border-line bg-canvas px-3.5 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-elevated"
              >
                {unreadOnly ? t('feed.showAllSignals') : t('feed.resetFilters')}
              </button>
            )}
          </div>
        </div>
      );
    }

    return null;
  };

  // =========================================================================
  // MODE 1: SPLIT READER (Master-Detail on xl >= 1280px, clean list below xl)
  // =========================================================================
  if (isSplitMode) {
    const statusView = renderEmptyOrStatus();

    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {pulseStrip}
        {filterStrip}

        {statusView ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{statusView}</div>
        ) : (
          <div className="flex min-h-0 flex-1">
            {/* Left Feed List (~42% on xl, full width below xl) */}
            <div className="fathom-scroll w-full divide-y divide-line overflow-y-auto bg-canvas xl:w-[42%] xl:min-w-[360px] xl:max-w-[540px] xl:shrink-0">
              {displaySignals.map((signal, idx) => {
                const { primary, olderReleases } = signal;
                const expanded = expandedReleaseIds.has(primary.id);
                return (
                  <div key={primary.id}>
                    <SplitListRow
                      item={primary}
                      olderReleasesCount={olderReleases.length}
                      releasesExpanded={expanded}
                      onToggleReleases={() => toggleExpandedReleases(primary.id)}
                      activeTag={activeTag}
                      onTagClick={setTagFilter}
                      isAuthenticated={isAuthenticated}
                      selected={selectedItem?.id === primary.id}
                      onSelect={() => {
                        setPreviewOverrideId(null);
                        setSelectedIndex(idx);
                        if (window.innerWidth < 1280) {
                          navigate(`/items/${primary.id}`);
                        }
                      }}
                      onDoubleClick={() => navigate(`/items/${primary.id}`)}
                      setRef={(el) => registerItemRef(primary.id, el)}
                    />
                    {expanded && olderReleases.length > 0 && (
                      <FoldedReleasesDrawer
                        releases={olderReleases}
                        mode="split"
                        selectedItemId={selectedItem?.id ?? null}
                        onSelectSplitRelease={(older) => {
                          setSelectedIndex(idx);
                          setPreviewOverrideId(older.id);
                          if (window.innerWidth < 1280) {
                            navigate(`/items/${older.id}`);
                          }
                        }}
                        onOpenRelease={(older) => navigate(`/items/${older.id}`)}
                      />
                    )}
                  </div>
                );
              })}

              {renderPaginationBar(true)}

              {/* Subtle keyboard hint footer at bottom of feed list */}
              <div className="hidden items-center justify-between px-4 py-2.5 text-[11px] text-muted sm:flex">
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1">
                    <kbd className="rounded border border-line bg-elevated px-1 py-0.5 font-mono text-[10px] text-ink">
                      j/k
                    </kbd>
                    <span>{t('feed.keyHintNavigate')}</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <kbd className="rounded border border-line bg-elevated px-1 py-0.5 font-mono text-[10px] text-ink">
                      o
                    </kbd>
                    <span>{t('feed.keyHintOpen')}</span>
                  </span>
                  {isAuthenticated && (
                    <>
                      <span className="inline-flex items-center gap-1">
                        <kbd className="rounded border border-line bg-elevated px-1 py-0.5 font-mono text-[10px] text-ink">
                          m
                        </kbd>
                        <span>{t('feed.keyHintRead')}</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <kbd className="rounded border border-line bg-elevated px-1 py-0.5 font-mono text-[10px] text-ink">
                          b
                        </kbd>
                        <span>{t('feed.keyHintBookmark')}</span>
                      </span>
                    </>
                  )}
                </div>
                <span className="font-mono tabular-nums">
                  {t('feed.shownCount', { count: displaySignals.length })}
                </span>
              </div>
            </div>

            {/* Right Instant Preview Pane (~58%, visible on >= 1280px) */}
            <div className="hidden min-w-0 flex-1 border-l border-line xl:block">
              <SplitPreviewPane
                item={selectedItem}
                onToggleBookmark={handleToggleBookmark}
                onToggleRead={handleToggleRead}
                activeTag={activeTag}
                onTagClick={setTagFilter}
              />
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // MODE 2 (CARDS) & MODE 3 (COMPACT)
  // =========================================================================
  const statusView = renderEmptyOrStatus();

  return (
    <div className="space-y-4">
      {pulseStrip}
      {filterStrip}

      {statusView ? (
        statusView
      ) : viewMode === 'compact' ? (
        <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
          {displaySignals.map((signal, idx) => {
            const { primary, olderReleases } = signal;
            const expanded = expandedReleaseIds.has(primary.id);
            return (
              <div key={primary.id}>
                <CompactSignalRow
                  item={primary}
                  olderReleasesCount={olderReleases.length}
                  releasesExpanded={expanded}
                  onToggleReleases={() => toggleExpandedReleases(primary.id)}
                  isAuthenticated={isAuthenticated}
                  selected={idx === selectedIndex}
                  onSelect={() => setSelectedIndex(idx)}
                  setRef={(el) => registerItemRef(primary.id, el)}
                  onToggleBookmark={() => handleToggleBookmark(primary)}
                  onToggleRead={() => handleToggleRead(primary)}
                />
                {expanded && olderReleases.length > 0 && (
                  <FoldedReleasesDrawer releases={olderReleases} mode="compact" />
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
          {displaySignals.map((signal, idx) => {
            const { primary, olderReleases } = signal;
            const expanded = expandedReleaseIds.has(primary.id);
            return (
              <CardSignalRow
                key={primary.id}
                item={primary}
                olderReleases={olderReleases}
                releasesExpanded={expanded}
                onToggleReleases={() => toggleExpandedReleases(primary.id)}
                activeTag={activeTag}
                onTagClick={setTagFilter}
                isAuthenticated={isAuthenticated}
                selected={idx === selectedIndex}
                onSelect={() => setSelectedIndex(idx)}
                setRef={(el) => registerItemRef(primary.id, el)}
                onToggleBookmark={() => handleToggleBookmark(primary)}
                onToggleRead={() => handleToggleRead(primary)}
              />
            );
          })}
        </div>
      )}

      {renderPaginationBar(false)}

      {/* Calm Keyboard Hint Footer */}
      {displaySignals.length > 0 && (
        <div className="hidden items-center justify-between border-t border-line pt-4 text-xs text-muted sm:flex">
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <kbd className="rounded border border-line bg-elevated px-1.5 py-0.5 font-mono text-[11px] text-ink">
                j
              </kbd>
              <kbd className="rounded border border-line bg-elevated px-1.5 py-0.5 font-mono text-[11px] text-ink">
                k
              </kbd>
              <span>{t('feed.keyHintNavigate')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <kbd className="rounded border border-line bg-elevated px-1.5 py-0.5 font-mono text-[11px] text-ink">
                o
              </kbd>
              <span>{t('feed.keyHintOpen')}</span>
            </span>
            {isAuthenticated && (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <kbd className="rounded border border-line bg-elevated px-1.5 py-0.5 font-mono text-[11px] text-ink">
                    m
                  </kbd>
                  <span>{t('feed.keyHintRead')}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <kbd className="rounded border border-line bg-elevated px-1.5 py-0.5 font-mono text-[11px] text-ink">
                    b
                  </kbd>
                  <span>{t('feed.keyHintBookmark')}</span>
                </span>
              </>
            )}
            <span className="inline-flex items-center gap-1.5">
              <kbd className="rounded border border-line bg-elevated px-1.5 py-0.5 font-mono text-[11px] text-ink">
                [
              </kbd>
              <span>{t('feed.keyHintRail')}</span>
            </span>
          </div>
          <span className="font-mono tabular-nums">
            {t('feed.shownCount', { count: displaySignals.length })}
          </span>
        </div>
      )}
    </div>
  );
}

function MoreReleasesPill({
  count,
  expanded,
  onClick,
}: {
  count: number;
  expanded: boolean;
  onClick: () => void;
}) {
  const { t } = useI18n();
  if (count <= 0) return null;

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-expanded={expanded}
      aria-label={
        expanded ? t('feed.moreReleasesCollapseAria') : t('feed.moreReleasesExpandAria')
      }
      className={`inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium leading-none transition-colors ${
        expanded
          ? 'border-selected/50 bg-elevated text-ink'
          : 'border-line bg-rail text-muted hover:border-ink/30 hover:bg-elevated hover:text-ink'
      }`}
    >
      <Layers className="h-3 w-3 shrink-0" />
      <span>
        {count === 1 ? t('feed.moreReleasesSingle') : t('feed.moreReleases', { count })}
      </span>
      <ChevronDown
        className={`h-3 w-3 shrink-0 transition-transform ${expanded ? 'rotate-180' : ''}`}
      />
    </button>
  );
}

function FoldedReleasesDrawer({
  releases,
  mode,
  selectedItemId,
  onSelectSplitRelease,
  onOpenRelease,
}: {
  releases: ItemCard[];
  mode: 'split' | 'cards' | 'compact';
  selectedItemId?: number | null;
  onSelectSplitRelease?: (item: ItemCard) => void;
  onOpenRelease?: (item: ItemCard) => void;
}) {
  const { locale } = useI18n();

  const containerClass =
    mode === 'cards'
      ? 'mt-2.5 divide-y divide-line/70 overflow-hidden rounded-lg border border-line bg-rail/70'
      : mode === 'split'
        ? 'divide-y divide-line/70 border-t border-line/70 bg-rail/60 pl-5'
        : 'divide-y divide-line/70 border-t border-line/70 bg-rail/60 pl-7';

  return (
    <div className={containerClass}>
      {releases.map((rel) => {
        const relScore = typeof rel.analysis?.score === 'number' ? rel.analysis.score : 0;
        const relSummary = getCardSummary(rel, 120);
        const relTime =
          formatRelativeDate(rel.publishedAt, locale) || formatShortDate(rel.publishedAt, locale);

        if (mode === 'split' && onSelectSplitRelease) {
          const isSelected = selectedItemId === rel.id;
          return (
            <button
              key={rel.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelectSplitRelease(rel);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onOpenRelease?.(rel);
              }}
              className={`relative flex w-full items-start gap-2 px-3 py-2 text-left transition-colors ${
                isSelected ? 'bg-elevated' : 'hover:bg-elevated/70'
              }`}
            >
              {isSelected && (
                <span
                  className="absolute bottom-0 left-0 top-0 w-[2px] bg-ink"
                  aria-hidden="true"
                />
              )}
              <span
                className={`mt-0.5 shrink-0 rounded border px-1 py-0.5 font-mono text-[10px] font-semibold leading-none tabular-nums ${getScoreTone(relScore)}`}
              >
                {relScore}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-xs font-medium text-ink">{rel.title}</span>
                  <time
                    dateTime={rel.publishedAt}
                    title={formatDateTime(rel.publishedAt, locale)}
                    className="shrink-0 font-mono text-[10px] tabular-nums text-muted"
                  >
                    {relTime}
                  </time>
                </div>
                {relSummary && (
                  <p className="mt-0.5 line-clamp-1 text-[11px] text-muted">{relSummary}</p>
                )}
              </div>
            </button>
          );
        }

        return (
          <Link
            key={rel.id}
            to={`/items/${rel.id}`}
            onClick={(e) => e.stopPropagation()}
            className="flex items-center gap-2.5 px-3 py-2 text-xs transition-colors hover:bg-elevated/75"
          >
            <span
              className={`shrink-0 rounded border px-1 py-0.5 font-mono text-[10px] font-semibold leading-none tabular-nums ${getScoreTone(relScore)}`}
            >
              {relScore}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="truncate font-medium text-ink">{rel.title}</span>
                {relSummary && (
                  <span className="hidden truncate text-[11px] text-muted sm:inline">
                    {relSummary}
                  </span>
                )}
              </div>
            </div>
            <time
              dateTime={rel.publishedAt}
              title={formatDateTime(rel.publishedAt, locale)}
              className="shrink-0 font-mono text-[10px] tabular-nums text-muted"
            >
              {relTime}
            </time>
          </Link>
        );
      })}
    </div>
  );
}

function SplitListRow({
  item,
  olderReleasesCount,
  releasesExpanded,
  onToggleReleases,
  activeTag,
  onTagClick,
  isAuthenticated,
  selected,
  onSelect,
  onDoubleClick,
  setRef,
}: {
  item: ItemCard;
  olderReleasesCount: number;
  releasesExpanded: boolean;
  onToggleReleases: () => void;
  activeTag: string;
  onTagClick: (tag: string) => void;
  isAuthenticated: boolean;
  selected: boolean;
  onSelect: () => void;
  onDoubleClick: () => void;
  setRef: (el: HTMLElement | null) => void;
}) {
  const { locale, t } = useI18n();
  const score = typeof item.analysis?.score === 'number' ? item.analysis.score : 0;
  const security = item.analysis?.securityReport;
  const stars = typeof item.metadata?.stars === 'number' ? item.metadata.stars : null;
  const hfUpvotes = typeof item.metadata?.upvotes === 'number' ? item.metadata.upvotes : null;
  const showReadState = isAuthenticated && item.note.isRead;
  const summary = getCardSummary(item, 200);
  const topHighlight = getDistinctTopHighlight(item, summary);
  const tags = item.analysis?.tags?.slice(0, 3) ?? [];

  return (
    <article
      ref={setRef}
      onClick={onSelect}
      onDoubleClick={onDoubleClick}
      className={`group relative cursor-pointer px-4 py-3.5 transition-colors ${
        selected ? 'bg-elevated' : 'bg-canvas hover:bg-rail'
      } ${showReadState && !selected ? 'opacity-75' : ''}`}
    >
      {/* Active left bar when selected */}
      {selected && (
        <span
          className="absolute bottom-0 left-0 top-0 w-[2px] bg-ink"
          aria-hidden="true"
        />
      )}

      {/* Top Metadata Row: Unread dot + Source + Provenance + Time */}
      <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
        <div className="flex min-w-0 items-center gap-2">
          {isAuthenticated && (
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                item.note.isRead ? 'bg-transparent' : 'bg-ink'
              }`}
              title={item.note.isRead ? t('feed.read') : t('feed.unread')}
            />
          )}
          <span className="truncate font-medium text-ink/85">{item.sourceName}</span>
          <ProvenanceBadge provenance={item.provenance} />
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isAuthenticated && item.note.isBookmarked && (
            <Bookmark className="h-3 w-3 fill-current text-ink" aria-label={t('feed.saved')} />
          )}
          <time
            dateTime={item.publishedAt}
            title={formatDateTime(item.publishedAt, locale)}
            className="font-mono tabular-nums"
          >
            {formatRelativeDate(item.publishedAt, locale) ||
              formatShortDate(item.publishedAt, locale)}
          </time>
        </div>
      </div>

      {/* Title */}
      <h3
        className={`mt-1.5 line-clamp-2 text-[14px] leading-snug tracking-tight ${
          showReadState ? 'font-medium text-ink/85' : 'font-semibold text-ink'
        }`}
      >
        {item.title}
      </h3>

      {/* Crisp 2-line Summary */}
      {summary && (
        <p className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-ink/80">{summary}</p>
      )}

      {/* Distinct Top Highlight Snippet */}
      {topHighlight && (
        <div className="mt-1.5 flex items-start gap-1.5 text-[11.5px] leading-snug text-muted">
          <span
            className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent/70"
            aria-hidden="true"
          />
          <span className="line-clamp-1">{topHighlight}</span>
        </div>
      )}

      {/* Bottom Pill Strip: Score + Verdict + Risk + Clickable #tags + Folded Releases + Metrics */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <span
          className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-none tabular-nums ${getScoreTone(score)}`}
          title={t('feed.compactScoreTitle', { score })}
        >
          {score}
        </span>
        <VerdictBadge verdict={item.analysis?.verdict} />
        {security && (security.risk_level !== 'low' || security.has_skill_md) && (
          <SecurityBadge riskLevel={security.risk_level} hasSkillMd={security.has_skill_md} />
        )}

        {tags.map((tag) => {
          const isActive = Boolean(activeTag) && activeTag.toLowerCase() === tag.toLowerCase();
          return (
            <button
              key={tag}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onTagClick(tag);
              }}
              aria-pressed={isActive}
              title={
                isActive
                  ? t('feed.clearTagTitle', { tag })
                  : t('feed.filterByTagTitle', { tag })
              }
              className={`rounded border px-1.5 py-0.5 font-mono text-[10.5px] leading-none transition-colors ${
                isActive
                  ? 'border-selected bg-selected text-selected-ink'
                  : 'border-line/80 bg-surface text-muted hover:border-ink/30 hover:bg-elevated hover:text-ink'
              }`}
            >
              #{tag}
            </button>
          );
        })}

        {olderReleasesCount > 0 && (
          <MoreReleasesPill
            count={olderReleasesCount}
            expanded={releasesExpanded}
            onClick={onToggleReleases}
          />
        )}

        {stars !== null && stars > 0 && (
          <span className="ml-auto inline-flex items-center gap-0.5 font-mono text-[11px] tabular-nums text-muted">
            <Star className="h-3 w-3" />
            {stars.toLocaleString()}
          </span>
        )}
        {hfUpvotes !== null && hfUpvotes > 0 && (
          <span className="ml-auto inline-flex items-center gap-0.5 font-mono text-[11px] tabular-nums text-muted">
            <ArrowUp className="h-3 w-3" />
            {hfUpvotes}
          </span>
        )}
      </div>
    </article>
  );
}

function CardSignalRow({
  item,
  olderReleases,
  releasesExpanded,
  onToggleReleases,
  activeTag,
  onTagClick,
  isAuthenticated,
  selected,
  onSelect,
  setRef,
  onToggleBookmark,
  onToggleRead,
}: {
  item: ItemCard;
  olderReleases: ItemCard[];
  releasesExpanded: boolean;
  onToggleReleases: () => void;
  activeTag: string;
  onTagClick: (tag: string) => void;
  isAuthenticated: boolean;
  selected: boolean;
  onSelect: () => void;
  setRef: (el: HTMLElement | null) => void;
  onToggleBookmark: () => void;
  onToggleRead: () => void;
}) {
  const { locale, t } = useI18n();
  const stars = typeof item.metadata?.stars === 'number' ? item.metadata.stars : null;
  const hnPoints = typeof item.metadata?.hn_points === 'number' ? item.metadata.hn_points : null;
  const hfUpvotes = typeof item.metadata?.upvotes === 'number' ? item.metadata.upvotes : null;
  const security = item.analysis?.securityReport;
  const summary = getCardSummary(item, 260);
  const highlights = getCardHighlights(item, 2);
  const fitScenario = getCardFitScenario(item, 140);
  const tags = item.analysis?.tags?.slice(0, 4) ?? [];
  const showReadState = isAuthenticated && item.note.isRead;

  return (
    <article
      ref={setRef}
      onClick={onSelect}
      className={`relative flex flex-col justify-between gap-3 rounded-card border bg-surface p-4 transition-colors ${
        showReadState ? 'opacity-75' : ''
      } ${
        selected
          ? 'border-selected ring-1 ring-selected'
          : 'border-line hover:border-ink/30'
      }`}
    >
      {/* Subtle unread indicator bar */}
      {isAuthenticated && !item.note.isRead && (
        <span
          className="absolute bottom-4 left-0 top-4 w-[2px] rounded-r bg-ink"
          aria-hidden="true"
        />
      )}

      <div className="space-y-2.5">
        <div className="flex items-start gap-3">
          <ScoreDial score={item.analysis?.score} />

          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <VerdictBadge verdict={item.analysis?.verdict} />
              <ContentTypeBadge type={item.contentType} />
              <ProvenanceBadge provenance={item.provenance} />
              {security && (security.risk_level !== 'low' || security.has_skill_md) && (
                <SecurityBadge riskLevel={security.risk_level} hasSkillMd={security.has_skill_md} />
              )}
            </div>

            <Link
              to={`/items/${item.id}`}
              className={`fathom-link block text-[15px] leading-snug tracking-tight ${
                showReadState ? 'font-medium text-ink/90' : 'font-bold text-ink'
              }`}
            >
              {item.title}
            </Link>
          </div>
        </div>

        {/* Compelling 2-3 Line Summary */}
        {summary && (
          <p className="line-clamp-3 text-[13px] leading-relaxed text-ink/85">{summary}</p>
        )}

        {/* Top 2 Engineering Highlights in subtle tinted box */}
        {highlights.length > 0 && (
          <ul className="space-y-1.5 rounded-lg border border-line/70 bg-rail/75 px-3 py-2 text-xs leading-relaxed text-ink/80">
            {highlights.map((h, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent/70" />
                <span className="line-clamp-2">{h}</span>
              </li>
            ))}
          </ul>
        )}

        {/* Fit Scenario One-Liner */}
        {fitScenario && (
          <p className="line-clamp-1 text-[11.5px] leading-snug text-muted">
            <span className="font-medium text-ink/75">
              {t('detail.fitScenarios')}
              {locale === 'zh-CN' ? '：' : ': '}
            </span>
            {fitScenario}
          </p>
        )}

        {/* Clickable #tag Pills */}
        {tags.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {tags.map((tag) => {
              const isActive =
                Boolean(activeTag) && activeTag.toLowerCase() === tag.toLowerCase();
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onTagClick(tag);
                  }}
                  aria-pressed={isActive}
                  title={
                    isActive
                      ? t('feed.clearTagTitle', { tag })
                      : t('feed.filterByTagTitle', { tag })
                  }
                  className={`rounded border px-1.5 py-0.5 font-mono text-[11px] leading-none transition-colors ${
                    isActive
                      ? 'border-selected bg-selected text-selected-ink'
                      : 'border-line/80 bg-elevated text-muted hover:border-ink/30 hover:bg-surface hover:text-ink'
                  }`}
                >
                  #{tag}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer Metadata, Folded Releases & Quick Actions */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted">
            <span className="max-w-[160px] truncate font-medium text-ink">{item.sourceName}</span>
            <time
              dateTime={item.publishedAt}
              title={formatDateTime(item.publishedAt, locale)}
              className="font-mono text-[11px] tabular-nums"
            >
              {formatRelativeDate(item.publishedAt, locale) ||
                formatShortDate(item.publishedAt, locale)}
            </time>
            {stars !== null && stars > 0 && (
              <span className="inline-flex items-center gap-0.5 font-mono text-[11px] tabular-nums">
                <Star className="h-3 w-3" />
                {stars.toLocaleString()}
              </span>
            )}
            {hnPoints !== null && hnPoints > 0 && (
              <span className="inline-flex items-center gap-0.5 font-mono text-[11px] tabular-nums">
                <Flame className="h-3 w-3" />
                {t('feed.hnPoints', { points: hnPoints })}
              </span>
            )}
            {hfUpvotes !== null && hfUpvotes > 0 && (
              <span className="inline-flex items-center gap-0.5 font-mono text-[11px] tabular-nums">
                <ArrowUp className="h-3 w-3" />
                {hfUpvotes}
              </span>
            )}
            {olderReleases.length > 0 && (
              <MoreReleasesPill
                count={olderReleases.length}
                expanded={releasesExpanded}
                onClick={onToggleReleases}
              />
            )}
          </div>

          <div className="flex items-center gap-1">
            {isAuthenticated && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleBookmark();
                  }}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
                    item.note.isBookmarked
                      ? 'border-selected bg-selected text-selected-ink'
                      : 'border-line bg-surface text-muted hover:bg-elevated hover:text-ink'
                  }`}
                  title={
                    item.note.isBookmarked
                      ? t('feed.removeBookmarkTitle')
                      : t('feed.bookmarkToLibraryTitle')
                  }
                >
                  <Bookmark className={`h-3 w-3 ${item.note.isBookmarked ? 'fill-current' : ''}`} />
                  <span>{item.note.isBookmarked ? t('feed.saved') : t('feed.save')}</span>
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleRead();
                  }}
                  className="inline-flex items-center justify-center rounded-md border border-line bg-surface p-1.5 text-muted transition-colors hover:bg-elevated hover:text-ink"
                  title={item.note.isRead ? t('feed.markUnreadTitle') : t('feed.markReadTitle')}
                >
                  {item.note.isRead ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-sem-green" />
                  ) : (
                    <Circle className="h-3.5 w-3.5" />
                  )}
                </button>
              </>
            )}

            <a
              href={item.canonicalUrl}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center justify-center rounded-md border border-line bg-surface p-1.5 text-muted transition-colors hover:bg-elevated hover:text-ink"
              title={t('feed.openCanonicalTitle')}
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>

        {releasesExpanded && olderReleases.length > 0 && (
          <FoldedReleasesDrawer releases={olderReleases} mode="cards" />
        )}
      </div>
    </article>
  );
}

function CompactSignalRow({
  item,
  olderReleasesCount,
  releasesExpanded,
  onToggleReleases,
  isAuthenticated,
  selected,
  onSelect,
  setRef,
  onToggleBookmark,
  onToggleRead,
}: {
  item: ItemCard;
  olderReleasesCount: number;
  releasesExpanded: boolean;
  onToggleReleases: () => void;
  isAuthenticated: boolean;
  selected: boolean;
  onSelect: () => void;
  setRef: (el: HTMLElement | null) => void;
  onToggleBookmark: () => void;
  onToggleRead: () => void;
}) {
  const { locale, t } = useI18n();
  const score = typeof item.analysis?.score === 'number' ? item.analysis.score : 0;
  const showReadState = isAuthenticated && item.note.isRead;
  const summary = getCardSummary(item, 160);

  return (
    <article
      ref={setRef}
      onClick={onSelect}
      className={`group flex items-center gap-2.5 px-3.5 py-2.5 text-sm transition-colors ${
        showReadState ? 'opacity-70' : ''
      } ${selected ? 'bg-elevated ring-1 ring-inset ring-selected' : 'hover:bg-rail'}`}
    >
      {/* Unread Dot */}
      {isAuthenticated && (
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
            item.note.isRead ? 'bg-transparent' : 'bg-ink'
          }`}
          title={item.note.isRead ? t('feed.read') : t('feed.unread')}
        />
      )}

      {/* Verdict Pill */}
      <div className="hidden shrink-0 sm:block">
        <VerdictBadge verdict={item.analysis?.verdict} />
      </div>

      {/* Compact Score */}
      <span
        className={`w-8 shrink-0 rounded border py-0.5 text-center font-mono text-[11px] font-semibold tabular-nums ${getScoreTone(score)}`}
        title={t('feed.compactScoreTitle', { score })}
      >
        {score}
      </span>

      {/* Title + Inline Truncated Summary Snippet */}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-2">
          <Link
            to={`/items/${item.id}`}
            className={`fathom-link truncate text-[13.5px] ${
              summary ? 'max-w-[55%] shrink-0 sm:max-w-[46%]' : 'min-w-0 flex-1'
            } ${showReadState ? 'font-normal text-ink/85' : 'font-semibold text-ink'}`}
          >
            {item.title}
          </Link>
          {summary && (
            <span className="min-w-0 flex-1 truncate text-xs text-muted">{summary}</span>
          )}
        </div>
        <div className="mt-0.5 flex items-center gap-2.5 text-[11px] text-muted sm:hidden">
          <span className="truncate">{item.sourceName}</span>
          <time dateTime={item.publishedAt} className="font-mono tabular-nums">
            {formatRelativeDate(item.publishedAt, locale)}
          </time>
        </div>
      </div>

      {/* Folded Releases Pill */}
      {olderReleasesCount > 0 && (
        <MoreReleasesPill
          count={olderReleasesCount}
          expanded={releasesExpanded}
          onClick={onToggleReleases}
        />
      )}

      {/* Source */}
      <span
        className="hidden max-w-[140px] shrink-0 truncate text-xs text-muted md:block"
        title={item.sourceName}
      >
        {item.sourceName}
      </span>

      {/* Date */}
      <time
        dateTime={item.publishedAt}
        title={formatDateTime(item.publishedAt, locale)}
        className="hidden w-16 shrink-0 text-right font-mono text-[11px] tabular-nums text-muted sm:block"
      >
        {formatRelativeDate(item.publishedAt, locale)}
      </time>

      {/* Quick Actions */}
      <div className="flex shrink-0 items-center gap-0.5">
        {isAuthenticated && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleBookmark();
              }}
              className={`rounded-md p-1.5 transition-colors ${
                item.note.isBookmarked
                  ? 'text-ink'
                  : 'text-muted opacity-65 hover:bg-elevated hover:text-ink hover:opacity-100'
              }`}
              title={
                item.note.isBookmarked
                  ? t('feed.removeBookmarkTitle')
                  : t('feed.bookmarkShortTitle')
              }
            >
              <Bookmark
                className={`h-3.5 w-3.5 ${item.note.isBookmarked ? 'fill-current' : ''}`}
              />
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleRead();
              }}
              className="rounded-md p-1.5 text-muted opacity-65 transition-colors hover:bg-elevated hover:text-ink hover:opacity-100"
              title={item.note.isRead ? t('feed.markUnreadTitle') : t('feed.markReadTitle')}
            >
              {item.note.isRead ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-sem-green" />
              ) : (
                <Circle className="h-3.5 w-3.5" />
              )}
            </button>
          </>
        )}

        <a
          href={item.canonicalUrl}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="rounded-md p-1.5 text-muted opacity-65 transition-colors hover:bg-elevated hover:text-ink hover:opacity-100"
          title={t('feed.openCanonicalTitle')}
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>
    </article>
  );
}
