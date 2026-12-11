import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bookmark,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  ExternalLink,
  Flame,
  LayoutList,
  List,
  Plus,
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
  getPackShortLabel,
  STARTER_PACKS,
} from '../lib/packs';
import type { ItemCard, SourceStat } from '../types';
import {
  ContentTypeBadge,
  ProvenanceBadge,
  ScoreDial,
  SecurityBadge,
  VerdictBadge,
} from '../components/Badges';
import { QuickIngestModal } from '../components/QuickIngestModal';

const VIEW_MODE_KEY = 'fathom_feed_view_mode';
const HERO_COLLAPSED_KEY = 'fathom_hero_collapsed';

type ViewMode = 'card' | 'compact';

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (target.isContentEditable) return true;
  return false;
}

export function RadarFeedPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { isAdmin, requireAdmin, loginModalOpen } = useAuth();
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();

  const packParam = searchParams.get('pack') || 'all';
  const sourceIdRaw = searchParams.get('sourceId');
  const parsedSourceId = sourceIdRaw ? Number(sourceIdRaw) : null;
  const sourceId = parsedSourceId !== null && !Number.isNaN(parsedSourceId) ? parsedSourceId : null;
  const pack = sourceId !== null ? 'all' : packParam;

  const [contentType, setContentType] = useState('all');
  const [verdict, setVerdict] = useState('all');
  const [riskLevel, setRiskLevel] = useState('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    const saved = localStorage.getItem(VIEW_MODE_KEY);
    return saved === 'compact' ? 'compact' : 'card';
  });
  const [heroCollapsed, setHeroCollapsed] = useState<boolean>(() => {
    return localStorage.getItem(HERO_COLLAPSED_KEY) === 'true';
  });
  const [ingestOpen, setIngestOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState<number>(-1);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Map<number, HTMLElement>>(new Map());

  const packTabs = useMemo(
    () => [
      { code: 'all', label: t('feed.allTab') },
      ...STARTER_PACKS.map((p) => ({ code: p.code, label: getPackShortLabel(p.code, locale) })),
    ],
    [locale, t]
  );

  useEffect(() => {
    localStorage.setItem(VIEW_MODE_KEY, viewMode);
  }, [viewMode]);

  useEffect(() => {
    localStorage.setItem(HERO_COLLAPSED_KEY, String(heroCollapsed));
  }, [heroCollapsed]);

  const { data: stats } = useQuery({
    queryKey: ['stats'],
    queryFn: api.getStatsSummary,
    staleTime: 15_000,
    retry: 1,
  });

  const { data: packs } = useQuery({
    queryKey: ['packs'],
    queryFn: api.listPacks,
    retry: 1,
  });

  const { data: sources = [] } = useQuery({
    queryKey: ['sources', 'all'],
    queryFn: () => api.listSources('all'),
    staleTime: 60_000,
    retry: 1,
  });

  // Top must-read item for the Hero Pulse Card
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
    queryKey: ['items', { pack, sourceId, contentType, verdict, riskLevel, unreadOnly, search }],
    queryFn: () =>
      api.listItems({
        pack,
        sourceId,
        contentType,
        verdict,
        riskLevel,
        unreadOnly,
        q: search,
      }),
  });

  // Merge source stats with enabled sources for the source selector dropdown
  const sourceOptions = useMemo<SourceStat[]>(() => {
    const byId = new Map<number, SourceStat>();
    for (const s of stats?.bySource ?? []) {
      byId.set(s.sourceId, s);
    }
    for (const src of sources) {
      if (!byId.has(src.id) && src.enabled) {
        byId.set(src.id, {
          sourceId: src.id,
          sourceName: src.name,
          packCode: src.packCode,
          total: 0,
          unread: 0,
        });
      }
    }
    return Array.from(byId.values()).sort((a, b) => {
      if (b.unread !== a.unread) return b.unread - a.unread;
      return a.sourceName.localeCompare(b.sourceName);
    });
  }, [stats, sources]);

  const featuredItem = useMemo<ItemCard | null>(() => {
    const unreadMustRead = featuredCandidates.find((i) => !i.note.isRead);
    if (unreadMustRead) return unreadMustRead;
    if (featuredCandidates.length > 0) return featuredCandidates[0];
    return items[0] ?? null;
  }, [featuredCandidates, items]);

  // Reset or clamp keyboard selection when the visible list changes
  useEffect(() => {
    setSelectedIndex((prev) => {
      if (items.length === 0) return -1;
      if (prev >= items.length) return items.length - 1;
      return prev;
    });
  }, [items.length, pack, sourceId, unreadOnly, contentType, verdict, riskLevel, search]);

  // Keep selected item scrolled into view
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
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['library'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
    },
  });

  const markAllReadMutation = useMutation({
    mutationFn: () =>
      api.markItemsRead({
        packCode: sourceId === null && pack !== 'all' ? pack : null,
        sourceId: sourceId !== null ? sourceId : null,
        read: true,
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
      void queryClient.invalidateQueries({ queryKey: ['packs'] });
      setBannerMessage(
        res.updatedCount === 0
          ? t('feed.markedReadNone')
          : t('feed.markedReadCount', { count: res.updatedCount })
      );
    },
  });

  const fetchNowMutation = useMutation({
    mutationFn: () => api.fetchNow(),
    onSuccess: (summary) => {
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
      void queryClient.invalidateQueries({ queryKey: ['packs'] });
      void queryClient.invalidateQueries({ queryKey: ['sources'] });
      setBannerMessage(
        summary.alreadyRunning
          ? t('feed.fetchRunningNotice')
          : t('feed.fetchDoneNotice', {
              sources: summary.sourcesProcessed,
              discovered: summary.itemsDiscovered,
              analyzed: summary.itemsAnalyzed,
            })
      );
    },
  });

  // Auto-dismiss banner
  useEffect(() => {
    if (!bannerMessage) return;
    const timer = window.setTimeout(() => setBannerMessage(null), 4500);
    return () => window.clearTimeout(timer);
  }, [bannerMessage]);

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
        e.preventDefault();
        requireAdmin(() =>
          toggleNoteMutation.mutate({
            id: activeItem.id,
            isRead: !activeItem.note.isRead,
          })
        );
        return;
      }

      if (e.key === 'b') {
        e.preventDefault();
        requireAdmin(() =>
          toggleNoteMutation.mutate({
            id: activeItem.id,
            isBookmarked: !activeItem.note.isBookmarked,
          })
        );
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [items, selectedIndex, navigate, requireAdmin, toggleNoteMutation, loginModalOpen, ingestOpen]);

  const selectPack = (code: string) => {
    setSelectedIndex(-1);
    if (code === 'all') {
      setSearchParams({});
    } else {
      setSearchParams({ pack: code });
    }
  };

  const selectSource = (value: string) => {
    setSelectedIndex(-1);
    if (!value || value === 'all') {
      if (pack !== 'all') {
        setSearchParams({ pack });
      } else {
        setSearchParams({});
      }
    } else {
      setSearchParams({ sourceId: value });
    }
  };

  const packBadgeCount = (code: string): number | null => {
    if (stats) {
      if (code === 'all') {
        return unreadOnly ? stats.unreadItems : stats.totalItems;
      }
      const found = stats.byPack?.find((p) => p.packCode === code);
      if (found) return unreadOnly ? found.unread : found.total;
    }
    if (!packs) return null;
    if (code === 'all') return packs.reduce((sum, p) => sum + p.itemCount, 0);
    return packs.find((p) => p.code === code)?.itemCount ?? 0;
  };

  const markAllLabel =
    sourceId !== null
      ? t('feed.markFeedRead')
      : pack !== 'all'
        ? t('feed.markPackRead')
        : t('feed.markAllRead');

  const hasActiveFilters =
    sourceId !== null ||
    contentType !== 'all' ||
    verdict !== 'all' ||
    riskLevel !== 'all' ||
    unreadOnly ||
    search.trim().length > 0;

  const resetFilters = () => {
    setContentType('all');
    setVerdict('all');
    setRiskLevel('all');
    setUnreadOnly(false);
    setSearch('');
    if (sourceId !== null) setSearchParams({});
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
  const totalItems = stats?.totalItems ?? items.length;

  return (
    <div className="space-y-6">
      {/* Collapsible Hero Signal Pulse Card (agytracker.com/zh-CN inspired) */}
      <section className="rounded-card border border-line bg-surface p-5 sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-base font-bold tracking-tight text-ink">{t('hero.title')}</h1>
            {heroCollapsed && (
              <div className="inline-flex items-center gap-2 rounded-md bg-selected px-2.5 py-1 font-mono text-xs font-medium tabular-nums text-selected-ink">
                {unreadCount > 0 ? (
                  <>
                    <span>{t('hero.unreadCount', { count: unreadCount })}</span>
                    {mustReadUnread > 0 && (
                      <>
                        <span className="opacity-45">/</span>
                        <span>{t('hero.mustReadCount', { count: mustReadUnread })}</span>
                      </>
                    )}
                  </>
                ) : (
                  <span>{t('hero.allCaughtUp')}</span>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setHeroCollapsed((v) => !v)}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-canvas text-muted transition-colors hover:bg-elevated hover:text-ink"
            aria-label={heroCollapsed ? t('hero.expandAria') : t('hero.collapseAria')}
            aria-expanded={!heroCollapsed}
          >
            {heroCollapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
          </button>
        </div>

        {!heroCollapsed && (
          <div className="mt-4 space-y-5">
            {/* Signature High-Contrast Monochrome Pill */}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  if (mustReadUnread > 0) {
                    setVerdict('must_read');
                    setUnreadOnly(true);
                  } else if (unreadCount > 0) {
                    setUnreadOnly(true);
                  }
                }}
                className="inline-flex items-baseline gap-3 rounded-lg bg-selected px-4 py-2.5 text-selected-ink transition-opacity hover:opacity-90"
              >
                {unreadCount > 0 ? (
                  <>
                    <span className="font-mono text-xl font-semibold tracking-tight tabular-nums sm:text-2xl">
                      {t('hero.unreadCount', { count: unreadCount })}
                    </span>
                    <span className="h-4 w-px bg-selected-ink/25" aria-hidden="true" />
                    <span className="font-mono text-sm font-medium tabular-nums opacity-90 sm:text-base">
                      {t('hero.mustReadCount', { count: mustReadUnread })}
                    </span>
                  </>
                ) : (
                  <span className="text-lg font-bold tracking-tight sm:text-xl">
                    {t('hero.allCaughtUp')}
                  </span>
                )}
              </button>

              {stats && (
                <span className="text-xs text-muted">
                  {t('hero.todaySummary', { today: todayItems, total: totalItems })}
                </span>
              )}
            </div>

            {/* Featured Must-Read Signal + Primary CTA */}
            <div className="flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1">
                {featuredItem ? (
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="inline-flex shrink-0 items-center rounded border border-sem-green/25 bg-sem-green/[0.08] px-1.5 py-0.5 text-[11px] font-medium text-sem-green">
                      {t('hero.featuredLabel')}
                    </span>
                    <Link
                      to={`/items/${featuredItem.id}`}
                      className="fathom-link min-w-0 truncate text-sm font-semibold text-ink"
                    >
                      {featuredItem.title}
                    </Link>
                    <time
                      dateTime={featuredItem.publishedAt}
                      className="shrink-0 font-mono text-xs tabular-nums text-muted"
                    >
                      {formatMonthDay(featuredItem.publishedAt, locale)}
                    </time>
                  </div>
                ) : (
                  <p className="text-xs text-muted">{t('hero.noFeatured')}</p>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {unreadCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => requireAdmin(() => markAllReadMutation.mutate())}
                    disabled={markAllReadMutation.isPending}
                    title={
                      isAdmin
                        ? t('feed.markReadScopeTitle', { action: markAllLabel })
                        : t('feed.markReadLoginTitle')
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-selected px-3.5 py-2 text-xs font-medium text-selected-ink transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    <CheckCheck className="h-3.5 w-3.5" />
                    <span>{markAllReadMutation.isPending ? t('feed.markingRead') : markAllLabel}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => requireAdmin(() => fetchNowMutation.mutate())}
                    disabled={fetchNowMutation.isPending}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-selected px-3.5 py-2 text-xs font-medium text-selected-ink transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${fetchNowMutation.isPending ? 'animate-spin' : ''}`}
                    />
                    <span>
                      {fetchNowMutation.isPending ? t('hero.fetching') : t('hero.fetchNow')}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Action Feedback Banner */}
      {bannerMessage && (
        <div className="flex items-center justify-between gap-3 rounded-card border border-line bg-elevated px-4 py-2.5 text-xs font-medium text-ink">
          <span>{bannerMessage}</span>
          <button
            type="button"
            onClick={() => setBannerMessage(null)}
            className="rounded-full p-1 text-muted hover:bg-surface hover:text-ink"
            aria-label={t('feed.dismissMessageAria')}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Segmented Starter Pack Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-line pb-3.5">
        {packTabs.map((tab) => {
          const active = sourceId === null && pack === tab.code;
          const count = packBadgeCount(tab.code);
          return (
            <button
              key={tab.code}
              type="button"
              onClick={() => selectPack(tab.code)}
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                active
                  ? 'bg-selected text-selected-ink'
                  : 'text-muted hover:bg-elevated hover:text-ink'
              }`}
            >
              <span>{tab.label}</span>
              {count !== null && (
                <span
                  className={`font-mono text-xs tabular-nums ${
                    active ? 'opacity-75' : 'text-muted'
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Inline Filter Strip */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Search Input */}
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
            <input
              ref={searchInputRef}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('feed.searchPlaceholder')}
              className="w-full rounded-lg border border-line bg-surface py-2 pl-9 pr-9 text-sm text-ink outline-none transition-colors focus:border-ink"
            />
            {!search && (
              <kbd className="pointer-events-none absolute right-2.5 top-2 hidden rounded border border-line bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-muted sm:inline-block">
                /
              </kbd>
            )}
          </div>

          {/* Unread Only Toggle */}
          <button
            type="button"
            onClick={() => setUnreadOnly((v) => !v)}
            aria-pressed={unreadOnly}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors ${
              unreadOnly
                ? 'border-selected bg-selected text-selected-ink'
                : 'border-line bg-surface text-ink hover:bg-elevated'
            }`}
          >
            <span>{t('feed.unreadOnly')}</span>
            {typeof stats?.unreadItems === 'number' && sourceId === null && pack === 'all' && (
              <span className="font-mono text-[11px] tabular-nums opacity-75">
                {stats.unreadItems}
              </span>
            )}
          </button>

          {/* Source Selector (preserves ?sourceId= filtering) */}
          <select
            value={sourceId !== null ? String(sourceId) : 'all'}
            onChange={(e) => selectSource(e.target.value)}
            aria-label={t('feed.filterSourceAria')}
            className="h-9 max-w-[210px] rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink outline-none focus:border-ink"
          >
            <option value="all">{t('feed.allSourcesOption')}</option>
            {sourceOptions.map((src) => (
              <option key={src.sourceId} value={String(src.sourceId)}>
                {src.unread > 0
                  ? t('feed.sourceOptionUnread', { name: src.sourceName, unread: src.unread })
                  : src.sourceName}
              </option>
            ))}
          </select>

          {/* Card / Compact View Toggle */}
          <div
            className="inline-flex h-9 items-center rounded-lg border border-line bg-surface p-0.5"
            role="group"
            aria-label={t('feed.viewModeAria')}
          >
            <button
              type="button"
              onClick={() => setViewMode('card')}
              title={t('feed.cardView')}
              aria-label={t('feed.cardView')}
              className={`inline-flex h-full items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors ${
                viewMode === 'card'
                  ? 'bg-elevated text-ink'
                  : 'text-muted hover:text-ink'
              }`}
            >
              <LayoutList className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t('feed.cardViewShort')}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('compact')}
              title={t('feed.compactView')}
              aria-label={t('feed.compactView')}
              className={`inline-flex h-full items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors ${
                viewMode === 'compact'
                  ? 'bg-elevated text-ink'
                  : 'text-muted hover:text-ink'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t('feed.compactViewShort')}</span>
            </button>
          </div>

          {/* Ingest URL Button */}
          <button
            type="button"
            onClick={() => requireAdmin(() => setIngestOpen(true))}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-elevated"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t('nav.ingestUrl')}</span>
          </button>
        </div>

        {/* Secondary Precision Filters (Type / Verdict / Risk / Reset) */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={verdict}
              onChange={(e) => setVerdict(e.target.value)}
              aria-label={t('feed.filterVerdictAria')}
              className="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-ink"
            >
              <option value="all">{t('feed.allVerdicts')}</option>
              <option value="must_read">{t('badge.verdict.must_read')}</option>
              <option value="skim">{t('badge.verdict.skim')}</option>
              <option value="skip">{t('badge.verdict.skip')}</option>
            </select>

            <select
              value={contentType}
              onChange={(e) => setContentType(e.target.value)}
              aria-label={t('feed.filterTypeAria')}
              className="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-ink"
            >
              <option value="all">{t('feed.allTypes')}</option>
              <option value="skill">{t('badge.type.skill')}</option>
              <option value="harness">{t('badge.type.harness')}</option>
              <option value="agent">{t('badge.type.agent')}</option>
              <option value="repo">{t('badge.type.repo')}</option>
              <option value="article">{t('badge.type.article')}</option>
            </select>

            <select
              value={riskLevel}
              onChange={(e) => setRiskLevel(e.target.value)}
              aria-label={t('feed.filterRiskAria')}
              className="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-ink"
            >
              <option value="all">{t('feed.allRisks')}</option>
              <option value="low">{t('badge.risk.low')}</option>
              <option value="medium">{t('badge.risk.medium')}</option>
              <option value="high">{t('badge.risk.high')}</option>
            </select>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-muted hover:bg-elevated hover:text-ink"
              >
                <X className="h-3 w-3" />
                <span>{t('feed.resetFilters')}</span>
              </button>
            )}
          </div>

          {items.length > 0 && (
            <span className="font-mono text-xs tabular-nums text-muted">
              {t('feed.shownCount', { count: items.length })}
            </span>
          )}
        </div>
      </div>

      {/* Signal Stream */}
      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className={`animate-pulse rounded-card border border-line bg-surface ${
                viewMode === 'compact' ? 'h-14' : 'h-36'
              }`}
            />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-card border border-sem-red/30 bg-sem-red/[0.06] p-4 text-sm text-sem-red">
          {t('feed.loadError')}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-card border border-line bg-surface p-10 text-center">
          <p className="text-sm font-semibold text-ink">{t('feed.emptyTitle')}</p>
          <p className="mt-1.5 text-xs text-muted">
            {unreadOnly ? t('feed.emptyUnreadHint') : t('feed.emptyDefaultHint')}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="mt-4 rounded-lg border border-line bg-canvas px-3.5 py-1.5 text-xs font-medium text-ink hover:bg-elevated"
            >
              {unreadOnly ? t('feed.showAllSignals') : t('feed.resetFilters')}
            </button>
          )}
        </div>
      ) : viewMode === 'compact' ? (
        <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
          {items.map((item, idx) => (
            <CompactSignalRow
              key={item.id}
              item={item}
              selected={idx === selectedIndex}
              onSelect={() => setSelectedIndex(idx)}
              setRef={(el) => registerItemRef(item.id, el)}
              onToggleBookmark={() =>
                requireAdmin(() =>
                  toggleNoteMutation.mutate({
                    id: item.id,
                    isBookmarked: !item.note.isBookmarked,
                  })
                )
              }
              onToggleRead={() =>
                requireAdmin(() =>
                  toggleNoteMutation.mutate({
                    id: item.id,
                    isRead: !item.note.isRead,
                  })
                )
              }
            />
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item, idx) => (
            <CardSignalRow
              key={item.id}
              item={item}
              selected={idx === selectedIndex}
              onSelect={() => setSelectedIndex(idx)}
              setRef={(el) => registerItemRef(item.id, el)}
              onToggleBookmark={() =>
                requireAdmin(() =>
                  toggleNoteMutation.mutate({
                    id: item.id,
                    isBookmarked: !item.note.isBookmarked,
                  })
                )
              }
              onToggleRead={() =>
                requireAdmin(() =>
                  toggleNoteMutation.mutate({
                    id: item.id,
                    isRead: !item.note.isRead,
                  })
                )
              }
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
          </div>
          <span className="font-mono tabular-nums">{t('feed.shownCount', { count: items.length })}</span>
        </div>
      )}

      {ingestOpen && <QuickIngestModal onClose={() => setIngestOpen(false)} />}
    </div>
  );
}

function CardSignalRow({
  item,
  selected,
  onSelect,
  setRef,
  onToggleBookmark,
  onToggleRead,
}: {
  item: ItemCard;
  selected: boolean;
  onSelect: () => void;
  setRef: (el: HTMLElement | null) => void;
  onToggleBookmark: () => void;
  onToggleRead: () => void;
}) {
  const { locale, t } = useI18n();
  const stars = typeof item.metadata?.stars === 'number' ? item.metadata.stars : null;
  const hnPoints = typeof item.metadata?.hn_points === 'number' ? item.metadata.hn_points : null;
  const security = item.analysis?.securityReport;
  const highlights = item.analysis?.highlights?.slice(0, 2) ?? [];

  return (
    <article
      ref={setRef}
      onClick={onSelect}
      className={`relative flex gap-4 rounded-card border bg-surface p-5 transition-colors ${
        item.note.isRead ? 'opacity-75' : ''
      } ${
        selected
          ? 'border-selected ring-1 ring-selected'
          : 'border-line hover:border-ink/25'
      }`}
    >
      {/* Subtle unread indicator bar */}
      {!item.note.isRead && (
        <span
          className="absolute bottom-5 left-0 top-5 w-[2px] rounded-r bg-ink"
          aria-hidden="true"
        />
      )}

      <ScoreDial score={item.analysis?.score} />

      <div className="min-w-0 flex-1 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <VerdictBadge verdict={item.analysis?.verdict} />
          <ContentTypeBadge type={item.contentType} />
          <ProvenanceBadge provenance={item.provenance} />
          <SecurityBadge riskLevel={security?.risk_level} hasSkillMd={security?.has_skill_md} />
          {stars !== null && stars > 0 && (
            <span className="inline-flex items-center gap-1 font-mono text-xs tabular-nums text-muted">
              <Star className="h-3.5 w-3.5" />
              {stars.toLocaleString()}
            </span>
          )}
          {hnPoints !== null && hnPoints > 0 && (
            <span className="inline-flex items-center gap-1 font-mono text-xs tabular-nums text-muted">
              <Flame className="h-3.5 w-3.5" />
              {t('feed.hnPoints', { points: hnPoints })}
            </span>
          )}
        </div>

        <div>
          <Link
            to={`/items/${item.id}`}
            className={`fathom-link text-base leading-snug tracking-tight ${
              item.note.isRead ? 'font-medium text-ink/90' : 'font-bold text-ink'
            }`}
          >
            {item.title}
          </Link>
          <p className="mt-1.5 max-w-[74ch] text-sm leading-relaxed text-muted">
            {item.analysis?.oneLiner || item.rawSummary}
          </p>
        </div>

        {highlights.length > 0 && (
          <ul className="max-w-[74ch] space-y-1 text-xs leading-relaxed text-muted">
            {highlights.map((h, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-muted" />
                <span>{h}</span>
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted">
            <span className="font-medium text-ink">{item.sourceName}</span>
            {item.author && item.author !== item.sourceName && <span>{item.author}</span>}
            <time
              dateTime={item.publishedAt}
              title={formatDateTime(item.publishedAt, locale)}
              className="font-mono tabular-nums"
            >
              {formatRelativeDate(item.publishedAt, locale) ||
                formatShortDate(item.publishedAt, locale)}
            </time>
            {item.analysis?.tags?.slice(0, 3).map((tag) => (
              <span
                key={tag}
                className="rounded bg-elevated px-1.5 py-0.5 font-mono text-[11px] text-muted"
              >
                #{tag}
              </span>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleBookmark();
              }}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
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
              <Bookmark className={`h-3.5 w-3.5 ${item.note.isBookmarked ? 'fill-current' : ''}`} />
              <span>{item.note.isBookmarked ? t('feed.saved') : t('feed.save')}</span>
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleRead();
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-muted transition-colors hover:bg-elevated hover:text-ink"
              title={item.note.isRead ? t('feed.markUnreadTitle') : t('feed.markReadTitle')}
            >
              {item.note.isRead ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-sem-green" />
              ) : (
                <Circle className="h-3.5 w-3.5" />
              )}
              <span>{item.note.isRead ? t('feed.read') : t('feed.unread')}</span>
            </button>

            <a
              href={item.canonicalUrl}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center justify-center rounded-lg border border-line bg-surface p-1.5 text-muted transition-colors hover:bg-elevated hover:text-ink"
              title={t('feed.openCanonicalTitle')}
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </div>
    </article>
  );
}

function CompactSignalRow({
  item,
  selected,
  onSelect,
  setRef,
  onToggleBookmark,
  onToggleRead,
}: {
  item: ItemCard;
  selected: boolean;
  onSelect: () => void;
  setRef: (el: HTMLElement | null) => void;
  onToggleBookmark: () => void;
  onToggleRead: () => void;
}) {
  const { locale, t } = useI18n();
  const score = typeof item.analysis?.score === 'number' ? item.analysis.score : 0;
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
      className={`group flex items-center gap-3 px-4 py-3 text-sm transition-colors ${
        item.note.isRead ? 'opacity-70' : ''
      } ${selected ? 'bg-elevated ring-1 ring-inset ring-selected' : 'hover:bg-elevated/60'}`}
    >
      {/* Unread Indicator */}
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
          item.note.isRead ? 'bg-transparent' : 'bg-ink'
        }`}
        title={item.note.isRead ? t('feed.read') : t('feed.unread')}
      />

      {/* Compact Score */}
      <span
        className={`w-8 shrink-0 rounded border py-0.5 text-center font-mono text-[11px] font-semibold tabular-nums ${scoreTone}`}
        title={t('feed.compactScoreTitle', { score })}
      >
        {score}
      </span>

      {/* Title & One-liner */}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2.5">
          <Link
            to={`/items/${item.id}`}
            className={`fathom-link truncate ${
              item.note.isRead ? 'font-normal text-ink/85' : 'font-semibold text-ink'
            }`}
          >
            {item.title}
          </Link>
          <span className="hidden truncate text-xs text-muted lg:inline">
            {item.analysis?.oneLiner || item.rawSummary}
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-3 text-[11px] text-muted sm:hidden">
          <span className="truncate">{item.sourceName}</span>
          <time dateTime={item.publishedAt} className="font-mono tabular-nums">
            {formatRelativeDate(item.publishedAt, locale)}
          </time>
        </div>
      </div>

      {/* Verdict & Source */}
      <div className="hidden shrink-0 items-center gap-2.5 md:flex">
        <VerdictBadge verdict={item.analysis?.verdict} />
        <span className="max-w-[140px] truncate text-xs text-muted" title={item.sourceName}>
          {item.sourceName}
        </span>
      </div>

      {/* Date */}
      <time
        dateTime={item.publishedAt}
        title={formatDateTime(item.publishedAt, locale)}
        className="hidden w-16 shrink-0 text-right font-mono text-[11px] tabular-nums text-muted sm:block"
      >
        {formatRelativeDate(item.publishedAt, locale)}
      </time>

      {/* Quick Actions */}
      <div className="flex shrink-0 items-center gap-1">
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
            item.note.isBookmarked ? t('feed.removeBookmarkTitle') : t('feed.bookmarkShortTitle')
          }
        >
          <Bookmark className={`h-3.5 w-3.5 ${item.note.isBookmarked ? 'fill-current' : ''}`} />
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
