import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownWideNarrow,
  ArrowUp,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  ExternalLink,
  EyeOff,
  Flame,
  Newspaper,
  RefreshCw,
  Search,
  Star,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import {
  formatDateTime,
  formatMonthDay,
  formatRelativeDate,
  formatShortDate,
} from '../lib/packs';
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

type TimeWindow = 'all' | '1' | '3' | '7' | '30';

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

const CONTENT_TYPES = ['skill', 'harness', 'agent', 'repo', 'article'] as const;
const VERDICTS = ['must_read', 'skim', 'skip'] as const;
const RISKS = ['low', 'medium', 'high'] as const;

export function RadarFeedPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { isAuthenticated, isAdmin, requireAuth, loginModalOpen } = useAuth();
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
  } = useWorkbench();

  const packParam = searchParams.get('pack') || 'all';
  const sourceIdRaw = searchParams.get('sourceId');
  const parsedSourceId = sourceIdRaw ? Number(sourceIdRaw) : null;
  const sourceId = parsedSourceId !== null && !Number.isNaN(parsedSourceId) ? parsedSourceId : null;
  const pack = sourceId !== null ? 'all' : packParam;
  const verdict = searchParams.get('verdict') || 'all';
  const daysParam = searchParams.get('days');
  const days: TimeWindow =
    daysParam === '1' || daysParam === '3' || daysParam === '7' || daysParam === '30'
      ? daysParam
      : 'all';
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
  const [pulseCollapsed, setPulseCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(PULSE_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [selectedIndex, setSelectedIndex] = useState<number>(0);

  const itemRefs = useRef<Map<number, HTMLElement>>(new Map());

  useEffect(() => {
    try {
      localStorage.setItem(HIDE_SKIP_STORAGE_KEY, String(hideSkip));
    } catch {
      // ignore
    }
  }, [hideSkip]);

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

  // Top must-read item for the Compact Signal Pulse Strip
  const { data: featuredCandidates = [] } = useQuery({
    queryKey: ['items', 'hero-featured'],
    queryFn: () => api.listItems({ verdict: 'must_read' }),
    staleTime: 30_000,
    retry: 1,
  });

  const {
    data: items = [],
    isLoading,
    error,
  } = useQuery({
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
        search,
        sort,
      },
    ],
    queryFn: () =>
      api.listItems({
        pack,
        sourceId,
        contentType,
        verdict,
        riskLevel,
        unreadOnly,
        days: days === 'all' ? undefined : days,
        excludeSkip: effectiveExcludeSkip,
        q: search,
        sort,
      }),
  });

  const featuredItem = useMemo<ItemCard | null>(() => {
    const unreadMustRead = featuredCandidates.find((i) => !i.note.isRead);
    if (unreadMustRead) return unreadMustRead;
    if (featuredCandidates.length > 0) return featuredCandidates[0];
    return items[0] ?? null;
  }, [featuredCandidates, items]);

  // Clamp selection cleanly when list or filters change; default to 0 in split mode so right pane is alive
  useEffect(() => {
    setSelectedIndex((prev) => {
      if (items.length === 0) return -1;
      if (prev < 0) return viewMode === 'split' ? 0 : -1;
      if (prev >= items.length) return items.length - 1;
      return prev;
    });
  }, [
    items.length,
    viewMode,
    pack,
    sourceId,
    unreadOnly,
    contentType,
    verdict,
    riskLevel,
    days,
    effectiveExcludeSkip,
    search,
    sort,
  ]);

  // Reset to first item when switching scope so split preview reflects the new feed immediately
  useEffect(() => {
    setSelectedIndex(viewMode === 'split' ? 0 : -1);
  }, [pack, sourceId, verdict, days, effectiveExcludeSkip, sort, viewMode]);

  // Keep keyboard-selected row scrolled into view
  useEffect(() => {
    if (selectedIndex < 0 || selectedIndex >= items.length) return;
    const item = items[selectedIndex];
    const el = itemRefs.current.get(item.id);
    if (el) {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [selectedIndex, items]);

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

      if (items.length === 0) return;

      if (e.key === 'j') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev < 0 ? 0 : Math.min(prev + 1, items.length - 1)));
        return;
      }

      if (e.key === 'k') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev <= 0 ? 0 : prev - 1));
        return;
      }

      const activeItem =
        selectedIndex >= 0 && selectedIndex < items.length ? items[selectedIndex] : null;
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
    items,
    selectedIndex,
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
    const params = new URLSearchParams(searchParams);
    if (next === 'all') {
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
    unreadOnly ||
    search.trim().length > 0;

  const resetFilters = () => {
    setContentType('all');
    setRiskLevel('all');
    setUnreadOnly(false);
    setSearch('');
    const params = new URLSearchParams(searchParams);
    params.delete('verdict');
    params.delete('days');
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

  const selectedItem: ItemCard | null =
    selectedIndex >= 0 && selectedIndex < items.length
      ? items[selectedIndex]
      : items[0] ?? null;

  const isSplitMode = viewMode === 'split';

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

        {/* Right: Quick Digest / Fetch CTA + Collapse Toggle */}
        <div className="flex shrink-0 items-center gap-1.5">
          {!pulseCollapsed && (
            <>
              <Link
                to="/digest"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:bg-elevated"
              >
                <Newspaper className="h-3 w-3 text-muted" />
                <span>{t('hero.openDigest')}</span>
              </Link>
              {isAdmin && (
                <button
                  type="button"
                  onClick={triggerFetchNow}
                  disabled={isFetchingNow}
                  className="inline-flex h-7 items-center gap-1 rounded-md bg-selected px-2.5 text-xs font-medium text-selected-ink transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${isFetchingNow ? 'animate-spin' : ''}`} />
                  <span>{isFetchingNow ? t('hero.fetching') : t('hero.fetchNow')}</span>
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => setPulseCollapsed((v) => !v)}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface text-muted transition-colors hover:bg-elevated hover:text-ink"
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

  // Shared Inline Filter Strip
  const filterStrip = (
    <div
      className={`space-y-2 ${
        isSplitMode ? 'shrink-0 border-b border-line bg-canvas px-4 py-2' : ''
      }`}
    >
      {/* Mobile Search + Unread Toggle */}
      <div className="flex items-center gap-2 md:hidden">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('feed.searchPlaceholder')}
            className="h-8 w-full rounded-md border border-line bg-rail pl-8 pr-3 text-xs text-ink outline-none focus:border-ink focus:bg-canvas"
          />
        </div>
        {isAuthenticated && (
          <div className="inline-flex h-8 items-center rounded-md border border-line bg-rail p-0.5 sm:hidden">
            <button
              type="button"
              onClick={() => setUnreadOnly(true)}
              className={`rounded px-2 py-0.5 text-xs font-medium ${
                unreadOnly ? 'bg-selected text-selected-ink' : 'text-muted'
              }`}
            >
              {t('feed.unreadOnly')}
            </button>
            <button
              type="button"
              onClick={() => setUnreadOnly(false)}
              className={`rounded px-2 py-0.5 text-xs font-medium ${
                !unreadOnly ? 'bg-selected text-selected-ink' : 'text-muted'
              }`}
            >
              {t('feed.all')}
            </button>
          </div>
        )}
      </div>

      {/* Inline Pill Filters: Content Type / Verdict / Risk / Clear */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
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
                  className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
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
                  className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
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
            className={`inline-flex h-[26px] items-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors ${
              effectiveExcludeSkip
                ? 'border-line bg-elevated text-ink'
                : 'border-line bg-surface text-muted hover:bg-elevated hover:text-ink'
            } ${verdict === 'skip' ? 'opacity-55 hover:opacity-100' : ''}`}
          >
            <EyeOff className="h-3 w-3 shrink-0" />
            <span>{t('feed.hideSkip')}</span>
          </button>

          <span className="mx-0.5 hidden h-3.5 w-px bg-line sm:inline-block" aria-hidden="true" />

          {/* Risk Filter Select */}
          <select
            value={riskLevel}
            onChange={(e) => setRiskLevel(e.target.value)}
            aria-label={t('feed.filterRiskAria')}
            className={`h-[26px] rounded-md border px-2 text-xs font-medium outline-none transition-colors ${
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
              className="inline-flex h-[26px] items-center gap-1 rounded-md px-2 text-xs text-muted transition-colors hover:bg-elevated hover:text-ink"
            >
              <X className="h-3 w-3" />
              <span>{t('feed.clearFilters')}</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Segmented Time-Window Pills */}
          <div
            className="inline-flex h-[26px] items-center rounded-md border border-line bg-rail p-0.5"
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
                  className={`rounded px-2 py-0.5 text-xs font-medium leading-none transition-colors ${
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

          <div className="inline-flex items-center gap-1.5">
            <ArrowDownWideNarrow className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
            <select
              value={sort}
              onChange={(e) => setSortOrder(e.target.value === 'latest' ? 'latest' : 'score')}
              aria-label={t('feed.sortAria')}
              className="h-[26px] rounded-md border border-line bg-surface px-2 text-xs font-medium text-ink outline-none transition-colors hover:bg-elevated focus:border-ink"
            >
              <option value="score">{t('feed.sortScore')}</option>
              <option value="latest">{t('feed.sortLatest')}</option>
            </select>
          </div>

          <span className="font-mono text-xs tabular-nums text-muted">
            {t('feed.shownCount', { count: items.length })}
          </span>
        </div>
      </div>
    </div>
  );

  // Loading / Error / Empty states helper
  const renderEmptyOrStatus = () => {
    if (isLoading) {
      return (
        <div className={isSplitMode ? 'space-y-2 p-4' : 'space-y-3'}>
          {[1, 2, 3, 4, 5].map((n) => (
            <div
              key={n}
              className={`animate-pulse rounded-card border border-line bg-surface ${
                viewMode === 'compact' ? 'h-12' : viewMode === 'split' ? 'h-24' : 'h-40'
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

    if (items.length === 0) {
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
              {items.map((item, idx) => (
                <SplitListRow
                  key={item.id}
                  item={item}
                  isAuthenticated={isAuthenticated}
                  selected={selectedItem?.id === item.id}
                  onSelect={() => {
                    setSelectedIndex(idx);
                    if (window.innerWidth < 1280) {
                      navigate(`/items/${item.id}`);
                    }
                  }}
                  onDoubleClick={() => navigate(`/items/${item.id}`)}
                  setRef={(el) => registerItemRef(item.id, el)}
                />
              ))}

              {/* Subtle keyboard hint footer at bottom of feed list */}
              <div className="hidden items-center justify-between px-4 py-3 text-[11px] text-muted sm:flex">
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
                  {t('feed.shownCount', { count: items.length })}
                </span>
              </div>
            </div>

            {/* Right Instant Preview Pane (~58%, visible on >= 1280px) */}
            <div className="hidden min-w-0 flex-1 border-l border-line xl:block">
              <SplitPreviewPane
                item={selectedItem}
                onToggleBookmark={handleToggleBookmark}
                onToggleRead={handleToggleRead}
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
          {items.map((item, idx) => (
            <CompactSignalRow
              key={item.id}
              item={item}
              isAuthenticated={isAuthenticated}
              selected={idx === selectedIndex}
              onSelect={() => setSelectedIndex(idx)}
              setRef={(el) => registerItemRef(item.id, el)}
              onToggleBookmark={() => handleToggleBookmark(item)}
              onToggleRead={() => handleToggleRead(item)}
            />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
          {items.map((item, idx) => (
            <CardSignalRow
              key={item.id}
              item={item}
              isAuthenticated={isAuthenticated}
              selected={idx === selectedIndex}
              onSelect={() => setSelectedIndex(idx)}
              setRef={(el) => registerItemRef(item.id, el)}
              onToggleBookmark={() => handleToggleBookmark(item)}
              onToggleRead={() => handleToggleRead(item)}
            />
          ))}
        </div>
      )}

      {/* Calm Keyboard Hint Footer */}
      {items.length > 0 && (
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
            {t('feed.shownCount', { count: items.length })}
          </span>
        </div>
      )}
    </div>
  );
}

function SplitListRow({
  item,
  isAuthenticated,
  selected,
  onSelect,
  onDoubleClick,
  setRef,
}: {
  item: ItemCard;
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

  const scoreTone =
    score >= 80
      ? 'border-sem-green/30 bg-sem-green/[0.08] text-sem-green'
      : score >= 55
        ? 'border-sem-amber/30 bg-sem-amber/[0.08] text-sem-amber'
        : 'border-sem-red/30 bg-sem-red/[0.08] text-sem-red';

  return (
    <article
      ref={setRef}
      onClick={onSelect}
      onDoubleClick={onDoubleClick}
      className={`group relative cursor-pointer px-4 py-3.5 transition-colors ${
        selected
          ? 'bg-elevated'
          : 'bg-canvas hover:bg-rail'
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

      {/* 1-Line AI Verdict Summary */}
      <p className="mt-1 line-clamp-1 text-xs leading-relaxed text-muted">
        {item.analysis?.oneLiner || item.rawSummary}
      </p>

      {/* Bottom Pill Strip: Score + Verdict + Risk (if non-low or skill) + Metrics */}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <span
          className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-none tabular-nums ${scoreTone}`}
          title={t('feed.compactScoreTitle', { score })}
        >
          {score}
        </span>
        <VerdictBadge verdict={item.analysis?.verdict} />
        {security && (security.risk_level !== 'low' || security.has_skill_md) && (
          <SecurityBadge riskLevel={security.risk_level} hasSkillMd={security.has_skill_md} />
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
  isAuthenticated,
  selected,
  onSelect,
  setRef,
  onToggleBookmark,
  onToggleRead,
}: {
  item: ItemCard;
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
  const highlights = item.analysis?.highlights?.slice(0, 2) ?? [];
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

        <p className="text-xs leading-relaxed text-muted">
          {item.analysis?.oneLiner || item.rawSummary}
        </p>

        {highlights.length > 0 && (
          <ul className="space-y-1 text-xs leading-relaxed text-muted">
            {highlights.map((h, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-muted" />
                <span className="line-clamp-2">{h}</span>
              </li>
            ))}
          </ul>
        )}

        {item.analysis?.tags && item.analysis.tags.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {item.analysis.tags.slice(0, 4).map((tag) => (
              <span
                key={tag}
                className="rounded bg-elevated px-1.5 py-0.5 font-mono text-[11px] text-muted"
              >
                #{tag}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Footer Metadata & Actions */}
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
    </article>
  );
}

function CompactSignalRow({
  item,
  isAuthenticated,
  selected,
  onSelect,
  setRef,
  onToggleBookmark,
  onToggleRead,
}: {
  item: ItemCard;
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
  const scoreTone =
    score >= 80
      ? 'border-sem-green/30 bg-sem-green/[0.07] text-sem-green'
      : score >= 55
        ? 'border-sem-amber/30 bg-sem-amber/[0.07] text-sem-amber'
        : 'border-sem-red/30 bg-sem-red/[0.07] text-sem-red';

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

      {/* Title & One-liner */}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2.5">
          <Link
            to={`/items/${item.id}`}
            className={`fathom-link truncate text-[13.5px] ${
              showReadState ? 'font-normal text-ink/85' : 'font-semibold text-ink'
            }`}
          >
            {item.title}
          </Link>
          <span className="hidden truncate text-xs text-muted lg:inline">
            {item.analysis?.oneLiner || item.rawSummary}
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-2.5 text-[11px] text-muted sm:hidden">
          <span className="truncate">{item.sourceName}</span>
          <time dateTime={item.publishedAt} className="font-mono tabular-nums">
            {formatRelativeDate(item.publishedAt, locale)}
          </time>
        </div>
      </div>

      {/* Source */}
      <span
        className="hidden max-w-[140px] shrink-0 truncate text-xs text-muted md:block"
        title={item.sourceName}
      >
        {item.sourceName}
      </span>

      {/* Compact Score */}
      <span
        className={`w-8 shrink-0 rounded border py-0.5 text-center font-mono text-[11px] font-semibold tabular-nums ${scoreTone}`}
        title={t('feed.compactScoreTitle', { score })}
      >
        {score}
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
