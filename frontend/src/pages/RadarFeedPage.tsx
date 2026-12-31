import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownWideNarrow,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  ExternalLink,
  EyeOff,
  Languages,
  Layers,
  Loader2,
  MessageSquare,
  RotateCcw,
  Rss,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { api, API_BASE, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { copyTextToClipboard } from '../lib/clipboard';
import { canResultsIncludeSkipped, resolveFeedCountState } from '../lib/feedCount';
import { useI18n } from '../lib/i18n';
import {
  formatCompactRelativeDate,
  formatDateTime,
  formatShortDate,
} from '../lib/packs';
import { useReadState } from '../lib/readState';
import { buildCuratedRssUrl, localeToRssLang, normalizeRssQuery } from '../lib/rss';
import { buildItemLinkState, type ItemNavigationState } from '../lib/navigation';
import { usePageMeta } from '../lib/usePageMeta';
import {
  extractDisplayDomain,
  formatCompactNumber,
  formatShortSourceName,
  getLocalizedSummary,
  getLocalizedTitle,
  getSemanticCategory,
  groupSignalItems,
  type DisplaySignal,
} from '../lib/signals';
import { cn } from '../lib/utils';
import { useWorkbench } from '../lib/workbench';
import type { ItemCard } from '../types';
import { FathomMascot } from '../components/FathomMascot';
import { ResonanceBadgeChip, ResonanceRelatedList } from '../components/ResonancePanel';
import { SearchBox } from '../components/SearchBox';
import { SourceAvatar } from '../components/SourceAvatar';

const SplitPreviewPane = lazy(() =>
  import('../components/SplitPreviewPane').then((m) => ({ default: m.SplitPreviewPane })),
);

function SplitPreviewFallback() {
  return (
    <div className="flex h-full flex-col gap-4 p-6" aria-busy="true">
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-4 w-44" />
        <Skeleton className="h-7 w-24 rounded-md" />
      </div>
      <Skeleton className="h-6 w-4/5" />
      <div className="space-y-2 pt-2">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-3/4" />
      </div>
      <Skeleton className="mt-2 h-36 w-full rounded-xl" />
    </div>
  );
}
import {
  badgeVariants,
  Button,
  buttonVariants,
  Card,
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
const HIDE_READ_STORAGE_KEY = 'fathom_hide_read_v1';
const GROUP_RELEASES_STORAGE_KEY = 'fathom_group_releases';
const FEED_DAYS_STORAGE_KEY = 'fathom_feed_days_v2';
const GUIDE_DISMISSED_STORAGE_KEY = 'fathom_guide_dismissed_v1';
const PAGE_SIZE = 40;
const DESKTOP_SPLIT_MEDIA_QUERY = '(min-width: 1280px)';

function useIsDesktopSplit(): boolean {
  const [isDesktopSplit, setIsDesktopSplit] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia(DESKTOP_SPLIT_MEDIA_QUERY).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia(DESKTOP_SPLIT_MEDIA_QUERY);
    const handleChange = (event: MediaQueryListEvent) => {
      setIsDesktopSplit(event.matches);
    };
    setIsDesktopSplit(mql.matches);
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handleChange);
      return () => mql.removeEventListener('change', handleChange);
    }
    mql.addListener(handleChange);
    return () => mql.removeListener(handleChange);
  }, []);

  return isDesktopSplit;
}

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

function ScorePill({ score, title }: { score: number; title: string }) {
  const tone =
    score >= 75
      ? 'bg-emerald-500/10 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300'
      : score >= 55
        ? 'bg-amber-500/10 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300'
        : 'bg-muted text-muted-foreground';
  return (
    <span
      title={title}
      className={cn(
        'inline-flex h-5 min-w-[26px] shrink-0 items-center justify-center rounded-md px-1.5 font-mono text-[11px] font-semibold leading-none tabular-nums',
        tone,
      )}
    >
      {score}
    </span>
  );
}

const CONTENT_TYPES = ['skill', 'harness', 'agent', 'repo', 'article'] as const;
const VERDICTS = ['must_read', 'skim', 'skip'] as const;
const RISKS = ['low', 'medium', 'high'] as const;

const CHANNEL_TABS: ReadonlyArray<{
  code: 'all' | 'ai_agent' | 'ai_engineering' | 'oss_design';
  labelKey:
    | 'feed.allTab'
    | 'feed.channelAiAgent'
    | 'feed.channelAiEngineering'
    | 'feed.channelOssDesign';
}> = [
  { code: 'all', labelKey: 'feed.allTab' },
  { code: 'ai_agent', labelKey: 'feed.channelAiAgent' },
  { code: 'ai_engineering', labelKey: 'feed.channelAiEngineering' },
  { code: 'oss_design', labelKey: 'feed.channelOssDesign' },
];

export function RadarFeedPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const itemLinkState = useMemo(
    () => buildItemLinkState(location.pathname, location.search),
    [location.pathname, location.search],
  );
  const { isAuthenticated, isAdmin, requireAuth, requireAdmin, loginModalOpen } = useAuth();
  const { locale, t } = useI18n();
  usePageMeta({
    title:
      locale === 'zh-CN'
        ? 'Fathom — AI 工程与开发者信号雷达 · 双语验货与精选 RSS'
        : 'Fathom — AI Engineering & Developer Signal Radar',
    description:
      locale === 'zh-CN'
        ? '免费、无广告的 AI 工程与开发者信号雷达：每 15 分钟追踪 50+ AI 与开发者信源，AI 打分去水，提供中英双语大白话拆解与精选 RSS 订阅。'
        : 'Free, ad-free bilingual AI engineering and developer signal radar tracking 50+ AI labs, GitHub, and HN sources with AI scoring, bilingual summaries, and curated RSS.',
    canonicalPath: '/',
  });
  const { localReadIds, isItemRead, markItemRead, clearLocalRead } = useReadState();
  const queryClient = useQueryClient();
  const {
    viewMode,
    unreadOnly,
    setUnreadOnly,
    search,
    setSearch,
    searchInputRef,
    ingestOpen,
    shortcutsOpen,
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
  const [hideRead, setHideRead] = useState<boolean>(() => {
    try {
      return localStorage.getItem(HIDE_READ_STORAGE_KEY) === 'true';
    } catch {
      return false;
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
  const [pinnedVisibleId, setPinnedVisibleId] = useState<number | null>(null);
  const [expandedReleaseIds, setExpandedReleaseIds] = useState<Set<number>>(() => new Set());
  const [expandedResonanceIds, setExpandedResonanceIds] = useState<Set<number>>(() => new Set());
  const [filtersOpen, setFiltersOpen] = useState(false);
  const isDesktopSplit = useIsDesktopSplit();
  const [guideDismissed, setGuideDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(GUIDE_DISMISSED_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const filterPopoverRef = useRef<HTMLDivElement | null>(null);
  const [rssCopied, setRssCopied] = useState(false);
  const rssCopyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rssCopyTimerRef.current !== null) {
        window.clearTimeout(rssCopyTimerRef.current);
      }
    };
  }, []);

  const normalizedRssQuery = normalizeRssQuery(search);
  const hasCustomRssScope = pack !== 'all' || Boolean(normalizedRssQuery);

  const handleCopyRadarRss = async () => {
    const url = buildCuratedRssUrl({
      apiBase: API_BASE,
      lang: localeToRssLang(locale),
      pack,
      q: normalizedRssQuery,
    });
    const ok = await copyTextToClipboard(url);
    if (!ok) return;
    setRssCopied(true);
    setBannerMessage(
      t(hasCustomRssScope ? 'rss.customCopiedNotice' : 'rss.curatedCopiedNotice', { url }),
    );
    if (rssCopyTimerRef.current !== null) {
      window.clearTimeout(rssCopyTimerRef.current);
    }
    rssCopyTimerRef.current = window.setTimeout(() => {
      setRssCopied(false);
      rssCopyTimerRef.current = null;
    }, 2000);
  };

  const dismissGuide = () => {
    setGuideDismissed(true);
    try {
      localStorage.setItem(GUIDE_DISMISSED_STORAGE_KEY, 'true');
    } catch {
      // ignore
    }
  };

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
    try {
      localStorage.setItem(HIDE_SKIP_STORAGE_KEY, String(hideSkip));
    } catch {
      // ignore
    }
  }, [hideSkip]);

  useEffect(() => {
    try {
      localStorage.setItem(HIDE_READ_STORAGE_KEY, String(hideRead));
    } catch {
      // ignore
    }
  }, [hideRead]);

  useEffect(() => {
    try {
      localStorage.setItem(GROUP_RELEASES_STORAGE_KEY, String(groupReleases));
    } catch {
      // ignore
    }
  }, [groupReleases]);

  const effectiveExcludeSkip = hideSkip && verdict !== 'skip';

  const { data: stats, isLoading: isStatsLoading } = useQuery({
    queryKey: ['stats'],
    queryFn: api.getStatsSummary,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  const { data: trendingTags = [] } = useQuery({
    queryKey: ['stats', 'tags', 7, 10],
    queryFn: () => api.getTrendingTags({ days: 7, limit: 10 }),
    enabled: filtersOpen || Boolean(activeTag),
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  const { data: allSources = [] } = useQuery({
    queryKey: ['sources', 'all'],
    queryFn: () => api.listSources('all'),
    enabled: sourceId !== null,
    staleTime: 5 * 60 * 1000,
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

  const groupedSignals = useMemo<DisplaySignal[]>(
    () => groupSignalItems(items, groupReleases),
    [items, groupReleases],
  );

  const displaySignals = useMemo<DisplaySignal[]>(() => {
    if (!hideRead) return groupedSignals;
    return groupedSignals.filter(
      (sig) => !isItemRead(sig.primary) || sig.primary.id === pinnedVisibleId,
    );
  }, [groupedSignals, hideRead, isItemRead, pinnedVisibleId]);

  const hiddenReadCount = Math.max(0, groupedSignals.length - displaySignals.length);
  const isInboxZero = hideRead && groupedSignals.length > 0 && displaySignals.length === 0;

  const includesSkipped = canResultsIncludeSkipped(verdict, hideSkip);

  const feedCountState = useMemo(
    () =>
      resolveFeedCountState({
        isLoadingItems: isLoading,
        isLoadingStats: isStatsLoading,
        hasError: Boolean(error),
        currentCount: displaySignals.length,
        loadedRawCount: items.length,
        hasNextPage: Boolean(hasNextPage),
        stats,
        pack,
        sourceId,
        includesSkipped,
      }),
    [
      isLoading,
      isStatsLoading,
      error,
      displaySignals.length,
      items.length,
      hasNextPage,
      stats,
      pack,
      sourceId,
      includesSkipped,
    ],
  );

  const feedCountDisplay = useMemo<{ text: string; title?: string } | null>(() => {
    switch (feedCountState.kind) {
      case 'ratio':
        return {
          text: t(feedCountState.hasMore ? 'feed.viewCountRatioMore' : 'feed.viewCountRatio', {
            current: feedCountState.current,
            total: feedCountState.total,
          }),
          title: t('feed.viewCountRatioTitle', {
            current: feedCountState.current,
            total: feedCountState.total,
          }),
        };
      case 'incl_skipped':
        return {
          text: t(
            feedCountState.hasMore ? 'feed.viewCountInclSkippedMore' : 'feed.viewCountInclSkipped',
            { count: feedCountState.count },
          ),
          title: t('feed.viewCountInclSkippedTitle', { count: feedCountState.count }),
        };
      case 'current_only':
        return {
          text: t(feedCountState.hasMore ? 'feed.viewCountMore' : 'feed.viewCount', {
            count: feedCountState.count,
          }),
        };
      case 'loading':
      case 'hidden':
        return null;
    }
  }, [feedCountState, t]);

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
    hideRead,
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
    setPinnedVisibleId(null);
    setExpandedReleaseIds(new Set());
    setExpandedResonanceIds(new Set());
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
    mutationFn: () => api.reanalyzeBatch({ limit: 15, onlyMissingBilingual: true }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
      void queryClient.invalidateQueries({ queryKey: ['item'] });
      const remaining = res.remainingMissingBilingual ?? res.remaining;
      if (res.updated === 0 && remaining === 0) {
        setBannerMessage(t('admin.reanalyzeBatchEmpty'));
      } else if (remaining > 0) {
        setBannerMessage(
          t('admin.reanalyzeBatchProgress', {
            updated: res.updated,
            remaining,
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
    const nextRead = !isItemRead(item);
    if (hideRead && nextRead && pinnedVisibleId === item.id) {
      setPinnedVisibleId(null);
    }
    markItemRead(item.id, nextRead);
  };

  const handleToggleHideRead = (next?: boolean) => {
    setPinnedVisibleId(null);
    setHideRead((prev) => (typeof next === 'boolean' ? next : !prev));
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

  const toggleExpandedResonance = (primaryId: number) => {
    setExpandedResonanceIds((prev) => {
      const next = new Set(prev);
      if (next.has(primaryId)) {
        next.delete(primaryId);
      } else {
        next.add(primaryId);
      }
      return next;
    });
  };

  // Keyboard shortcuts handler (j/ArrowDown, k/ArrowUp, o, Enter, m, u, b, /, Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (loginModalOpen || ingestOpen || shortcutsOpen) return;
      if (typeof document !== 'undefined' && document.querySelector('[aria-modal="true"]')) return;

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

      if (e.key === 'u') {
        e.preventDefault();
        setPinnedVisibleId(null);
        setHideRead((prev) => !prev);
        return;
      }

      if (displaySignals.length === 0) return;

      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        setPreviewOverrideId(null);
        setPinnedVisibleId(null);
        if (selectedIndex < 0) {
          setSelectedIndex(0);
          return;
        }
        const currentSignal = displaySignals[selectedIndex];
        if (currentSignal) {
          const willHideCurrent = hideRead && !isItemRead(currentSignal.primary);
          markItemRead(currentSignal.primary.id, true);
          if (willHideCurrent) {
            const remaining = displaySignals.length - 1;
            setSelectedIndex(remaining <= 0 ? -1 : Math.min(selectedIndex, remaining - 1));
            return;
          }
        }
        setSelectedIndex((prev) =>
          prev < 0 ? 0 : Math.min(prev + 1, displaySignals.length - 1),
        );
        return;
      }

      if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        setPreviewOverrideId(null);
        setPinnedVisibleId(null);
        setSelectedIndex((prev) => (prev <= 0 ? 0 : prev - 1));
        return;
      }

      const activeItem =
        (previewOverrideId !== null ? items.find((i) => i.id === previewOverrideId) : null) ??
        (selectedIndex >= 0 && selectedIndex < displaySignals.length
          ? displaySignals[selectedIndex].primary
          : null);
      if (!activeItem) return;

      if (e.key === 'o') {
        e.preventDefault();
        markItemRead(activeItem.id, true);
        if (activeItem.canonicalUrl) {
          window.open(activeItem.canonicalUrl, '_blank', 'noopener,noreferrer');
        }
        return;
      }

      if (e.key === 'Enter') {
        if (e.target instanceof HTMLElement && e.target.closest('a, button')) {
          return;
        }
        e.preventDefault();
        markItemRead(activeItem.id, true);
        navigate(`/items/${activeItem.id}`, { state: itemLinkState });
        return;
      }

      if (e.key === 'm') {
        e.preventDefault();
        const nextRead = !isItemRead(activeItem);
        if (hideRead && nextRead && pinnedVisibleId === activeItem.id) {
          setPinnedVisibleId(null);
        }
        markItemRead(activeItem.id, nextRead);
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
    pinnedVisibleId,
    hideRead,
    isItemRead,
    markItemRead,
    navigate,
    itemLinkState,
    isAuthenticated,
    requireAuth,
    toggleNoteMutation,
    loginModalOpen,
    ingestOpen,
    shortcutsOpen,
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

  const clearSourceFilter = () => {
    const params = new URLSearchParams(searchParams);
    params.delete('sourceId');
    setSearchParams(params);
  };

  const setChannelPack = (nextPack: 'all' | 'ai_agent' | 'ai_engineering' | 'oss_design') => {
    if (sourceId === null && pack === nextPack) return;
    const params = new URLSearchParams(searchParams);
    params.delete('sourceId');
    if (nextPack === 'all') {
      params.delete('pack');
    } else {
      params.set('pack', nextPack);
    }
    setSearchParams(params);
  };

  const activeChannelTab = sourceId !== null ? null : pack;

  const handleToggleHideSkip = () => {
    if (verdict === 'skip') {
      setHideSkip(true);
      setVerdictFilter('all');
      return;
    }
    setHideSkip((prev) => !prev);
  };

  const hasActiveFilters =
    sourceId !== null ||
    contentType !== 'all' ||
    verdict !== 'all' ||
    riskLevel !== 'all' ||
    days !== 'all' ||
    activeTag.length > 0 ||
    unreadOnly ||
    hideRead ||
    search.trim().length > 0;

  const activePopoverFilterCount =
    (contentType !== 'all' ? 1 : 0) +
    (verdict !== 'all' ? 1 : 0) +
    (riskLevel !== 'all' ? 1 : 0) +
    (activeTag.length > 0 ? 1 : 0) +
    (!hideSkip && verdict !== 'skip' ? 1 : 0) +
    (hideRead ? 1 : 0) +
    (!groupReleases ? 1 : 0);

  const resetPopoverFilters = () => {
    setContentType('all');
    setRiskLevel('all');
    setHideSkip(true);
    setHideRead(false);
    setPinnedVisibleId(null);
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
    setHideRead(false);
    setPinnedVisibleId(null);
    setGroupReleases(true);
    setUnreadOnly(false);
    setSearch('');
    const params = new URLSearchParams(searchParams);
    params.delete('sourceId');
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
  const foldedCount = items.length - groupedSignals.length;
  const visibleTrendingTags = trendingTags.slice(0, 10);

  const activeSourceLabel = useMemo(() => {
    if (sourceId === null) return null;
    const matched = allSources.find((s) => s.id === sourceId);
    const raw = matched?.name || items[0]?.sourceName;
    return raw
      ? formatShortSourceName(raw, locale)
      : t('feed.fallbackSourceName', { id: sourceId });
  }, [sourceId, allSources, items, locale, t]);

  const activeTimeWindowLabel = useMemo(() => {
    if (days === '30') return locale === 'zh-CN' ? '近 30 天' : 'Last 30d';
    if (locale === 'en') {
      if (days === '1') return 'Last 24h';
      if (days === '3') return 'Last 3d';
      if (days === '7') return 'Last 7d';
    }
    const matched = TIME_WINDOWS.find((w) => w.value === days);
    return matched ? t(matched.labelKey) : t('feed.time24h');
  }, [days, locale, t]);

  const isSparseSearchInNarrowWindow =
    !isLoading &&
    !error &&
    search.trim().length > 0 &&
    days !== 'all' &&
    displaySignals.length < 3;

  const isEmptySourceInNarrowWindow =
    !isLoading &&
    !error &&
    sourceId !== null &&
    search.trim().length === 0 &&
    days !== 'all' &&
    displaySignals.length === 0;

  const renderSparseSearchBanner = () => {
    if (!isSparseSearchInNarrowWindow || displaySignals.length === 0) return null;
    return (
      <div
        role="status"
        data-testid="sparse-search-rescue-banner"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-muted/45 px-3.5 py-2.5 text-xs text-foreground"
      >
        <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
          <Search className="size-3.5 shrink-0 text-foreground/75" aria-hidden="true" />
          <span>
            {t('feed.sparseSearchHint', {
              window: activeTimeWindowLabel,
              count: displaySignals.length,
            })}
          </span>
        </span>
        <Button
          type="button"
          variant="default"
          size="xs"
          onClick={() => setTimeWindow('all')}
          className="h-7 shrink-0 rounded-full px-3 text-xs font-medium"
        >
          {t('feed.sparseSearchAction')}
        </Button>
      </div>
    );
  };

  // Unified Horizontal Channel Tabs + Single Slim Control Bar + Filter Popover
  const topControlChrome = (
    <div className="w-full min-w-0 shrink-0 bg-background">
      {/* Horizontal Channel Tabs (Desktop + Mobile flick-scrollable, 0px page overflow) */}
      <div
        data-testid="channel-tabs-bar"
        className="w-full min-w-0 border-b border-border/70 bg-background"
      >
        <div
          role="tablist"
          aria-label={t('feed.channelsAria')}
          className="no-scrollbar flex w-full min-w-0 flex-nowrap items-center gap-4 overflow-x-auto px-3 sm:gap-5 sm:px-4"
        >
          {CHANNEL_TABS.map((tab) => {
            const isActive = activeChannelTab === tab.code;
            return (
              <button
                key={tab.code}
                type="button"
                role="tab"
                aria-selected={isActive}
                data-active={isActive ? 'true' : 'false'}
                data-testid={`channel-tab-${tab.code}`}
                onClick={() => setChannelPack(tab.code)}
                className={cn(
                  'relative inline-flex h-10 shrink-0 items-center whitespace-nowrap px-0.5 text-[13px] transition-colors outline-none focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring/50',
                  isActive
                    ? 'font-semibold text-foreground'
                    : 'font-medium text-muted-foreground hover:text-foreground',
                )}
              >
                <span>{t(tab.labelKey)}</span>
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-foreground"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Mobile Search + Unread Toggle (since top header hides search on < md) */}
      <div className="flex items-center gap-2 border-b border-border/70 px-3 py-1.5 md:hidden">
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder={t('feed.searchPlaceholder')}
          containerClassName="min-w-0 flex-1"
          inputClassName="h-9"
        />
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

      {/* Single Slim, Quiet Control Bar (guaranteed 1 single row on mobile < 640px) */}
      <div className="flex flex-nowrap items-center justify-between gap-1.5 border-b border-border/80 px-3 py-1.5 sm:flex-wrap sm:gap-2 sm:px-4">
        {/* Left: Compact Time-Window Select (< sm) | Segmented Time-Window Tabs (sm+) + Truthful View Count (xl+) + Active Tag Chip (sm+) */}
        <div className="flex min-w-0 items-center gap-2 sm:flex-wrap sm:gap-2.5">
          {/* Mobile (< 640px) Compact Time Window Select */}
          <select
            value={days}
            onChange={(e) => {
              const parsed = parseTimeWindow(e.target.value);
              if (parsed) setTimeWindow(parsed);
            }}
            aria-label={t('feed.timeWindowAria')}
            className="h-8 shrink-0 rounded-md border border-input bg-background px-2 text-xs font-medium text-foreground shadow-xs outline-none transition-[color,box-shadow] hover:bg-accent focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30 dark:hover:bg-input/50 sm:hidden"
          >
            {TIME_WINDOWS.map((win) => (
              <option key={win.value} value={win.value}>
                {t(win.labelKey)}
              </option>
            ))}
          </select>

          {/* Tablet / Desktop (sm+) Sleek 4-Option Segmented Tabs */}
          <Tabs
            value={days}
            onValueChange={(next) => {
              const parsed = parseTimeWindow(next);
              if (parsed) setTimeWindow(parsed);
            }}
            className="hidden sm:block"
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

          {/* Filtered vs Total Valid Signal Count (sm+; mobile displays in compact strip below) */}
          {feedCountState.kind === 'loading' ? (
            <Skeleton
              className="hidden h-3.5 w-20 shrink-0 rounded sm:inline-block"
              aria-hidden="true"
            />
          ) : feedCountDisplay ? (
            <span
              data-testid="feed-signal-count"
              title={feedCountDisplay.title}
              className="hidden shrink-0 items-center whitespace-nowrap font-mono text-xs tabular-nums text-muted-foreground/85 sm:inline-flex"
            >
              {feedCountDisplay.text}
            </span>
          ) : null}

          {/* Active Source Filter Chip on sm+ — rendered when filtered by sourceId */}
          {activeSourceLabel && (
            <button
              type="button"
              onClick={clearSourceFilter}
              title={t('feed.sourceFilterBadgeTitle', { source: activeSourceLabel })}
              data-testid="active-source-filter-pill"
              className={cn(
                badgeVariants({ variant: 'secondary' }),
                'hidden h-6 max-w-[200px] shrink-0 gap-1 rounded-full border border-border/80 px-2 py-0 text-[11px] font-medium text-foreground transition-colors hover:bg-accent sm:inline-flex',
              )}
            >
              <Rss className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="truncate">{activeSourceLabel}</span>
              <X className="size-3 shrink-0 text-muted-foreground" />
            </button>
          )}

          {/* Single Subtle Removable Active Tag Chip on sm+ — ONLY rendered when a tag filter is active */}
          {activeTag && (
            <button
              type="button"
              onClick={() => setTagFilter(activeTag)}
              title={t('feed.clearTagTitle', { tag: activeTag })}
              className={cn(
                badgeVariants({ variant: 'secondary' }),
                'hidden h-6 shrink-0 gap-1 rounded-full border border-border/80 px-2 py-0 font-mono text-[11px] font-medium text-foreground transition-colors hover:bg-accent sm:inline-flex',
              )}
            >
              <span>#{activeTag}</span>
              <X className="size-3 text-muted-foreground" />
            </button>
          )}

          {/* Subtle Active Removable Pill when Hide Read is enabled (sm+) */}
          {hideRead && (
            <button
              type="button"
              onClick={() => handleToggleHideRead(false)}
              title={t('feed.clearHideReadTitle')}
              data-testid="active-hide-read-pill"
              className={cn(
                badgeVariants({ variant: 'secondary' }),
                'hidden h-6 shrink-0 gap-1 rounded-full border border-border/80 px-2 py-0 text-[11px] font-medium text-foreground transition-colors hover:bg-accent sm:inline-flex',
              )}
            >
              <span>{t('feed.hideRead')}</span>
              <X className="size-3 text-muted-foreground" />
            </button>
          )}
        </div>

        {/* Right: Admin Re-analyze + Contextual RSS Copy + Sort Select + Filter Popover Button */}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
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

          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => void handleCopyRadarRss()}
            title={
              rssCopied
                ? hasCustomRssScope
                  ? t('rss.customCopied')
                  : t('rss.curatedCopied')
                : hasCustomRssScope
                  ? t('rss.customTitle')
                  : t('rss.curatedTitle')
            }
            aria-label={hasCustomRssScope ? t('rss.customTitle') : t('rss.curatedTitle')}
            data-testid="radar-copy-rss-btn"
            className={cn(
              'h-8 gap-1.5 px-2 text-muted-foreground hover:text-foreground md:h-7',
              rssCopied &&
                'border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-700 hover:bg-emerald-500/[0.12] hover:text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-400',
            )}
          >
            {rssCopied ? <Check className="size-3.5" /> : <Rss className="size-3.5" />}
            <span className={cn(rssCopied || hasCustomRssScope ? 'hidden sm:inline' : 'hidden lg:inline')}>
              {rssCopied
                ? hasCustomRssScope
                  ? t('rss.customCopied')
                  : t('rss.curatedCopied')
                : hasCustomRssScope
                  ? t('rss.customBtn')
                  : 'RSS'}
            </span>
          </Button>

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
                className="fathom-scroll absolute right-0 top-[calc(100%+6px)] z-40 max-h-[min(80vh,560px)] w-[332px] max-w-[calc(100vw-1.5rem)] space-y-3.5 overflow-y-auto rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-md"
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

                {/* Trending Tags (7d) inside Popover */}
                {(visibleTrendingTags.length > 0 || Boolean(activeTag)) && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-medium text-muted-foreground">
                      {t('feed.trendingTags')}
                    </div>
                    <div
                      className="flex flex-wrap gap-1.5"
                      role="group"
                      aria-label={t('feed.trendingTagsAria')}
                    >
                      {activeTag && !activeTagInTrending && (
                        <button
                          type="button"
                          onClick={() => setTagFilter(activeTag)}
                          aria-pressed
                          title={t('feed.clearTagTitle', { tag: activeTag })}
                          className={cn(
                            badgeVariants({ variant: 'default' }),
                            'h-6 shrink-0 gap-1 rounded-full px-2 py-0 font-mono text-[11px] hover:bg-primary/90',
                          )}
                        >
                          <span>#{activeTag}</span>
                          <X className="size-2.5" />
                        </button>
                      )}
                      {visibleTrendingTags.map(({ tag, count }) => {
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
                              'h-6 shrink-0 gap-1 rounded-full px-2 py-0 font-mono text-[11px] transition-colors',
                              isActive
                                ? 'font-medium hover:bg-primary/90'
                                : 'border-border/80 bg-background font-normal text-muted-foreground hover:border-foreground/30 hover:bg-accent hover:text-accent-foreground',
                            )}
                          >
                            <span>#{tag}</span>
                            <span className="text-[10px] tabular-nums opacity-60">{count}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <Separator />

                {/* Display Switches */}
                <div className="space-y-2.5">
                  <label
                    htmlFor="fathom-hide-read-switch"
                    title={t('feed.hideReadTitle')}
                    className="flex cursor-pointer select-none items-center justify-between gap-3 text-xs"
                  >
                    <span className="flex items-center gap-2 font-medium text-foreground">
                      <CheckCircle2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <span>{t('feed.hideRead')}</span>
                      <Kbd className="h-[18px] min-w-[18px] px-1 text-[10px] text-muted-foreground">
                        u
                      </Kbd>
                    </span>
                    <Switch
                      id="fathom-hide-read-switch"
                      checked={hideRead}
                      onCheckedChange={(v) => handleToggleHideRead(v)}
                    />
                  </label>

                  {!isAuthenticated && localReadIds.size > 0 && (
                    <div className="flex items-center justify-end -mt-1">
                      <button
                        type="button"
                        onClick={() => {
                          clearLocalRead();
                          setPinnedVisibleId(null);
                        }}
                        title={t('feed.resetLocalReadTitle')}
                        className="inline-flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <RotateCcw className="size-3" aria-hidden="true" />
                        <span>{t('feed.resetLocalReadCount', { count: localReadIds.size })}</span>
                      </button>
                    </div>
                  )}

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
                  {feedCountState.kind === 'loading' ? (
                    <Skeleton className="h-3.5 w-20 shrink-0 rounded" aria-hidden="true" />
                  ) : (
                    <span className="whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground">
                      {feedCountDisplay?.text ?? t('feed.shownCount', { count: displaySignals.length })}
                    </span>
                  )}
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

      {/* Mobile Compact Count & Active Source / Tag / Hide Read Strip (< sm) */}
      {(feedCountState.kind !== 'hidden' || activeSourceLabel || activeTag || hideRead) && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border/70 px-3 py-1.5 sm:hidden">
          {feedCountState.kind === 'loading' ? (
            <Skeleton className="h-3.5 w-20 shrink-0 rounded" aria-hidden="true" />
          ) : feedCountDisplay ? (
            <span
              data-testid="feed-signal-count-mobile"
              title={feedCountDisplay.title}
              className="inline-flex shrink-0 items-center whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground"
            >
              {feedCountDisplay.text}
            </span>
          ) : null}
          {activeSourceLabel && (
            <button
              type="button"
              onClick={clearSourceFilter}
              title={t('feed.sourceFilterBadgeTitle', { source: activeSourceLabel })}
              data-testid="active-source-filter-pill-mobile"
              className={cn(
                badgeVariants({ variant: 'secondary' }),
                'h-6 max-w-full shrink-0 gap-1 rounded-full border border-border/80 px-2 py-0 text-[11px] font-medium text-foreground transition-colors hover:bg-accent',
              )}
            >
              <Rss className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="truncate">{activeSourceLabel}</span>
              <X className="size-3 shrink-0 text-muted-foreground" />
            </button>
          )}
          {activeTag && (
            <button
              type="button"
              onClick={() => setTagFilter(activeTag)}
              title={t('feed.clearTagTitle', { tag: activeTag })}
              className={cn(
                badgeVariants({ variant: 'secondary' }),
                'h-6 shrink-0 gap-1 rounded-full border border-border/80 px-2 py-0 font-mono text-[11px] font-medium text-foreground transition-colors hover:bg-accent',
              )}
            >
              <span>#{activeTag}</span>
              <X className="size-3 text-muted-foreground" />
            </button>
          )}
          {hideRead && (
            <button
              type="button"
              onClick={() => handleToggleHideRead(false)}
              title={t('feed.clearHideReadTitle')}
              className={cn(
                badgeVariants({ variant: 'secondary' }),
                'h-6 shrink-0 gap-1 rounded-full border border-border/80 px-2 py-0 text-[11px] font-medium text-foreground transition-colors hover:bg-accent',
              )}
            >
              <span>{t('feed.hideRead')}</span>
              <X className="size-3 text-muted-foreground" />
            </button>
          )}
        </div>
      )}

      {/* Super-slim Dismissible Newbie Quick Guide Bar (Desktop md+ & Mobile < md) */}
      {!guideDismissed && (
        <>
          <div
            data-testid="desktop-guide-bar"
            className="hidden items-center justify-between gap-2.5 border-b border-border/70 bg-muted/35 px-3 py-1.5 text-[12px] text-muted-foreground md:flex md:px-4"
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <Sparkles
                className="size-3.5 shrink-0 text-emerald-600/85 dark:text-emerald-400/85"
                aria-hidden="true"
              />
              <span className="min-w-0 truncate leading-snug">{t('feed.newbieGuide')}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Link
                to="/models"
                data-testid="desktop-guide-models-cta"
                className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-border/80 bg-background px-2.5 text-[11.5px] font-medium text-foreground shadow-2xs transition-colors hover:border-foreground/25 hover:bg-accent"
              >
                <span>{t('feed.guideModelsCta')}</span>
              </Link>
              <button
                type="button"
                onClick={dismissGuide}
                aria-label={t('feed.newbieGuideDismissAria')}
                title={t('feed.newbieGuideDismissAria')}
                className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground/80 transition-colors hover:bg-muted hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <X className="size-3.5" />
              </button>
            </div>
          </div>

          {/* Compact Dismissible Mobile Notice Card (< md) */}
          <div
            data-testid="mobile-models-guide-bar"
            className="flex items-center justify-between gap-2.5 border-b border-border/70 bg-muted/35 px-3 py-2 md:hidden"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span
                  className="size-1.5 shrink-0 rounded-full bg-emerald-500"
                  aria-hidden="true"
                />
                <span className="truncate text-xs font-semibold leading-snug text-foreground">
                  {t('feed.mobileModelsTitle')}
                </span>
              </div>
              <p className="mt-0.5 truncate pl-3 text-[11px] leading-snug text-muted-foreground">
                {t('feed.mobileModelsSub')}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Link
                to="/models"
                data-testid="mobile-guide-models-cta"
                className="inline-flex h-7 shrink-0 items-center rounded-full border border-border bg-background px-2.5 text-xs font-medium text-foreground shadow-2xs transition-colors hover:bg-accent"
              >
                {t('feed.mobileModelsCta')}
              </Link>
              <button
                type="button"
                onClick={dismissGuide}
                aria-label={t('feed.newbieGuideDismissAria')}
                title={t('feed.newbieGuideDismissAria')}
                className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground/80 transition-colors hover:bg-muted hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <X className="size-3.5" />
              </button>
            </div>
          </div>
        </>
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
                <Skeleton className="h-5 w-7 shrink-0 rounded-md" />
                <Skeleton className="h-4 flex-1" />
                <Skeleton className="hidden h-3.5 w-24 shrink-0 md:block" />
                <Skeleton className="hidden h-3.5 w-12 shrink-0 sm:block" />
              </div>
            ))}
          </Card>
        );
      }

      if (isSplitMode) {
        return (
          <div className="space-y-2 bg-muted/20 p-2.5 dark:bg-zinc-950/40">
            {[1, 2, 3, 4, 5].map((n) => (
              <div
                key={n}
                className="space-y-2 rounded-lg border border-border/60 bg-card px-4 py-3.5"
              >
                <div className="flex items-center justify-between gap-3">
                  <Skeleton className="h-3 w-36" />
                  <Skeleton className="h-5 w-7 rounded-md" />
                </div>
                <Skeleton className="h-4 w-4/5" />
                <div className="space-y-1.5">
                  <Skeleton className="h-3 w-full" />
                  <Skeleton className="h-3 w-5/6" />
                </div>
              </div>
            ))}
          </div>
        );
      }

      return (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {[1, 2, 3, 4].map((n) => (
            <Card key={n} className="gap-2.5 px-4 py-3.5 shadow-none">
              <div className="flex items-center justify-between gap-3">
                <Skeleton className="h-3 w-40" />
                <Skeleton className="h-5 w-7 rounded-md" />
              </div>
              <Skeleton className="h-4 w-5/6" />
              <div className="space-y-1.5">
                <Skeleton className="h-3.5 w-full" />
                <Skeleton className="h-3.5 w-4/5" />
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
      const emptyInner = isInboxZero ? (
        <div className="mx-auto flex max-w-sm flex-col items-center text-center">
          <div className="relative">
            <FathomMascot variant="reading" size="lg" />
            <span className="absolute -bottom-1 -right-1 inline-flex size-6 items-center justify-center rounded-full border border-emerald-500/30 bg-emerald-500/15 text-emerald-600 shadow-xs dark:border-emerald-400/30 dark:text-emerald-400">
              <Check className="size-3.5" />
            </span>
          </div>
          <p className="mt-4 text-sm font-semibold tracking-tight text-foreground">
            {t('feed.inboxZeroTitle')}
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            {t('feed.inboxZeroHint', { count: hiddenReadCount })}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={() => handleToggleHideRead(false)}
            >
              {t('feed.showRead')}
            </Button>
            {hasNextPage && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void fetchNextPage()}
                disabled={isFetchingNextPage}
                className="gap-1.5"
              >
                {isFetchingNextPage && <Loader2 className="size-3.5 animate-spin" />}
                <span>{isFetchingNextPage ? t('feed.loadingMore') : t('feed.loadMore')}</span>
              </Button>
            )}
          </div>
        </div>
      ) : isSparseSearchInNarrowWindow ? (
        <div
          className="mx-auto flex max-w-sm flex-col items-center text-center"
          data-testid="sparse-search-rescue-empty"
        >
          <FathomMascot variant="reading" size="lg" />
          <p className="mt-4 text-sm font-semibold tracking-tight text-foreground">
            {t('feed.emptyTitle')}
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            {t('feed.sparseSearchHint', {
              window: activeTimeWindowLabel,
              count: 0,
            })}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={() => setTimeWindow('all')}
              className="rounded-full px-4"
            >
              {t('feed.sparseSearchAction')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={resetFilters}
            >
              {t('feed.resetFilters')}
            </Button>
          </div>
        </div>
      ) : isEmptySourceInNarrowWindow ? (
        <div className="mx-auto flex max-w-sm flex-col items-center text-center">
          <FathomMascot variant="reading" size="lg" />
          <p className="mt-4 text-sm font-semibold tracking-tight text-foreground">
            {t('feed.emptyTitle')}
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            {t('feed.sparseSourceHint', { window: activeTimeWindowLabel })}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={() => setTimeWindow('all')}
              className="rounded-full px-4"
            >
              {t('feed.sparseSourceAction')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={clearSourceFilter}
            >
              {t('feed.clearFeedFilter')}
            </Button>
          </div>
        </div>
      ) : (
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
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {topControlChrome}

        {statusView ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-muted/25">
            {statusView}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1">
            {/* Left Feed List (~42% on xl, full width below xl): Calm 3-Tier Cards */}
            <div className="fathom-scroll w-full space-y-2 overflow-y-auto bg-muted/20 p-2.5 dark:bg-zinc-950/40 xl:w-[42%] xl:min-w-[360px] xl:max-w-[540px] xl:shrink-0">
              {renderSparseSearchBanner()}
              {displaySignals.map((signal, idx) => {
                const { primary, olderReleases } = signal;
                const expanded = expandedReleaseIds.has(primary.id);
                const resonanceExpanded = expandedResonanceIds.has(primary.id);
                return (
                  <div key={primary.id}>
                    <SplitListRow
                      item={primary}
                      itemLinkState={itemLinkState}
                      olderReleasesCount={olderReleases.length}
                      releasesExpanded={expanded}
                      onToggleReleases={() => toggleExpandedReleases(primary.id)}
                      resonanceExpanded={resonanceExpanded}
                      onToggleResonance={() => toggleExpandedResonance(primary.id)}
                      isAuthenticated={isAuthenticated}
                      isRead={isItemRead(primary)}
                      isDesktopSplit={isDesktopSplit}
                      selected={selectedItem?.id === primary.id}
                      onSelect={() => {
                        setPreviewOverrideId(null);
                        setSelectedIndex(idx);
                        if (hideRead && isDesktopSplit) {
                          setPinnedVisibleId(primary.id);
                        }
                        markItemRead(primary.id, true);
                        if (window.innerWidth < 1280) {
                          navigate(`/items/${primary.id}`, { state: itemLinkState });
                        }
                      }}
                      onMarkRead={() => markItemRead(primary.id, true)}
                      onDoubleClick={() => {
                        markItemRead(primary.id, true);
                        navigate(`/items/${primary.id}`, { state: itemLinkState });
                      }}
                      setRef={(el) => registerItemRef(primary.id, el)}
                    />
                    {resonanceExpanded && (primary.relatedSignals?.length ?? 0) > 0 && (
                      <ResonanceRelatedList
                        item={primary}
                        variant="inline"
                        className="mt-1.5"
                      />
                    )}
                    {expanded && olderReleases.length > 0 && (
                      <FoldedReleasesDrawer
                        releases={olderReleases}
                        mode="split"
                        itemLinkState={itemLinkState}
                        selectedItemId={selectedItem?.id ?? null}
                        onSelectSplitRelease={(older) => {
                          setSelectedIndex(idx);
                          setPreviewOverrideId(older.id);
                          markItemRead(older.id, true);
                          if (window.innerWidth < 1280) {
                            navigate(`/items/${older.id}`, { state: itemLinkState });
                          }
                        }}
                        onOpenRelease={(older) => {
                          markItemRead(older.id, true);
                          navigate(`/items/${older.id}`, { state: itemLinkState });
                        }}
                      />
                    )}
                  </div>
                );
              })}

              {renderPaginationBar(true)}

              {/* Subtle keyboard hint footer at bottom of feed list */}
              <div className="hidden items-center justify-between px-1.5 py-1.5 text-[11px] text-muted-foreground sm:flex">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="inline-flex items-center gap-1">
                    <Kbd className="h-[18px] min-w-[18px] px-1 text-[10px]">j/k</Kbd>
                    <span>{t('feed.keyHintNavigate')}</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Kbd className="h-[18px] min-w-[18px] px-1 text-[10px]">o</Kbd>
                    <span>{t('feed.keyHintOpenOriginal')}</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Kbd className="h-[18px] min-w-[18px] px-1 text-[10px]">m</Kbd>
                    <span>{t('feed.keyHintRead')}</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Kbd className="h-[18px] min-w-[18px] px-1 text-[10px]">u</Kbd>
                    <span>{t('feed.keyHintHideRead')}</span>
                  </span>
                  {isAuthenticated && (
                    <span className="inline-flex items-center gap-1">
                      <Kbd className="h-[18px] min-w-[18px] px-1 text-[10px]">b</Kbd>
                      <span>{t('feed.keyHintBookmark')}</span>
                    </span>
                  )}
                </div>
                <span className="whitespace-nowrap font-mono tabular-nums">
                  {feedCountDisplay?.text ?? t('feed.shownCount', { count: displaySignals.length })}
                </span>
              </div>
            </div>

            {/* Right Instant Preview Pane (~58%, visible on >= 1280px) */}
            {isDesktopSplit && (
              <div className="hidden min-w-0 flex-1 border-l border-border xl:block">
                <Suspense fallback={<SplitPreviewFallback />}>
                  <SplitPreviewPane
                    item={selectedItem}
                    prefetchEnabled={viewMode === 'split' && isDesktopSplit}
                    onToggleBookmark={handleToggleBookmark}
                    onToggleRead={handleToggleRead}
                    activeTag={activeTag}
                    onTagClick={setTagFilter}
                  />
                </Suspense>
              </div>
            )}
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
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {topControlChrome}

      <div className="flex-1 bg-muted/20 p-4 dark:bg-zinc-950/40">
        <div
          className={cn(
            'mx-auto w-full space-y-4',
            viewMode === 'compact' ? 'max-w-6xl' : 'max-w-[1440px]',
          )}
        >
          {statusView ? (
            statusView
          ) : viewMode === 'compact' ? (
            <>
              {renderSparseSearchBanner()}
              <Card className="gap-0 divide-y divide-border overflow-hidden py-0 shadow-xs">
              {displaySignals.map((signal, idx) => {
                const { primary, olderReleases } = signal;
                const expanded = expandedReleaseIds.has(primary.id);
                const resonanceExpanded = expandedResonanceIds.has(primary.id);
                return (
                  <div key={primary.id}>
                    <CompactSignalRow
                      item={primary}
                      itemLinkState={itemLinkState}
                      olderReleasesCount={olderReleases.length}
                      releasesExpanded={expanded}
                      onToggleReleases={() => toggleExpandedReleases(primary.id)}
                      resonanceExpanded={resonanceExpanded}
                      onToggleResonance={() => toggleExpandedResonance(primary.id)}
                      isAuthenticated={isAuthenticated}
                      isRead={isItemRead(primary)}
                      selected={idx === selectedIndex}
                      onSelect={() => {
                        if (window.getSelection()?.toString()) return;
                        setSelectedIndex(idx);
                        markItemRead(primary.id, true);
                        navigate(`/items/${primary.id}`, { state: itemLinkState });
                      }}
                      onMarkRead={() => markItemRead(primary.id, true)}
                      setRef={(el) => registerItemRef(primary.id, el)}
                      onToggleBookmark={() => handleToggleBookmark(primary)}
                      onToggleRead={() => handleToggleRead(primary)}
                    />
                    {resonanceExpanded && (primary.relatedSignals?.length ?? 0) > 0 && (
                      <div className="border-t border-border/60 bg-muted/20 px-3.5 py-2.5 sm:pl-10">
                        <ResonanceRelatedList item={primary} variant="inline" />
                      </div>
                    )}
                    {expanded && olderReleases.length > 0 && (
                      <FoldedReleasesDrawer
                        releases={olderReleases}
                        mode="compact"
                        itemLinkState={itemLinkState}
                      />
                    )}
                  </div>
                );
              })}
              </Card>
            </>
          ) : (
            <>
              {renderSparseSearchBanner()}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
              {displaySignals.map((signal, idx) => {
                const { primary, olderReleases } = signal;
                const expanded = expandedReleaseIds.has(primary.id);
                const resonanceExpanded = expandedResonanceIds.has(primary.id);
                return (
                  <CardSignalRow
                    key={primary.id}
                    item={primary}
                    itemLinkState={itemLinkState}
                    olderReleases={olderReleases}
                    releasesExpanded={expanded}
                    onToggleReleases={() => toggleExpandedReleases(primary.id)}
                    resonanceExpanded={resonanceExpanded}
                    onToggleResonance={() => toggleExpandedResonance(primary.id)}
                    isAuthenticated={isAuthenticated}
                    isRead={isItemRead(primary)}
                    selected={idx === selectedIndex}
                    onSelect={() => {
                      if (window.getSelection()?.toString()) return;
                      setSelectedIndex(idx);
                      markItemRead(primary.id, true);
                      navigate(`/items/${primary.id}`, { state: itemLinkState });
                    }}
                    onMarkRead={() => markItemRead(primary.id, true)}
                    setRef={(el) => registerItemRef(primary.id, el)}
                    onToggleBookmark={() => handleToggleBookmark(primary)}
                    onToggleRead={() => handleToggleRead(primary)}
                  />
                );
              })}
              </div>
            </>
          )}

          {renderPaginationBar(false)}

          {/* Calm Keyboard Hint Footer */}
          {displaySignals.length > 0 && (
            <div className="hidden items-center justify-between border-t border-border pt-4 text-xs text-muted-foreground sm:flex">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <span className="inline-flex items-center gap-1.5">
                  <KbdGroup>
                    <Kbd>j</Kbd>
                    <Kbd>k</Kbd>
                  </KbdGroup>
                  <span>{t('feed.keyHintNavigate')}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Kbd>o</Kbd>
                  <span>{t('feed.keyHintOpenOriginal')}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Kbd>m</Kbd>
                  <span>{t('feed.keyHintRead')}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Kbd>u</Kbd>
                  <span>{t('feed.keyHintHideRead')}</span>
                </span>
                {isAuthenticated && (
                  <span className="inline-flex items-center gap-1.5">
                    <Kbd>b</Kbd>
                    <span>{t('feed.keyHintBookmark')}</span>
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5">
                  <Kbd>[</Kbd>
                  <span>{t('feed.keyHintRail')}</span>
                </span>
              </div>
              <span className="whitespace-nowrap font-mono tabular-nums">
                {feedCountDisplay?.text ?? t('feed.shownCount', { count: displaySignals.length })}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function MoreReleasesQuietButton({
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
      className={cn(
        'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] leading-none transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
        expanded
          ? 'bg-muted font-medium text-foreground'
          : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground',
      )}
    >
      <MessageSquare className="size-3 shrink-0 opacity-75" aria-hidden="true" />
      <span className="tabular-nums">
        {count === 1
          ? t('feed.relatedReleasesSingle')
          : t('feed.relatedReleases', { count })}
      </span>
      <ChevronDown
        className={cn('size-3 shrink-0 transition-transform', expanded && 'rotate-180')}
      />
    </button>
  );
}

function FoldedReleasesDrawer({
  releases,
  mode,
  itemLinkState,
  selectedItemId,
  onSelectSplitRelease,
  onOpenRelease,
}: {
  releases: ItemCard[];
  mode: 'split' | 'cards' | 'compact';
  itemLinkState: ItemNavigationState;
  selectedItemId?: number | null;
  onSelectSplitRelease?: (item: ItemCard) => void;
  onOpenRelease?: (item: ItemCard) => void;
}) {
  const { locale, t } = useI18n();

  const containerClass =
    mode === 'cards'
      ? 'mt-2.5 divide-y divide-border/70 overflow-hidden rounded-md border border-border/70 bg-muted/35'
      : mode === 'split'
        ? 'mt-1.5 divide-y divide-border/70 overflow-hidden rounded-lg border border-border/70 bg-card/90'
        : 'divide-y divide-border/70 border-t border-border/70 bg-muted/30 pl-7';

  return (
    <div className={containerClass}>
      {releases.map((rel) => {
        const relScore = typeof rel.analysis?.score === 'number' ? Math.round(rel.analysis.score) : 0;
        const relTitle = getLocalizedTitle(rel, locale);
        const relSummary = getLocalizedSummary(rel, locale, 120);
        const relTime =
          formatCompactRelativeDate(rel.publishedAt, locale) ||
          formatShortDate(rel.publishedAt, locale);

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
                'relative flex w-full items-start gap-2.5 px-3.5 py-2 text-left transition-colors',
                isSelected ? 'bg-accent/70' : 'hover:bg-accent/40',
              )}
            >
              <ScorePill score={relScore} title={t('feed.compactScoreTitle', { score: relScore })} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-xs font-medium text-foreground">{relTitle}</span>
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
            state={itemLinkState}
            onClick={(e) => e.stopPropagation()}
            className="flex items-center gap-2.5 px-3 py-2 text-xs transition-colors hover:bg-accent/50"
          >
            <ScorePill score={relScore} title={t('feed.compactScoreTitle', { score: relScore })} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="truncate font-medium text-foreground">{relTitle}</span>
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
  itemLinkState,
  olderReleasesCount,
  releasesExpanded,
  onToggleReleases,
  resonanceExpanded,
  onToggleResonance,
  isAuthenticated,
  isRead,
  isDesktopSplit,
  selected,
  onSelect,
  onMarkRead,
  onDoubleClick,
  setRef,
}: {
  item: ItemCard;
  itemLinkState: ItemNavigationState;
  olderReleasesCount: number;
  releasesExpanded: boolean;
  onToggleReleases: () => void;
  resonanceExpanded: boolean;
  onToggleResonance: () => void;
  isAuthenticated: boolean;
  isRead: boolean;
  isDesktopSplit: boolean;
  selected: boolean;
  onSelect: () => void;
  onMarkRead: () => void;
  onDoubleClick: () => void;
  setRef: (el: HTMLElement | null) => void;
}) {
  const { locale, t } = useI18n();
  const score = typeof item.analysis?.score === 'number' ? Math.round(item.analysis.score) : 0;
  const stars = typeof item.metadata?.stars === 'number' ? item.metadata.stars : null;
  const resonanceCount = item.resonanceCount ?? 1;
  const relatedCount = item.relatedSignals?.length ?? 0;
  const showResonanceChip =
    resonanceCount >= 2 || (relatedCount > 0 && olderReleasesCount === 0);
  const isActivePreview = selected && isDesktopSplit;
  const isDimmed = isRead && !isActivePreview;
  const localizedTitle = getLocalizedTitle(item, locale);
  const summary = getLocalizedSummary(item, locale, 240);
  const shortSource = formatShortSourceName(item.sourceName, locale);
  const category = getSemanticCategory(item, locale);
  const domain = extractDisplayDomain(item.canonicalUrl);
  const compactTime =
    formatCompactRelativeDate(item.publishedAt, locale) ||
    formatShortDate(item.publishedAt, locale);

  return (
    <article
      ref={setRef}
      data-item-id={item.id}
      data-read={isRead ? 'true' : 'false'}
      data-selected={isActivePreview ? 'true' : 'false'}
      onClick={onSelect}
      onDoubleClick={onDoubleClick}
      className={cn(
        'group relative cursor-pointer overflow-hidden rounded-xl border px-4 py-3.5 transition-[opacity,background-color,border-color] duration-200',
        isActivePreview
          ? 'opacity-100 border-foreground/20 bg-zinc-100/85 ring-1 ring-foreground/10 shadow-xs dark:bg-zinc-800/85'
          : isDimmed
            ? 'opacity-55 hover:opacity-95 border-border/70 bg-muted/20 hover:border-border dark:border-zinc-800/90 dark:bg-zinc-900/40 dark:hover:border-zinc-700'
            : 'opacity-100 border-border/70 bg-card hover:border-border hover:bg-accent/30 dark:border-zinc-800/90 dark:hover:border-zinc-700',
      )}
    >
      {/* Top Row: [20px circular source icon] [Short localized source] [1 soft pastel category pill] | [Score] [Soft time chip] [Quiet read check] */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {isAuthenticated && !isRead && (
            <span
              className="size-1.5 shrink-0 rounded-full bg-foreground/80"
              title={t('feed.unread')}
            />
          )}
          <SourceAvatar item={item} />
          <span
            className="truncate text-xs font-medium text-foreground/85"
            title={item.sourceName}
          >
            {shortSource}
          </span>
          <span
            className={cn(
              'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium leading-tight',
              category.className,
            )}
          >
            {category.label}
          </span>
          {isAuthenticated && item.note.isBookmarked && (
            <Bookmark
              className="size-3 shrink-0 fill-current text-foreground/70"
              aria-label={t('feed.saved')}
            />
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <ScorePill score={score} title={t('feed.compactScoreTitle', { score })} />
          <time
            dateTime={item.publishedAt}
            title={formatDateTime(item.publishedAt, locale)}
            className="rounded-md bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums text-zinc-600 dark:bg-zinc-800/80 dark:text-zinc-400"
          >
            {compactTime}
          </time>
          {isRead && (
            <Check
              className="size-3 shrink-0 text-muted-foreground/60"
              aria-label={t('feed.read')}
            />
          )}
        </div>
      </div>

      {/* Headline (direct link to detail; clicking elsewhere on card selects into preview) */}
      <h3 className="mt-2.5">
        <Link
          to={`/items/${item.id}`}
          state={itemLinkState}
          onClick={(e) => {
            e.stopPropagation();
            onMarkRead();
          }}
          className={cn(
            'line-clamp-2 text-[15px] leading-snug tracking-tight transition-colors hover:text-emerald-700 hover:underline hover:underline-offset-2 dark:hover:text-emerald-400',
            isDimmed ? 'font-medium text-muted-foreground' : 'font-semibold text-foreground',
          )}
        >
          {localizedTitle}
        </Link>
      </h3>

      {/* Summary Body */}
      {summary && (
        <p className="mt-1.5 line-clamp-3 text-[13px] leading-relaxed text-muted-foreground">
          {summary}
        </p>
      )}

      {/* Quiet Bottom Anchor Row — mt-auto keeps footers aligned across every card row */}
      <div className="mt-auto flex items-center justify-between gap-2 pt-3 text-[12px] text-muted-foreground">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {showResonanceChip && (
            <ResonanceBadgeChip
              item={item}
              expanded={resonanceExpanded}
              onToggle={onToggleResonance}
              compact
            />
          )}
          {olderReleasesCount > 0 && (
            <MoreReleasesQuietButton
              count={olderReleasesCount}
              expanded={releasesExpanded}
              onClick={onToggleReleases}
            />
          )}
          {stars !== null && stars > 0 ? (
            <span
              className="inline-flex shrink-0 items-center gap-1 font-mono text-[11.5px] tabular-nums text-muted-foreground/85"
              title={t('detail.stars', { count: stars.toLocaleString() })}
            >
              <Star className="size-3 fill-amber-400/70 text-amber-500/80" aria-hidden="true" />
              <span>{formatCompactNumber(stars)}</span>
            </span>
          ) : !showResonanceChip && olderReleasesCount === 0 && domain ? (
            <span className="truncate font-mono text-[11px] text-muted-foreground/75">
              {domain}
            </span>
          ) : !showResonanceChip && olderReleasesCount === 0 ? (
            <span />
          ) : null}
        </div>

        {selected ? (
          <>
            <Link
              to={`/items/${item.id}`}
              state={itemLinkState}
              onClick={(e) => {
                e.stopPropagation();
                onMarkRead();
              }}
              className="hidden shrink-0 items-center gap-1.5 font-medium text-foreground xl:inline-flex"
            >
              <span className="size-1.5 rounded-full bg-foreground" aria-hidden="true" />
              <span>{t('feed.readingCue')}</span>
            </Link>
            <Link
              to={`/items/${item.id}`}
              state={itemLinkState}
              onClick={(e) => {
                e.stopPropagation();
                onMarkRead();
              }}
              className="shrink-0 font-medium text-muted-foreground/85 transition-colors hover:text-foreground xl:hidden"
            >
              {t('feed.detailsCue')}
            </Link>
          </>
        ) : (
          <Link
            to={`/items/${item.id}`}
            state={itemLinkState}
            onClick={(e) => {
              e.stopPropagation();
              onMarkRead();
            }}
            className="shrink-0 font-medium text-muted-foreground/85 transition-colors hover:text-foreground"
          >
            {t('feed.detailsCue')}
          </Link>
        )}
      </div>
    </article>
  );
}

function CardSignalRow({
  item,
  itemLinkState,
  olderReleases,
  releasesExpanded,
  onToggleReleases,
  resonanceExpanded,
  onToggleResonance,
  isAuthenticated,
  isRead,
  selected,
  onSelect,
  onMarkRead,
  setRef,
  onToggleBookmark,
  onToggleRead,
}: {
  item: ItemCard;
  itemLinkState: ItemNavigationState;
  olderReleases: ItemCard[];
  releasesExpanded: boolean;
  onToggleReleases: () => void;
  resonanceExpanded: boolean;
  onToggleResonance: () => void;
  isAuthenticated: boolean;
  isRead: boolean;
  selected: boolean;
  onSelect: () => void;
  onMarkRead: () => void;
  setRef: (el: HTMLElement | null) => void;
  onToggleBookmark: () => void;
  onToggleRead: () => void;
}) {
  const { locale, t } = useI18n();
  const score = typeof item.analysis?.score === 'number' ? Math.round(item.analysis.score) : 0;
  const stars = typeof item.metadata?.stars === 'number' ? item.metadata.stars : null;
  const resonanceCount = item.resonanceCount ?? 1;
  const relatedCount = item.relatedSignals?.length ?? 0;
  const showResonanceChip =
    resonanceCount >= 2 || (relatedCount > 0 && olderReleases.length === 0);
  const localizedTitle = getLocalizedTitle(item, locale);
  const summary = getLocalizedSummary(item, locale, 240);
  const shortSource = formatShortSourceName(item.sourceName, locale);
  const category = getSemanticCategory(item, locale);
  const domain = extractDisplayDomain(item.canonicalUrl);
  const compactTime =
    formatCompactRelativeDate(item.publishedAt, locale) ||
    formatShortDate(item.publishedAt, locale);

  return (
    <Card
      ref={setRef}
      role="article"
      data-item-id={item.id}
      data-read={isRead ? 'true' : 'false'}
      onClick={onSelect}
      className={cn(
        'group relative flex h-full cursor-pointer flex-col gap-0 overflow-hidden rounded-xl border px-4 py-3.5 shadow-none transition-[opacity,background-color,border-color] duration-200',
        selected
          ? 'border-foreground/20 bg-zinc-100/85 ring-1 ring-foreground/10 shadow-xs dark:bg-zinc-800/85'
          : 'border-border/70 bg-card hover:border-border hover:bg-accent/25 dark:border-zinc-800/90 dark:hover:border-zinc-700',
        isRead && 'opacity-55 hover:opacity-95 bg-muted/20 dark:bg-zinc-900/40',
      )}
    >
      <div>
        {/* Top Row: [20px circular source icon] [Short localized source] [1 soft pastel category pill] | [Score] [Soft time chip] [Quiet read check] */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {isAuthenticated && !isRead && (
              <span
                className="size-1.5 shrink-0 rounded-full bg-foreground/80"
                title={t('feed.unread')}
              />
            )}
            <SourceAvatar item={item} />
            <span
              className="truncate text-xs font-medium text-foreground/85"
              title={item.sourceName}
            >
              {shortSource}
            </span>
            <span
              className={cn(
                'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium leading-tight',
                category.className,
              )}
            >
              {category.label}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <ScorePill score={score} title={t('feed.compactScoreTitle', { score })} />
            <time
              dateTime={item.publishedAt}
              title={formatDateTime(item.publishedAt, locale)}
              className="rounded-md bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums text-zinc-600 dark:bg-zinc-800/80 dark:text-zinc-400"
            >
              {compactTime}
            </time>
            {isRead && (
              <Check
                className="size-3 shrink-0 text-muted-foreground/60"
                aria-label={t('feed.read')}
              />
            )}
          </div>
        </div>

        {/* Headline */}
        <h3 className="mt-2.5">
          <Link
            to={`/items/${item.id}`}
            state={itemLinkState}
            onClick={(e) => {
              e.stopPropagation();
              onMarkRead();
            }}
            className={cn(
              'fathom-link line-clamp-2 text-[15px] leading-snug tracking-tight transition-colors group-hover:text-emerald-700 dark:group-hover:text-emerald-400',
              isRead ? 'font-medium text-muted-foreground' : 'font-semibold text-foreground',
            )}
          >
            {localizedTitle}
          </Link>
        </h3>

        {/* Summary Body */}
        {summary && (
          <p className="mt-1.5 line-clamp-3 text-[13px] leading-relaxed text-muted-foreground">
            {summary}
          </p>
        )}
      </div>

      {/* Quiet Bottom Anchor Row — mt-auto keeps footers aligned across every card row */}
      <div className="mt-auto flex items-center justify-between gap-2 pt-3 text-[12px] text-muted-foreground">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {showResonanceChip && (
            <ResonanceBadgeChip
              item={item}
              expanded={resonanceExpanded}
              onToggle={onToggleResonance}
            />
          )}
          {olderReleases.length > 0 && (
            <MoreReleasesQuietButton
              count={olderReleases.length}
              expanded={releasesExpanded}
              onClick={onToggleReleases}
            />
          )}
          {stars !== null && stars > 0 ? (
            <span
              className="inline-flex shrink-0 items-center gap-1 font-mono text-[11.5px] tabular-nums text-muted-foreground/85"
              title={t('detail.stars', { count: stars.toLocaleString() })}
            >
              <Star className="size-3 fill-amber-400/70 text-amber-500/80" aria-hidden="true" />
              <span>{formatCompactNumber(stars)}</span>
            </span>
          ) : !showResonanceChip && olderReleases.length === 0 && domain ? (
            <span className="truncate font-mono text-[11px] text-muted-foreground/75">
              {domain}
            </span>
          ) : !showResonanceChip && olderReleases.length === 0 ? (
            <span />
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <div className="flex items-center gap-0.5">
            {isAuthenticated && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleBookmark();
                }}
                className={cn(
                  'size-6',
                  item.note.isBookmarked
                    ? 'text-foreground'
                    : 'text-muted-foreground/70 hover:text-foreground',
                )}
                title={
                  item.note.isBookmarked
                    ? t('feed.removeBookmarkTitle')
                    : t('feed.bookmarkToLibraryTitle')
                }
              >
                <Bookmark
                  className={cn('size-3.5', item.note.isBookmarked && 'fill-current')}
                />
              </Button>
            )}

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={(e) => {
                e.stopPropagation();
                onToggleRead();
              }}
              className="size-6 text-muted-foreground/70 hover:text-foreground"
              title={isRead ? t('feed.markUnreadTitle') : t('feed.markReadTitle')}
            >
              {isRead ? (
                <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Circle className="size-3.5" />
              )}
            </Button>
          </div>

          <Link
            to={`/items/${item.id}`}
            state={itemLinkState}
            onClick={(e) => {
              e.stopPropagation();
              onMarkRead();
            }}
            className="shrink-0 font-medium text-muted-foreground/85 transition-colors hover:text-foreground"
          >
            {t('feed.detailsCue')}
          </Link>
        </div>
      </div>

      {resonanceExpanded && (item.relatedSignals?.length ?? 0) > 0 && (
        <ResonanceRelatedList item={item} variant="inline" className="mt-2.5" />
      )}

      {releasesExpanded && olderReleases.length > 0 && (
        <FoldedReleasesDrawer
          releases={olderReleases}
          mode="cards"
          itemLinkState={itemLinkState}
        />
      )}
    </Card>
  );
}

function CompactSignalRow({
  item,
  itemLinkState,
  olderReleasesCount,
  releasesExpanded,
  onToggleReleases,
  resonanceExpanded,
  onToggleResonance,
  isAuthenticated,
  isRead,
  selected,
  onSelect,
  onMarkRead,
  setRef,
  onToggleBookmark,
  onToggleRead,
}: {
  item: ItemCard;
  itemLinkState: ItemNavigationState;
  olderReleasesCount: number;
  releasesExpanded: boolean;
  onToggleReleases: () => void;
  resonanceExpanded: boolean;
  onToggleResonance: () => void;
  isAuthenticated: boolean;
  isRead: boolean;
  selected: boolean;
  onSelect: () => void;
  onMarkRead: () => void;
  setRef: (el: HTMLElement | null) => void;
  onToggleBookmark: () => void;
  onToggleRead: () => void;
}) {
  const { locale, t } = useI18n();
  const score = typeof item.analysis?.score === 'number' ? Math.round(item.analysis.score) : 0;
  const resonanceCount = item.resonanceCount ?? 1;
  const relatedCount = item.relatedSignals?.length ?? 0;
  const showResonanceChip =
    resonanceCount >= 2 || (relatedCount > 0 && olderReleasesCount === 0);
  const localizedTitle = getLocalizedTitle(item, locale);
  const summary = getLocalizedSummary(item, locale, 140);
  const shortSource = formatShortSourceName(item.sourceName, locale);
  const compactTime =
    formatCompactRelativeDate(item.publishedAt, locale) ||
    formatShortDate(item.publishedAt, locale);

  return (
    <article
      ref={setRef}
      data-item-id={item.id}
      data-read={isRead ? 'true' : 'false'}
      onClick={onSelect}
      className={cn(
        'group relative flex cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-sm transition-[opacity,background-color,border-color] duration-200',
        selected ? 'bg-accent/70' : 'hover:bg-muted/45',
        isRead && 'opacity-55 hover:opacity-95 bg-muted/20 dark:bg-zinc-900/40',
      )}
    >
      {/* Unread Dot */}
      {isAuthenticated && (
        <span
          className={cn(
            'size-1.5 shrink-0 rounded-full',
            isRead ? 'bg-transparent' : 'bg-foreground/75',
          )}
          title={isRead ? t('feed.read') : t('feed.unread')}
        />
      )}

      {/* Score Only — zero badge spam */}
      <ScorePill score={score} title={t('feed.compactScoreTitle', { score })} />

      {/* Title + Concise 1-Line Muted Summary */}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-2">
          <Link
            to={`/items/${item.id}`}
            state={itemLinkState}
            onClick={(e) => {
              e.stopPropagation();
              onMarkRead();
            }}
            className={cn(
              'fathom-link truncate text-[13.5px] transition-colors group-hover:text-emerald-700 dark:group-hover:text-emerald-400',
              summary ? 'max-w-[55%] shrink-0 sm:max-w-[46%]' : 'min-w-0 flex-1',
              isRead ? 'font-medium text-muted-foreground' : 'font-semibold text-foreground',
            )}
          >
            {localizedTitle}
          </Link>
          {summary && (
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {summary}
            </span>
          )}
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground/80 sm:hidden">
          <span className="truncate">{shortSource}</span>
          <span className="opacity-45" aria-hidden="true">
            ·
          </span>
          <time dateTime={item.publishedAt} className="shrink-0 tabular-nums">
            {compactTime}
          </time>
          {isRead && (
            <Check
              className="size-3 shrink-0 text-muted-foreground/60"
              aria-label={t('feed.read')}
            />
          )}
        </div>
      </div>

      {/* Calm Multi-Source Resonance & Folded Releases Chips */}
      {showResonanceChip && (
        <ResonanceBadgeChip
          item={item}
          expanded={resonanceExpanded}
          onToggle={onToggleResonance}
          compact
          className="hidden shrink-0 sm:inline-flex"
        />
      )}
      {olderReleasesCount > 0 && (
        <MoreReleasesQuietButton
          count={olderReleasesCount}
          expanded={releasesExpanded}
          onClick={onToggleReleases}
        />
      )}

      {/* Short Source */}
      <span
        className="hidden max-w-[140px] shrink-0 truncate text-xs text-muted-foreground md:block"
        title={item.sourceName}
      >
        {shortSource}
      </span>

      {/* Compact Time + Quiet Read Check */}
      <div className="hidden shrink-0 items-center gap-1 sm:flex">
        <time
          dateTime={item.publishedAt}
          title={formatDateTime(item.publishedAt, locale)}
          className="text-right font-mono text-[11px] tabular-nums text-muted-foreground/80"
        >
          {compactTime}
        </time>
        {isRead && (
          <Check
            className="size-3 shrink-0 text-muted-foreground/60"
            aria-label={t('feed.read')}
          />
        )}
      </div>

      {/* Subtle Quick Actions */}
      <div className="flex shrink-0 items-center gap-0.5">
        {isAuthenticated && (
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
        )}

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={(e) => {
            e.stopPropagation();
            onToggleRead();
          }}
          className="size-7 text-muted-foreground opacity-70 hover:text-foreground hover:opacity-100"
          title={isRead ? t('feed.markUnreadTitle') : t('feed.markReadTitle')}
        >
          {isRead ? (
            <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <Circle className="size-3.5" />
          )}
        </Button>

        <a
          href={item.canonicalUrl}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => {
            e.stopPropagation();
            onMarkRead();
          }}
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
