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
  Circle,
  ExternalLink,
  EyeOff,
  Flame,
  Hash,
  Languages,
  Layers,
  Loader2,
  Newspaper,
  RotateCcw,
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
import { cn } from '../lib/utils';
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
import {
  Badge,
  badgeVariants,
  Button,
  buttonVariants,
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  Input,
  Kbd,
  KbdGroup,
  Separator,
  Skeleton,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
} from '../components/ui';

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

function getScoreVariant(score: number): 'success' | 'warning' | 'destructive' {
  if (score >= 80) return 'success';
  if (score >= 55) return 'warning';
  return 'destructive';
}

const CONTENT_TYPES = ['skill', 'harness', 'agent', 'repo', 'article'] as const;
const VERDICTS = ['must_read', 'skim', 'skip'] as const;
const RISKS = ['low', 'medium', 'high'] as const;

export function RadarFeedPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { isAuthenticated, isAdmin, requireAuth, requireAdmin, loginModalOpen } = useAuth();
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const {
    viewMode,
    unreadOnly,
    setUnreadOnly,
    search,
    setSearch,
    searchInputRef,
    ingestOpen,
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
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [previewOverrideId, setPreviewOverrideId] = useState<number | null>(null);
  const [expandedReleaseIds, setExpandedReleaseIds] = useState<Set<number>>(() => new Set());
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [rssCopied, setRssCopied] = useState(false);
  const rssCopyTimerRef = useRef<number | null>(null);
  const filterPopoverRef = useRef<HTMLDivElement | null>(null);

  const itemRefs = useRef<Map<number, HTMLElement>>(new Map());

  // Close filter popover on outside click or Escape
  useEffect(() => {
    if (!filtersOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        filterPopoverRef.current &&
        e.target instanceof Node &&
        !filterPopoverRef.current.contains(e.target)
      ) {
        setFiltersOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setFiltersOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [filtersOpen]);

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
    [items, groupReleases],
  );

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
          }),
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
      }),
    );
  };

  const handleToggleRead = (item: ItemCard) => {
    if (!isAuthenticated) return;
    requireAuth(() =>
      toggleNoteMutation.mutate({
        id: item.id,
        isRead: !item.note.isRead,
      }),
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
          prev < 0 ? 0 : Math.min(prev + 1, displaySignals.length - 1),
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
          }),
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
          }),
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

  const activePopoverFilterCount =
    (contentType !== 'all' ? 1 : 0) +
    (verdict !== 'all' ? 1 : 0) +
    (riskLevel !== 'all' ? 1 : 0) +
    (!hideSkip && verdict !== 'skip' ? 1 : 0) +
    (!groupReleases ? 1 : 0);

  const resetPopoverFilters = () => {
    setContentType('all');
    setRiskLevel('all');
    setHideSkip(true);
    setGroupReleases(true);
    const params = new URLSearchParams(searchParams);
    params.delete('verdict');
    params.delete('tag');
    setSearchParams(params);
  };

  const resetFilters = () => {
    setContentType('all');
    setRiskLevel('all');
    setHideSkip(true);
    setGroupReleases(true);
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
    [activeTag, trendingTags],
  );

  const isSplitMode = viewMode === 'split';
  const foldedCount = items.length - displaySignals.length;
  const showTagsOrChipsStrip =
    trendingTags.length > 0 || Boolean(activeTag) || activePopoverFilterCount > 0;

  // Unified Single-Row shadcn Control Bar + Filter Popover + Slim Trending Tags Strip
  const topControlChrome = (
    <div className="shrink-0 bg-background">
      {/* Mobile Search + Unread Toggle (since top header hides search on < md) */}
      <div className="flex items-center gap-2 border-b border-border/70 px-3 py-2 md:hidden">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('feed.searchPlaceholder')}
            className="h-9 bg-muted/50 pl-8 text-xs focus-visible:bg-background"
          />
        </div>
        {isAuthenticated && (
          <Tabs
            value={unreadOnly ? 'unread' : 'all'}
            onValueChange={(v) => setUnreadOnly(v === 'unread')}
            className="shrink-0 sm:hidden"
          >
            <TabsList className="h-9" aria-label={t('feed.readFilterAria')}>
              <TabsTrigger value="unread" className="px-2.5 text-xs">
                {t('feed.unreadOnly')}
              </TabsTrigger>
              <TabsTrigger value="all" className="px-2.5 text-xs">
                {t('feed.all')}
              </TabsTrigger>
            </TabsList>
          </Tabs>
        )}
      </div>

      {/* Single Clean Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 sm:px-4">
        {/* Left: Segmented Time-Window Tabs + Subtle Inline Pulse Stats Pill */}
        <div className="flex flex-wrap items-center gap-2">
          <Tabs
            value={days}
            onValueChange={(next) => {
              const parsed = parseTimeWindow(next);
              if (parsed) setTimeWindow(parsed);
            }}
          >
            <TabsList
              className="h-8 border border-border/70 p-0.5 md:h-7"
              aria-label={t('feed.timeWindowAria')}
            >
              {TIME_WINDOWS.map((win) => (
                <TabsTrigger
                  key={win.value}
                  value={win.value}
                  className="h-full px-2.5 py-0 text-xs leading-none"
                >
                  {t(win.labelKey)}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          {/* Compact Inline Stats Badge (clickable to toggle must_read) */}
          <button
            type="button"
            onClick={() => setVerdictFilter(verdict === 'must_read' ? 'all' : 'must_read')}
            aria-pressed={verdict === 'must_read'}
            title={
              isAuthenticated && unreadCount > 0
                ? `${t('hero.todayLabel')} ${todayItems} · ${t('hero.unreadLabel')} ${unreadCount} · ${t('hero.mustReadLabel')} ${mustReadUnread}`
                : `${t('hero.todayLabel')} ${todayItems} · ${t('hero.mustReadLabel')} ${mustReadUnread}`
            }
            className={cn(
              'hidden h-7 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 sm:inline-flex',
              verdict === 'must_read'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/40 dark:bg-emerald-400/15 dark:text-emerald-300'
                : 'border-border/80 bg-muted/50 text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            <span>
              {t('hero.todayShort')}{' '}
              <span className="font-mono font-semibold tabular-nums text-foreground">
                {todayItems}
              </span>
            </span>
            <span className="opacity-40" aria-hidden="true">
              ·
            </span>
            <span
              className={cn(
                verdict === 'must_read'
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-emerald-700 dark:text-emerald-400',
              )}
            >
              {t('hero.mustReadShort')}{' '}
              <span className="font-mono font-semibold tabular-nums">{mustReadUnread}</span>
            </span>
          </button>

          {/* Compact Icon Actions: Daily Digest & Curated RSS */}
          <div className="hidden items-center gap-1 md:flex">
            <Link
              to="/digest"
              className={cn(
                buttonVariants({ variant: 'ghost', size: 'icon-sm' }),
                'size-7 text-muted-foreground hover:text-foreground',
              )}
              title={t('hero.openDigest')}
              aria-label={t('hero.openDigest')}
            >
              <Newspaper className="size-3.5" />
            </Link>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => void handleCopyCuratedRss()}
              title={rssCopied ? t('rss.curatedCopied') : t('rss.curatedTitle')}
              aria-label={t('rss.curatedTitle')}
              className={cn(
                'size-7',
                rssCopied
                  ? 'bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 hover:text-emerald-700 dark:text-emerald-400'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {rssCopied ? <Check className="size-3.5" /> : <Rss className="size-3.5" />}
            </Button>
          </div>
        </div>

        {/* Right: Admin Re-analyze + Sort Select + Filter Popover Button */}
        <div className="ml-auto flex items-center gap-1.5">
          {isAdmin && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => requireAdmin(() => reanalyzeBatchMutation.mutate())}
              disabled={reanalyzeBatchMutation.isPending}
              title={t('admin.reanalyzeBatchTitle')}
              className="h-8 gap-1.5 px-2 text-muted-foreground hover:text-foreground md:h-7"
            >
              {reanalyzeBatchMutation.isPending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Languages className="size-3.5" />
              )}
              <span className="hidden xl:inline">
                {reanalyzeBatchMutation.isPending
                  ? t('admin.reanalyzeBatchRunning')
                  : t('admin.reanalyzeBatchBtn')}
              </span>
            </Button>
          )}

          <div className="inline-flex items-center gap-1">
            <ArrowDownWideNarrow
              className="hidden size-3.5 text-muted-foreground sm:block"
              aria-hidden="true"
            />
            <select
              value={sort}
              onChange={(e) => setSortOrder(e.target.value === 'latest' ? 'latest' : 'score')}
              aria-label={t('feed.sortAria')}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs font-medium text-foreground shadow-xs outline-none transition-[color,box-shadow] hover:bg-accent focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30 dark:hover:bg-input/50 md:h-7"
            >
              <option value="score">{t('feed.sortScore')}</option>
              <option value="latest">{t('feed.sortLatest')}</option>
            </select>
          </div>

          {/* shadcn Filter Popover Trigger & Floating Panel */}
          <div ref={filterPopoverRef} className="relative">
            <Button
              type="button"
              variant={activePopoverFilterCount > 0 ? 'default' : filtersOpen ? 'secondary' : 'outline'}
              size="xs"
              onClick={() => setFiltersOpen((v) => !v)}
              aria-expanded={filtersOpen}
              aria-haspopup="dialog"
              aria-label={t('feed.filtersToggleAria')}
              className="h-8 gap-1.5 px-2.5 md:h-7"
            >
              <SlidersHorizontal className="size-3.5 shrink-0" />
              <span>{t('feed.filtersToggle')}</span>
              {activePopoverFilterCount > 0 && (
                <span className="font-mono text-[11px] font-semibold tabular-nums opacity-90">
                  · {activePopoverFilterCount}
                </span>
              )}
            </Button>

            {filtersOpen && (
              <div
                role="dialog"
                aria-label={t('feed.filtersToggle')}
                className="absolute right-0 top-[calc(100%+6px)] z-40 w-[320px] max-w-[calc(100vw-1.5rem)] space-y-3.5 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-md"
              >
                {/* Content Type */}
                <div className="space-y-2">
                  <div className="text-[11px] font-medium text-muted-foreground">
                    {t('feed.filterPopoverTypeLabel')}
                  </div>
                  <div
                    className="flex flex-wrap gap-1.5"
                    role="group"
                    aria-label={t('feed.filterTypeAria')}
                  >
                    {CONTENT_TYPES.map((ct) => {
                      const active = contentType === ct;
                      return (
                        <Button
                          key={ct}
                          type="button"
                          variant={active ? 'default' : 'outline'}
                          size="xs"
                          onClick={() => setContentType(active ? 'all' : ct)}
                          aria-pressed={active}
                          className={cn(
                            'h-7 px-2.5 text-xs',
                            !active && 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          {t(`badge.type.${ct}`)}
                        </Button>
                      );
                    })}
                  </div>
                </div>

                {/* Verdict */}
                <div className="space-y-2">
                  <div className="text-[11px] font-medium text-muted-foreground">
                    {t('feed.filterPopoverVerdictLabel')}
                  </div>
                  <div
                    className="flex flex-wrap gap-1.5"
                    role="group"
                    aria-label={t('feed.filterVerdictAria')}
                  >
                    {VERDICTS.map((v) => {
                      const active = verdict === v;
                      return (
                        <Button
                          key={v}
                          type="button"
                          variant={active ? 'default' : 'outline'}
                          size="xs"
                          onClick={() => setVerdictFilter(active ? 'all' : v)}
                          aria-pressed={active}
                          className={cn(
                            'h-7 px-2.5 text-xs',
                            !active && 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          {t(`badge.verdict.${v}`)}
                        </Button>
                      );
                    })}
                  </div>
                </div>

                {/* Risk Level */}
                <div className="space-y-2">
                  <div className="text-[11px] font-medium text-muted-foreground">
                    {t('feed.filterPopoverRiskLabel')}
                  </div>
                  <div
                    className="flex flex-wrap gap-1.5"
                    role="group"
                    aria-label={t('feed.filterRiskAria')}
                  >
                    <Button
                      type="button"
                      variant={riskLevel === 'all' ? 'default' : 'outline'}
                      size="xs"
                      onClick={() => setRiskLevel('all')}
                      aria-pressed={riskLevel === 'all'}
                      className={cn(
                        'h-7 px-2.5 text-xs',
                        riskLevel !== 'all' && 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {t('feed.all')}
                    </Button>
                    {RISKS.map((r) => {
                      const active = riskLevel === r;
                      return (
                        <Button
                          key={r}
                          type="button"
                          variant={active ? 'default' : 'outline'}
                          size="xs"
                          onClick={() => setRiskLevel(active ? 'all' : r)}
                          aria-pressed={active}
                          className={cn(
                            'h-7 px-2.5 text-xs',
                            !active && 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          {t(`badge.risk.${r}`)}
                        </Button>
                      );
                    })}
                  </div>
                </div>

                <Separator />

                {/* Display Switches */}
                <div className="space-y-2.5">
                  <label
                    htmlFor="fathom-hide-skip-switch"
                    title={
                      verdict === 'skip'
                        ? t('feed.hideSkipBypassedTitle')
                        : t('feed.hideSkipTitle')
                    }
                    className={cn(
                      'flex cursor-pointer select-none items-center justify-between gap-3 text-xs',
                      verdict === 'skip' && 'opacity-55',
                    )}
                  >
                    <span className="flex items-center gap-2 font-medium text-foreground">
                      <EyeOff className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <span>{t('feed.hideSkip')}</span>
                    </span>
                    <Switch
                      id="fathom-hide-skip-switch"
                      checked={effectiveExcludeSkip}
                      onCheckedChange={handleToggleHideSkip}
                    />
                  </label>

                  <label
                    htmlFor="fathom-group-releases-switch"
                    title={t('feed.groupReleasesTitle')}
                    className="flex cursor-pointer select-none items-center justify-between gap-3 text-xs"
                  >
                    <span className="flex items-center gap-2 font-medium text-foreground">
                      <Layers className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <span>{t('feed.groupReleases')}</span>
                    </span>
                    <Switch
                      id="fathom-group-releases-switch"
                      checked={groupReleases}
                      onCheckedChange={setGroupReleases}
                    />
                  </label>
                </div>

                <Separator />

                {/* Popover Footer */}
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    {t('feed.shownCount', { count: displaySignals.length })}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={resetPopoverFilters}
                    disabled={activePopoverFilterCount === 0 && !activeTag}
                    className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                  >
                    <RotateCcw className="size-3" />
                    <span>{t('feed.filterPopoverReset')}</span>
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Slim Horizontal Trending Tags + Active Filter Chips Strip (h-9) */}
      {showTagsOrChipsStrip && (
        <div
          className="fathom-scroll flex h-9 items-center gap-1.5 overflow-x-auto border-b border-border bg-background px-3 sm:px-4"
          role="group"
          aria-label={t('feed.trendingTagsAria')}
        >
          {/* Active Dismissible Filter Chips */}
          {activePopoverFilterCount > 0 && (
            <>
              {contentType !== 'all' && (
                <button
                  type="button"
                  onClick={() => setContentType('all')}
                  className={cn(
                    badgeVariants({ variant: 'default' }),
                    'h-5 shrink-0 gap-1 rounded-full px-2 py-0 text-[11px] font-medium hover:bg-primary/90',
                  )}
                >
                  <span>{t(`badge.type.${contentType as (typeof CONTENT_TYPES)[number]}`)}</span>
                  <X className="size-2.5" />
                </button>
              )}
              {verdict !== 'all' && (
                <button
                  type="button"
                  onClick={() => setVerdictFilter('all')}
                  className={cn(
                    badgeVariants({ variant: 'default' }),
                    'h-5 shrink-0 gap-1 rounded-full px-2 py-0 text-[11px] font-medium hover:bg-primary/90',
                  )}
                >
                  <span>{t(`badge.verdict.${verdict as (typeof VERDICTS)[number]}`)}</span>
                  <X className="size-2.5" />
                </button>
              )}
              {riskLevel !== 'all' && (
                <button
                  type="button"
                  onClick={() => setRiskLevel('all')}
                  className={cn(
                    badgeVariants({ variant: 'default' }),
                    'h-5 shrink-0 gap-1 rounded-full px-2 py-0 text-[11px] font-medium hover:bg-primary/90',
                  )}
                >
                  <span>{t(`badge.risk.${riskLevel as (typeof RISKS)[number]}`)}</span>
                  <X className="size-2.5" />
                </button>
              )}
              {!hideSkip && verdict !== 'skip' && (
                <button
                  type="button"
                  onClick={() => setHideSkip(true)}
                  className={cn(
                    badgeVariants({ variant: 'secondary' }),
                    'h-5 shrink-0 gap-1 rounded-full border border-border px-2 py-0 text-[11px] font-medium hover:bg-accent',
                  )}
                >
                  <span>{t('feed.chipShowingSkip')}</span>
                  <X className="size-2.5" />
                </button>
              )}
              {!groupReleases && (
                <button
                  type="button"
                  onClick={() => setGroupReleases(true)}
                  className={cn(
                    badgeVariants({ variant: 'secondary' }),
                    'h-5 shrink-0 gap-1 rounded-full border border-border px-2 py-0 text-[11px] font-medium hover:bg-accent',
                  )}
                >
                  <span>{t('feed.chipUnfoldedReleases')}</span>
                  <X className="size-2.5" />
                </button>
              )}
              {trendingTags.length > 0 && (
                <Separator orientation="vertical" className="mx-0.5 h-3.5 shrink-0" />
              )}
            </>
          )}

          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-muted-foreground">
            <Hash className="size-3" aria-hidden="true" />
            <span>{t('feed.trendingTags')}</span>
          </span>

          {activeTag && !activeTagInTrending && (
            <button
              type="button"
              onClick={() => setTagFilter(activeTag)}
              aria-pressed
              title={t('feed.clearTagTitle', { tag: activeTag })}
              className={cn(
                badgeVariants({ variant: 'default' }),
                'h-5 shrink-0 gap-1 rounded-full px-2 py-0 font-mono text-[11px] hover:bg-primary/90',
              )}
            >
              <span>#{activeTag}</span>
              <X className="size-2.5" />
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
                className={cn(
                  badgeVariants({ variant: isActive ? 'default' : 'outline' }),
                  'h-5 shrink-0 rounded-full px-2 py-0 font-mono text-[11px] transition-colors',
                  isActive
                    ? 'font-medium hover:bg-primary/90'
                    : 'border-border/80 bg-background font-normal text-muted-foreground hover:border-foreground/30 hover:bg-accent hover:text-accent-foreground',
                )}
              >
                <span>#{tag}</span>
                <span className="text-[10px] tabular-nums opacity-60">{count}</span>
                {isActive && <X className="size-2.5" />}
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

    const inner = (
      <>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {foldedCount > 0
            ? t('feed.loadedWithFolded', {
                total: items.length,
                visible: displaySignals.length,
              })
            : t('feed.loadedCount', { count: items.length })}
        </span>

        {hasNextPage ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => void fetchNextPage()}
            disabled={isFetchingNextPage}
            className="gap-1.5 px-3"
          >
            {isFetchingNextPage && <Loader2 className="size-3 animate-spin" />}
            <span>{isFetchingNextPage ? t('feed.loadingMore') : t('feed.loadMore')}</span>
          </Button>
        ) : (
          <span className="text-[11px] text-muted-foreground/85">{t('feed.endOfFeed')}</span>
        )}
      </>
    );

    if (compactPadding) {
      return (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3.5 py-2.5 text-xs shadow-xs">
          {inner}
        </div>
      );
    }

    return (
      <Card className="flex-row flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs shadow-xs">
        {inner}
      </Card>
    );
  };

  // Loading / Error / Empty states helper
  const renderEmptyOrStatus = () => {
    if (isLoading) {
      if (viewMode === 'compact') {
        return (
          <Card className="gap-0 divide-y divide-border overflow-hidden py-0 shadow-xs">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div key={n} className="flex items-center gap-3 px-3.5 py-3">
                <Skeleton className="h-5 w-14 shrink-0 rounded-md" />
                <Skeleton className="h-5 w-8 shrink-0 rounded-md" />
                <Skeleton className="h-4 flex-1" />
                <Skeleton className="hidden h-3.5 w-24 shrink-0 md:block" />
                <Skeleton className="hidden h-3.5 w-14 shrink-0 sm:block" />
              </div>
            ))}
          </Card>
        );
      }

      if (isSplitMode) {
        return (
          <div className="space-y-2 bg-muted/25 p-2.5">
            {[1, 2, 3, 4, 5].map((n) => (
              <div
                key={n}
                className="space-y-2.5 rounded-lg border border-border bg-card p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-3.5 w-24" />
                    <Skeleton className="h-4 w-14 rounded-md" />
                  </div>
                  <Skeleton className="h-3 w-12" />
                </div>
                <Skeleton className="h-4 w-4/5" />
                <div className="space-y-1.5">
                  <Skeleton className="h-3 w-full" />
                  <Skeleton className="h-3 w-5/6" />
                </div>
                <div className="flex items-center gap-1.5 pt-0.5">
                  <Skeleton className="h-5 w-8 rounded-md" />
                  <Skeleton className="h-5 w-14 rounded-md" />
                  <Skeleton className="h-5 w-16 rounded-md" />
                </div>
              </div>
            ))}
          </div>
        );
      }

      return (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {[1, 2, 3, 4].map((n) => (
            <Card key={n} className="gap-3 p-4 shadow-xs">
              <div className="flex items-start gap-3">
                <Skeleton className="size-11 shrink-0 rounded-lg" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex gap-1.5">
                    <Skeleton className="h-5 w-14 rounded-md" />
                    <Skeleton className="h-5 w-14 rounded-md" />
                    <Skeleton className="h-5 w-16 rounded-md" />
                  </div>
                  <Skeleton className="h-4 w-5/6" />
                </div>
              </div>
              <div className="space-y-1.5">
                <Skeleton className="h-3.5 w-full" />
                <Skeleton className="h-3.5 w-11/12" />
                <Skeleton className="h-3.5 w-2/3" />
              </div>
              <Skeleton className="h-14 w-full rounded-md" />
              <div className="flex items-center justify-between border-t border-border pt-2.5">
                <Skeleton className="h-3.5 w-32" />
                <div className="flex gap-1.5">
                  <Skeleton className="h-7 w-16 rounded-md" />
                  <Skeleton className="size-7 rounded-md" />
                </div>
              </div>
            </Card>
          ))}
        </div>
      );
    }

    if (error) {
      return (
        <div
          role="alert"
          className={cn(
            'rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive',
            isSplitMode && 'm-4',
          )}
        >
          {t('feed.loadError')}
        </div>
      );
    }

    if (displaySignals.length === 0) {
      const emptyInner = (
        <div className="mx-auto flex max-w-sm flex-col items-center text-center">
          <FathomMascot variant="reading" size="lg" />
          <p className="mt-4 text-sm font-semibold tracking-tight text-foreground">
            {unreadOnly ? t('feed.emptyUnreadTitle') : t('feed.emptyTitle')}
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            {unreadOnly ? t('feed.emptyUnreadHint') : t('feed.emptyDefaultHint')}
          </p>
          {hasActiveFilters && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={resetFilters}
              className="mt-4"
            >
              {unreadOnly ? t('feed.showAllSignals') : t('feed.resetFilters')}
            </Button>
          )}
        </div>
      );

      if (isSplitMode) {
        return (
          <div className="flex min-h-[360px] flex-1 items-center justify-center p-6">
            {emptyInner}
          </div>
        );
      }

      return <Card className="p-10 text-center shadow-xs">{emptyInner}</Card>;
    }

    return null;
  };

  // =========================================================================
  // MODE 1: SPLIT READER (shadcn Mail Master-Detail on xl >= 1280px)
  // =========================================================================
  if (isSplitMode) {
    const statusView = renderEmptyOrStatus();

    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {topControlChrome}

        {statusView ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-muted/25">
            {statusView}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1">
            {/* Left Feed List (~42% on xl, full width below xl): Spaced Rounded Inbox Cards */}
            <div className="fathom-scroll w-full space-y-2 overflow-y-auto bg-muted/25 p-2.5 xl:w-[42%] xl:min-w-[360px] xl:max-w-[540px] xl:shrink-0">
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
              <div className="hidden items-center justify-between px-1.5 py-1.5 text-[11px] text-muted-foreground sm:flex">
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1">
                    <Kbd className="h-[18px] min-w-[18px] px-1 text-[10px]">j/k</Kbd>
                    <span>{t('feed.keyHintNavigate')}</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Kbd className="h-[18px] min-w-[18px] px-1 text-[10px]">o</Kbd>
                    <span>{t('feed.keyHintOpen')}</span>
                  </span>
                  {isAuthenticated && (
                    <>
                      <span className="inline-flex items-center gap-1">
                        <Kbd className="h-[18px] min-w-[18px] px-1 text-[10px]">m</Kbd>
                        <span>{t('feed.keyHintRead')}</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Kbd className="h-[18px] min-w-[18px] px-1 text-[10px]">b</Kbd>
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
            <div className="hidden min-w-0 flex-1 border-l border-border xl:block">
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
    <div className="flex min-h-0 flex-1 flex-col">
      {topControlChrome}

      <div className="flex-1 bg-muted/20 p-4">
        <div
          className={cn(
            'mx-auto w-full space-y-4',
            viewMode === 'compact' ? 'max-w-6xl' : 'max-w-[1440px]',
          )}
        >
          {statusView ? (
            statusView
          ) : viewMode === 'compact' ? (
            <Card className="gap-0 divide-y divide-border overflow-hidden py-0 shadow-xs">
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
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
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
            <div className="hidden items-center justify-between border-t border-border pt-4 text-xs text-muted-foreground sm:flex">
              <div className="flex items-center gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <KbdGroup>
                    <Kbd>j</Kbd>
                    <Kbd>k</Kbd>
                  </KbdGroup>
                  <span>{t('feed.keyHintNavigate')}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Kbd>o</Kbd>
                  <span>{t('feed.keyHintOpen')}</span>
                </span>
                {isAuthenticated && (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <Kbd>m</Kbd>
                      <span>{t('feed.keyHintRead')}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Kbd>b</Kbd>
                      <span>{t('feed.keyHintBookmark')}</span>
                    </span>
                  </>
                )}
                <span className="inline-flex items-center gap-1.5">
                  <Kbd>[</Kbd>
                  <span>{t('feed.keyHintRail')}</span>
                </span>
              </div>
              <span className="font-mono tabular-nums">
                {t('feed.shownCount', { count: displaySignals.length })}
              </span>
            </div>
          )}
        </div>
      </div>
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
    <Button
      type="button"
      variant={expanded ? 'secondary' : 'outline'}
      size="xs"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-expanded={expanded}
      aria-label={
        expanded ? t('feed.moreReleasesCollapseAria') : t('feed.moreReleasesExpandAria')
      }
      className={cn(
        'h-5 gap-1 px-1.5 text-[11px] leading-none',
        expanded
          ? 'border border-primary/40 text-foreground'
          : 'text-muted-foreground hover:text-foreground',
      )}
    >
      <Layers className="size-3 shrink-0" />
      <span>
        {count === 1 ? t('feed.moreReleasesSingle') : t('feed.moreReleases', { count })}
      </span>
      <ChevronDown
        className={cn('size-3 shrink-0 transition-transform', expanded && 'rotate-180')}
      />
    </Button>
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
      ? 'mt-2.5 divide-y divide-border/70 overflow-hidden rounded-md border border-border bg-muted/40'
      : mode === 'split'
        ? 'mt-1.5 divide-y divide-border/70 overflow-hidden rounded-lg border border-border/80 bg-card/90 shadow-xs'
        : 'divide-y divide-border/70 border-t border-border/70 bg-muted/35 pl-7';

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
              className={cn(
                'relative flex w-full items-start gap-2 px-3 py-2 text-left transition-colors',
                isSelected ? 'bg-accent' : 'hover:bg-accent/60',
              )}
            >
              {isSelected && (
                <span
                  className="absolute bottom-0 left-0 top-0 w-[2px] bg-primary"
                  aria-hidden="true"
                />
              )}
              <Badge
                variant={getScoreVariant(relScore)}
                className="mt-0.5 h-4 shrink-0 px-1 py-0 font-mono text-[10px] font-semibold leading-none tabular-nums"
              >
                {relScore}
              </Badge>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-xs font-medium text-foreground">{rel.title}</span>
                  <time
                    dateTime={rel.publishedAt}
                    title={formatDateTime(rel.publishedAt, locale)}
                    className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground"
                  >
                    {relTime}
                  </time>
                </div>
                {relSummary && (
                  <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">
                    {relSummary}
                  </p>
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
            className="flex items-center gap-2.5 px-3 py-2 text-xs transition-colors hover:bg-accent/70"
          >
            <Badge
              variant={getScoreVariant(relScore)}
              className="h-4 shrink-0 px-1 py-0 font-mono text-[10px] font-semibold leading-none tabular-nums"
            >
              {relScore}
            </Badge>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="truncate font-medium text-foreground">{rel.title}</span>
                {relSummary && (
                  <span className="hidden truncate text-[11px] text-muted-foreground sm:inline">
                    {relSummary}
                  </span>
                )}
              </div>
            </div>
            <time
              dateTime={rel.publishedAt}
              title={formatDateTime(rel.publishedAt, locale)}
              className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground"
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
      className={cn(
        'group relative cursor-pointer overflow-hidden rounded-lg border p-3.5 transition-colors',
        selected
          ? 'border-foreground/25 bg-accent shadow-xs ring-1 ring-foreground/10'
          : 'border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:bg-accent/50',
        showReadState && !selected && 'opacity-75',
      )}
    >
      {/* Crisp 3px left primary bar when selected */}
      {selected && (
        <span
          className="absolute bottom-0 left-0 top-0 w-[3px] bg-primary"
          aria-hidden="true"
        />
      )}

      {/* Top Metadata Row: Unread dot + Source + Provenance + Time */}
      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <div className="flex min-w-0 items-center gap-2">
          {isAuthenticated && (
            <span
              className={cn(
                'size-1.5 shrink-0 rounded-full',
                item.note.isRead ? 'bg-transparent' : 'bg-primary',
              )}
              title={item.note.isRead ? t('feed.read') : t('feed.unread')}
            />
          )}
          <span className="truncate font-medium text-foreground/85">{item.sourceName}</span>
          <ProvenanceBadge provenance={item.provenance} />
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isAuthenticated && item.note.isBookmarked && (
            <Bookmark className="size-3 fill-current text-foreground" aria-label={t('feed.saved')} />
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
        className={cn(
          'mt-1.5 line-clamp-2 text-[14px] leading-snug tracking-tight',
          showReadState ? 'font-medium text-foreground/85' : 'font-semibold text-foreground',
        )}
      >
        {item.title}
      </h3>

      {/* Crisp 2-line Summary */}
      {summary && (
        <p className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-foreground/80">
          {summary}
        </p>
      )}

      {/* Distinct Top Highlight Snippet */}
      {topHighlight && (
        <div className="mt-1.5 flex items-start gap-1.5 text-[11.5px] leading-snug text-muted-foreground">
          <span
            className="mt-1.5 size-1.5 shrink-0 rounded-full bg-foreground/45"
            aria-hidden="true"
          />
          <span className="line-clamp-1">{topHighlight}</span>
        </div>
      )}

      {/* Bottom Pill Strip: Score + Verdict + Risk + Clickable #tags + Folded Releases + Metrics */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <Badge
          variant={getScoreVariant(score)}
          className="h-5 px-1.5 py-0 font-mono text-[11px] font-semibold leading-none tabular-nums"
          title={t('feed.compactScoreTitle', { score })}
        >
          {score}
        </Badge>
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
              className={cn(
                badgeVariants({ variant: isActive ? 'default' : 'outline' }),
                'h-5 px-1.5 py-0 font-mono text-[10.5px] leading-none transition-colors',
                !isActive &&
                  'bg-background font-normal text-muted-foreground hover:border-foreground/30 hover:bg-accent hover:text-accent-foreground',
              )}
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
          <span className="ml-auto inline-flex items-center gap-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
            <Star className="size-3" />
            {stars.toLocaleString()}
          </span>
        )}
        {hfUpvotes !== null && hfUpvotes > 0 && (
          <span className="ml-auto inline-flex items-center gap-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
            <ArrowUp className="size-3" />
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
    <Card
      ref={setRef}
      role="article"
      onClick={onSelect}
      className={cn(
        'relative justify-between gap-3.5 rounded-xl p-4 shadow-xs transition-[border-color,box-shadow] sm:p-5',
        showReadState && 'opacity-75',
        selected
          ? 'border-foreground/30 ring-1 ring-foreground/15'
          : 'hover:border-foreground/20 hover:shadow-sm',
      )}
    >
      {/* Subtle unread indicator bar */}
      {isAuthenticated && !item.note.isRead && (
        <span
          className="absolute bottom-4 left-0 top-4 w-[2px] rounded-r bg-primary"
          aria-hidden="true"
        />
      )}

      <div className="space-y-2.5">
        <CardHeader className="block p-0">
          <div className="flex items-start gap-3">
            <ScoreDial score={item.analysis?.score} />

            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <VerdictBadge verdict={item.analysis?.verdict} />
                <ContentTypeBadge type={item.contentType} />
                <ProvenanceBadge provenance={item.provenance} />
                {security && (security.risk_level !== 'low' || security.has_skill_md) && (
                  <SecurityBadge
                    riskLevel={security.risk_level}
                    hasSkillMd={security.has_skill_md}
                  />
                )}
              </div>

              <Link
                to={`/items/${item.id}`}
                className={cn(
                  'fathom-link block text-[15px] leading-snug tracking-tight',
                  showReadState
                    ? 'font-medium text-foreground/90'
                    : 'font-semibold text-foreground',
                )}
              >
                {item.title}
              </Link>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-2.5 p-0">
          {/* Compelling 2-3 Line Summary */}
          {summary && (
            <p className="line-clamp-3 text-[13px] leading-relaxed text-foreground/85">{summary}</p>
          )}

          {/* Top 2 Engineering Highlights in subtle tinted box */}
          {highlights.length > 0 && (
            <ul className="space-y-1.5 rounded-md border border-border/70 bg-muted/45 px-3 py-2 text-xs leading-relaxed text-foreground/85">
              {highlights.map((h, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span
                    className="mt-1.5 size-1.5 shrink-0 rounded-full bg-foreground/45"
                    aria-hidden="true"
                  />
                  <span className="line-clamp-2">{h}</span>
                </li>
              ))}
            </ul>
          )}

          {/* Fit Scenario One-Liner */}
          {fitScenario && (
            <p className="line-clamp-1 text-[11.5px] leading-snug text-muted-foreground">
              <span className="font-medium text-foreground/80">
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
                    className={cn(
                      badgeVariants({ variant: isActive ? 'default' : 'secondary' }),
                      'h-5 border-border/70 px-1.5 py-0 font-mono text-[11px] leading-none transition-colors',
                      !isActive &&
                        'font-normal text-muted-foreground hover:border-foreground/30 hover:bg-accent hover:text-accent-foreground',
                    )}
                  >
                    #{tag}
                  </button>
                );
              })}
            </div>
          )}
        </CardContent>
      </div>

      {/* Footer Metadata, Folded Releases & Quick Actions */}
      <CardFooter className="block p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
            <span className="max-w-[160px] truncate font-medium text-foreground">
              {item.sourceName}
            </span>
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
                <Star className="size-3" />
                {stars.toLocaleString()}
              </span>
            )}
            {hnPoints !== null && hnPoints > 0 && (
              <span className="inline-flex items-center gap-0.5 font-mono text-[11px] tabular-nums">
                <Flame className="size-3" />
                {t('feed.hnPoints', { points: hnPoints })}
              </span>
            )}
            {hfUpvotes !== null && hfUpvotes > 0 && (
              <span className="inline-flex items-center gap-0.5 font-mono text-[11px] tabular-nums">
                <ArrowUp className="size-3" />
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
                <Button
                  type="button"
                  variant={item.note.isBookmarked ? 'default' : 'outline'}
                  size="xs"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleBookmark();
                  }}
                  className={cn(
                    !item.note.isBookmarked && 'text-muted-foreground hover:text-foreground',
                  )}
                  title={
                    item.note.isBookmarked
                      ? t('feed.removeBookmarkTitle')
                      : t('feed.bookmarkToLibraryTitle')
                  }
                >
                  <Bookmark
                    className={cn('size-3', item.note.isBookmarked && 'fill-current')}
                  />
                  <span>{item.note.isBookmarked ? t('feed.saved') : t('feed.save')}</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleRead();
                  }}
                  className="size-7 text-muted-foreground hover:text-foreground"
                  title={item.note.isRead ? t('feed.markUnreadTitle') : t('feed.markReadTitle')}
                >
                  {item.note.isRead ? (
                    <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Circle className="size-3.5" />
                  )}
                </Button>
              </>
            )}

            <a
              href={item.canonicalUrl}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              className={cn(
                buttonVariants({ variant: 'outline', size: 'icon-sm' }),
                'size-7 text-muted-foreground hover:text-foreground',
              )}
              title={t('feed.openCanonicalTitle')}
            >
              <ExternalLink className="size-3.5" />
            </a>
          </div>
        </div>

        {releasesExpanded && olderReleases.length > 0 && (
          <FoldedReleasesDrawer releases={olderReleases} mode="cards" />
        )}
      </CardFooter>
    </Card>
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
      className={cn(
        'group flex items-center gap-2.5 px-3.5 py-2.5 text-sm transition-colors',
        showReadState && 'opacity-70',
        selected ? 'bg-accent/70 ring-1 ring-inset ring-primary' : 'hover:bg-muted/45',
      )}
    >
      {/* Unread Dot */}
      {isAuthenticated && (
        <span
          className={cn(
            'size-1.5 shrink-0 rounded-full',
            item.note.isRead ? 'bg-transparent' : 'bg-primary',
          )}
          title={item.note.isRead ? t('feed.read') : t('feed.unread')}
        />
      )}

      {/* Verdict Pill */}
      <div className="hidden shrink-0 sm:block">
        <VerdictBadge verdict={item.analysis?.verdict} />
      </div>

      {/* Compact Score */}
      <Badge
        variant={getScoreVariant(score)}
        className="h-5 w-8 shrink-0 justify-center px-0 py-0 font-mono text-[11px] font-semibold leading-none tabular-nums"
        title={t('feed.compactScoreTitle', { score })}
      >
        {score}
      </Badge>

      {/* Title + Inline Truncated Summary Snippet */}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-2">
          <Link
            to={`/items/${item.id}`}
            className={cn(
              'fathom-link truncate text-[13.5px]',
              summary ? 'max-w-[55%] shrink-0 sm:max-w-[46%]' : 'min-w-0 flex-1',
              showReadState ? 'font-normal text-foreground/85' : 'font-semibold text-foreground',
            )}
          >
            {item.title}
          </Link>
          {summary && (
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {summary}
            </span>
          )}
        </div>
        <div className="mt-0.5 flex items-center gap-2.5 text-[11px] text-muted-foreground sm:hidden">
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
        className="hidden max-w-[140px] shrink-0 truncate text-xs text-muted-foreground md:block"
        title={item.sourceName}
      >
        {item.sourceName}
      </span>

      {/* Date */}
      <time
        dateTime={item.publishedAt}
        title={formatDateTime(item.publishedAt, locale)}
        className="hidden w-16 shrink-0 text-right font-mono text-[11px] tabular-nums text-muted-foreground sm:block"
      >
        {formatRelativeDate(item.publishedAt, locale)}
      </time>

      {/* Quick Actions */}
      <div className="flex shrink-0 items-center gap-0.5">
        {isAuthenticated && (
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={(e) => {
                e.stopPropagation();
                onToggleBookmark();
              }}
              className={cn(
                'size-7',
                item.note.isBookmarked
                  ? 'text-foreground'
                  : 'text-muted-foreground opacity-70 hover:text-foreground hover:opacity-100',
              )}
              title={
                item.note.isBookmarked
                  ? t('feed.removeBookmarkTitle')
                  : t('feed.bookmarkShortTitle')
              }
            >
              <Bookmark
                className={cn('size-3.5', item.note.isBookmarked && 'fill-current')}
              />
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={(e) => {
                e.stopPropagation();
                onToggleRead();
              }}
              className="size-7 text-muted-foreground opacity-70 hover:text-foreground hover:opacity-100"
              title={item.note.isRead ? t('feed.markUnreadTitle') : t('feed.markReadTitle')}
            >
              {item.note.isRead ? (
                <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Circle className="size-3.5" />
              )}
            </Button>
          </>
        )}

        <a
          href={item.canonicalUrl}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'icon-sm' }),
            'size-7 text-muted-foreground opacity-70 hover:text-foreground hover:opacity-100',
          )}
          title={t('feed.openCanonicalTitle')}
        >
          <ExternalLink className="size-3.5" />
        </a>
      </div>
    </article>
  );
}
