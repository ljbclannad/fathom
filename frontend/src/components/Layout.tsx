import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  Bookmark,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Columns2,
  Compass,
  Folder,
  Inbox,
  LayoutGrid,
  List,
  LogIn,
  LogOut,
  Menu,
  Moon,
  Newspaper,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Rss,
  Sparkles,
  Sun,
  Trophy,
  X,
} from 'lucide-react';
import { api, API_BASE, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { copyTextToClipboard } from '../lib/clipboard';
import { useI18n } from '../lib/i18n';
import { getPackLabel, STARTER_PACKS } from '../lib/packs';
import { buildCuratedRssUrl, localeToRssLang, normalizeRssQuery } from '../lib/rss';
import { formatShortSourceName } from '../lib/signals';
import { useTheme } from '../lib/theme';
import { cn } from '../lib/utils';
import { useWorkbench, type ViewMode } from '../lib/workbench';
import type { SourceStat, UserProfile } from '../types';
import { FathomMark } from './FathomMark';
import { FathomMascot } from './FathomMascot';
import { SearchBox } from './SearchBox';

const QuickIngestModal = lazy(() =>
  import('./QuickIngestModal').then((m) => ({ default: m.QuickIngestModal })),
);
const ShortcutsModal = lazy(() =>
  import('./ShortcutsModal').then((m) => ({ default: m.ShortcutsModal })),
);
import {
  Badge,
  Button,
  buttonVariants,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Separator,
} from './ui';

const EXPANDED_PACKS_KEY = 'fathom_expanded_packs_v2';

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

function loadExpandedPacks(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(EXPANDED_PACKS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, boolean>;
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore
  }
  return {};
}

export function Layout({ children }: { children: React.ReactNode }) {
  const {
    user,
    isAuthenticated,
    isAdmin,
    githubOAuthEnabled,
    authError,
    clearAuthError,
    requireAuth,
    openLoginModal,
    logout,
    loginModalOpen,
    closeLoginModal,
    login,
  } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { locale, setLocale, t } = useI18n();
  const {
    sidebarCollapsed,
    toggleSidebar,
    mobileDrawerOpen,
    setMobileDrawerOpen,
    viewMode,
    setViewMode,
    unreadOnly,
    setUnreadOnly,
    search,
    setSearch,
    searchInputRef,
    ingestOpen,
    setIngestOpen,
    shortcutsOpen,
    setShortcutsOpen,
    bannerMessage,
    setBannerMessage,
    triggerFetchNow,
    isFetchingNow,
    triggerMarkScopeRead,
    isMarkingRead,
  } = useWorkbench();

  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const isRadarRoute = location.pathname === '/';
  const isDetailRoute = location.pathname.startsWith('/items/');
  const isDigestRoute = location.pathname === '/digest';
  const isWeeklyRoute = location.pathname === '/weekly';
  const isModelsRoute = location.pathname === '/models';
  const isLibraryRoute = location.pathname === '/library';
  const isSourcesRoute = location.pathname === '/sources';

  const activePackParam = isRadarRoute ? searchParams.get('pack') || 'all' : 'all';
  const activeSourceIdRaw = isRadarRoute ? searchParams.get('sourceId') : null;
  const parsedSourceId = activeSourceIdRaw ? Number(activeSourceIdRaw) : null;
  const activeSourceId =
    parsedSourceId !== null && !Number.isNaN(parsedSourceId) ? parsedSourceId : null;
  const activeVerdictParam = isRadarRoute ? searchParams.get('verdict') || 'all' : 'all';
  const activePack = activeSourceId !== null ? 'all' : activePackParam;

  const [expandedPacks, setExpandedPacks] = useState<Record<string, boolean>>(loadExpandedPacks);
  const [rssCopied, setRssCopied] = useState(false);
  const rssCopyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rssCopyTimerRef.current !== null) {
        window.clearTimeout(rssCopyTimerRef.current);
      }
    };
  }, []);

  const activeRssQuery = isRadarRoute ? normalizeRssQuery(search) : null;
  const hasCustomRssScope = activePack !== 'all' || Boolean(activeRssQuery);

  const handleCopyCuratedRss = async () => {
    const url = buildCuratedRssUrl({
      apiBase: API_BASE,
      lang: localeToRssLang(locale),
      pack: activePack,
      q: activeRssQuery,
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

  const { data: stats } = useQuery({
    queryKey: ['stats'],
    queryFn: api.getStatsSummary,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  const { data: sources = [] } = useQuery({
    queryKey: ['sources', 'all'],
    queryFn: () => api.listSources('all'),
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  // Merge stats.bySource with enabled sources so all 34+ feeds appear under their pack folder
  const feedsByPack = useMemo(() => {
    const grouped = new Map<string, SourceStat[]>();
    for (const pack of STARTER_PACKS) {
      grouped.set(pack.code, []);
    }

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

    for (const entry of byId.values()) {
      const list = grouped.get(entry.packCode) ?? [];
      list.push(entry);
      grouped.set(entry.packCode, list);
    }

    for (const [code, list] of grouped.entries()) {
      list.sort((a, b) => {
        if (b.unread !== a.unread) return b.unread - a.unread;
        return a.sourceName.localeCompare(b.sourceName);
      });
      grouped.set(code, list);
    }

    return grouped;
  }, [stats, sources]);

  // Auto-expand the pack containing the currently selected source
  useEffect(() => {
    if (activeSourceId === null) return;
    for (const [code, list] of feedsByPack.entries()) {
      if (list.some((f) => f.sourceId === activeSourceId)) {
        setExpandedPacks((prev) => (prev[code] ? prev : { ...prev, [code]: true }));
        break;
      }
    }
  }, [activeSourceId, feedsByPack]);

  useEffect(() => {
    try {
      localStorage.setItem(EXPANDED_PACKS_KEY, JSON.stringify(expandedPacks));
    } catch {
      // ignore
    }
  }, [expandedPacks]);

  // Close mobile drawer on route / filter change
  useEffect(() => {
    setMobileDrawerOpen(false);
  }, [location.pathname, location.search, setMobileDrawerOpen]);

  // Global '?' (shortcuts) and '[' (toggle left rail) shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (loginModalOpen || ingestOpen) return;
      if (e.key === 'Escape' && mobileDrawerOpen) {
        setMobileDrawerOpen(false);
        return;
      }
      if (isTypingTarget(e.target)) return;
      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (e.key === '[') {
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [loginModalOpen, ingestOpen, mobileDrawerOpen, setMobileDrawerOpen, setShortcutsOpen, toggleSidebar]);

  const toggleLocale = () => {
    setLocale(locale === 'zh-CN' ? 'en' : 'zh-CN');
  };

  const togglePackFolder = (code: string) => {
    setExpandedPacks((prev) => ({ ...prev, [code]: !prev[code] }));
  };

  const getPackUnread = (code: string): number => {
    const found = stats?.byPack?.find((p) => p.packCode === code);
    return found?.unread ?? 0;
  };

  // Compute active scope title & unread count for the Sticky Command Top Bar
  const activeScope = useMemo(() => {
    if (isDigestRoute) return { title: t('nav.digest'), unread: null as number | null };
    if (isWeeklyRoute) return { title: t('nav.weekly'), unread: null as number | null };
    if (isModelsRoute) return { title: t('nav.models'), unread: null as number | null };
    if (isLibraryRoute)
      return { title: t('nav.library'), unread: isAuthenticated ? (stats?.bookmarkedItems ?? null) : null };
    if (isSourcesRoute) return { title: t('nav.sources'), unread: sources.length || null };
    if (isDetailRoute) return { title: t('nav.readerScopeTitle'), unread: null };

    if (activeSourceId !== null) {
      const foundStat = stats?.bySource?.find((s) => s.sourceId === activeSourceId);
      const foundSrc = sources.find((s) => s.id === activeSourceId);
      const rawSourceName = foundStat?.sourceName || foundSrc?.name;
      return {
        title: rawSourceName
          ? formatShortSourceName(rawSourceName, locale)
          : t('feed.fallbackSourceName', { id: activeSourceId }),
        unread: isAuthenticated ? (foundStat?.unread ?? null) : null,
      };
    }

    if (activeVerdictParam === 'must_read' && activePack === 'all') {
      return {
        title: t('nav.mustRead'),
        unread: isAuthenticated ? (stats?.mustReadUnread ?? null) : null,
      };
    }

    if (activePack !== 'all') {
      const packStat = stats?.byPack?.find((p) => p.packCode === activePack);
      return {
        title: getPackLabel(activePack, locale),
        unread: isAuthenticated ? (packStat?.unread ?? null) : null,
      };
    }

    return {
      title: t('nav.radar'),
      unread: isAuthenticated ? (stats?.unreadItems ?? null) : null,
    };
  }, [
    isDigestRoute,
    isWeeklyRoute,
    isModelsRoute,
    isLibraryRoute,
    isSourcesRoute,
    isDetailRoute,
    isAuthenticated,
    activeSourceId,
    activeVerdictParam,
    activePack,
    stats,
    sources,
    locale,
    t,
  ]);

  const markAllLabel =
    activeSourceId !== null
      ? t('feed.markFeedRead')
      : activePack !== 'all'
        ? t('feed.markPackRead')
        : t('feed.markAllRead');

  const totalSourceCount = sources.length > 0 ? sources.length : (stats?.bySource?.length ?? 0);

  const isAllSignalsActive =
    isRadarRoute && activeSourceId === null && activePack === 'all' && activeVerdictParam !== 'must_read';
  const isMustReadActive =
    isRadarRoute && activeSourceId === null && activePack === 'all' && activeVerdictParam === 'must_read';

  const isDesktopSplitViewport = isRadarRoute && viewMode === 'split';

  const renderRailContent = (collapsed: boolean, isMobile = false) => (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      {/* Rail Brand Header */}
      <div
        className={cn(
          'flex h-12 shrink-0 items-center border-b border-sidebar-border/70 lg:border-b-0',
          collapsed ? 'justify-center px-1.5' : 'justify-between px-3',
        )}
      >
        <Link
          to="/"
          className="flex min-w-0 items-center gap-2.5 rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-sidebar-ring/50"
          title="Fathom"
        >
          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground shadow-xs">
            <FathomMark className="h-[18px] w-[18px]" />
          </span>
          {!collapsed && (
            <span className="truncate text-[15px] font-semibold tracking-tight text-sidebar-foreground">
              Fathom
            </span>
          )}
        </Link>

        {isMobile ? (
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            onClick={() => setMobileDrawerOpen(false)}
            aria-label={t('nav.closeSidebarAria')}
          >
            <X className="size-4" />
          </Button>
        ) : !collapsed ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={toggleSidebar}
            className="size-7 text-muted-foreground hover:bg-background/60 hover:text-foreground"
            title={t('nav.collapseRailTitle')}
            aria-label={t('nav.collapseRailTitle')}
          >
            <PanelLeftClose className="size-4" />
          </Button>
        ) : null}
      </div>

      {/* Expand Toggle when collapsed on desktop */}
      {collapsed && !isMobile && (
        <div className="flex justify-center py-1.5">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={toggleSidebar}
            className="text-muted-foreground hover:bg-background/60 hover:text-foreground"
            title={t('nav.expandRailTitle')}
            aria-label={t('nav.expandRailTitle')}
          >
            <PanelLeftOpen className="size-4" />
          </Button>
        </div>
      )}

      {/* Primary Navigation (3 balanced semantic groups) */}
      <nav
        className={cn('shrink-0', collapsed ? 'space-y-1 px-1.5 py-2' : 'space-y-2.5 px-2 py-2')}
        aria-label={t('nav.primaryNavAria')}
      >
        {/* Group 1: Tech Radar */}
        <div className="space-y-0.5">
          {!collapsed && (
            <div className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">
              {t('nav.groupRadar')}
            </div>
          )}
          <RailNavItem
            icon={<Inbox className="size-4 shrink-0" />}
            label={t('nav.radar')}
            badge={isAuthenticated ? stats?.unreadItems : undefined}
            active={isAllSignalsActive}
            collapsed={collapsed}
            onClick={() => navigate('/')}
          />
          <RailNavItem
            icon={<Sparkles className="size-4 shrink-0" />}
            label={t('nav.mustRead')}
            badge={stats?.mustReadUnread && stats.mustReadUnread > 0 ? stats.mustReadUnread : undefined}
            badgeTone="green"
            active={isMustReadActive}
            collapsed={collapsed}
            onClick={() => navigate('/?verdict=must_read')}
          />
          <RailNavItem
            icon={<Newspaper className="size-4 shrink-0" />}
            label={t('nav.digest')}
            active={isDigestRoute}
            collapsed={collapsed}
            onClick={() => navigate('/digest')}
          />
          <RailNavItem
            icon={<Trophy className="size-4 shrink-0" />}
            label={t('nav.weekly')}
            active={isWeeklyRoute}
            collapsed={collapsed}
            onClick={() => navigate('/weekly')}
          />
        </div>

        <Separator className="bg-sidebar-border/70" />

        {/* Group 2: Quick Guide (Restrained native 2-line entry for /models) */}
        <div className="space-y-1">
          {!collapsed && (
            <div className="px-2 pb-0.5 text-[11px] font-medium text-muted-foreground">
              {t('nav.groupQuickGuide')}
            </div>
          )}
          {collapsed ? (
            <RailNavItem
              icon={<Compass className="size-4 shrink-0" />}
              label={t('nav.models')}
              badge={t('nav.modelsNewBadge')}
              badgeTone="green"
              active={isModelsRoute}
              collapsed={collapsed}
              onClick={() => navigate('/models')}
            />
          ) : (
            <button
              type="button"
              onClick={() => navigate('/models')}
              aria-current={isModelsRoute ? 'page' : undefined}
              data-testid="sidebar-models-entry"
              className={cn(
                'group flex w-full flex-col gap-0.5 rounded-lg border px-2.5 py-2 text-left transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-sidebar-ring/50',
                isModelsRoute
                  ? 'border-foreground/25 bg-background shadow-xs ring-1 ring-foreground/10 dark:border-zinc-700 dark:bg-zinc-800/90'
                  : 'border-border/80 bg-background hover:bg-accent/60 dark:bg-zinc-900/90 dark:hover:bg-zinc-800/75',
              )}
            >
              <span className="flex w-full items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500"
                    aria-hidden="true"
                  />
                  <span className="truncate text-[13px] font-semibold leading-tight text-foreground">
                    {t('nav.models')}
                  </span>
                </span>
                <span className="shrink-0 rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-muted-foreground">
                  {t('nav.modelsNewBadge')}
                </span>
              </span>
              <span className="truncate pl-3.5 text-[11px] leading-snug text-muted-foreground">
                {t('nav.modelsSublabel')}
              </span>
            </button>
          )}
        </div>

        <Separator className="bg-sidebar-border/70" />

        {/* Group 3: Personal & Feeds */}
        <div className="space-y-0.5">
          {!collapsed && (
            <div className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">
              {t('nav.groupPersonal')}
            </div>
          )}
          <RailNavItem
            icon={<Bookmark className="size-4 shrink-0" />}
            label={t('nav.library')}
            badge={isAuthenticated ? stats?.bookmarkedItems : undefined}
            active={isLibraryRoute}
            collapsed={collapsed}
            onClick={() => navigate('/library')}
          />
          <RailNavItem
            icon={<Rss className="size-4 shrink-0" />}
            label={t('nav.sources')}
            badge={totalSourceCount > 0 ? totalSourceCount : undefined}
            active={isSourcesRoute}
            collapsed={collapsed}
            onClick={() => navigate('/sources')}
          />
        </div>
      </nav>

      {/* Collapsible Starter Pack Feed Tree */}
      {!collapsed ? (
        <div className="fathom-scroll min-h-0 flex-1 overflow-y-auto border-t border-sidebar-border/70 px-2 py-3">
          <div className="mb-1.5 flex items-center justify-between px-2">
            <span className="text-[11px] font-medium text-muted-foreground">
              {t('nav.feedsTreeTitle')}
            </span>
            {totalSourceCount > 0 && (
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                {totalSourceCount}
              </span>
            )}
          </div>

          <div className="space-y-1">
            {STARTER_PACKS.map((pack) => {
              const packFeeds = feedsByPack.get(pack.code) ?? [];
              const isExpanded = Boolean(expandedPacks[pack.code]);
              const isPackActive =
                isRadarRoute && activeSourceId === null && activePack === pack.code;
              const packUnread = getPackUnread(pack.code);
              const packCount = isAuthenticated ? packUnread : packFeeds.length;

              return (
                <div key={pack.code}>
                  <div
                    className={cn(
                      'group flex items-center gap-1 rounded-md border px-1.5 py-1.5 text-[13px] transition-colors',
                      isPackActive
                        ? 'border-border/60 bg-background font-medium text-foreground shadow-xs dark:border-zinc-700/60 dark:bg-zinc-800/75'
                        : 'border-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground dark:hover:bg-sidebar-accent',
                    )}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        togglePackFolder(pack.code);
                      }}
                      className={cn(
                        'inline-flex size-5 shrink-0 items-center justify-center rounded-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring/50',
                        isPackActive
                          ? 'text-foreground/80 hover:text-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                      aria-label={
                        isExpanded ? t('nav.collapsePackAria') : t('nav.expandPackAria')
                      }
                      aria-expanded={isExpanded}
                    >
                      {isExpanded ? (
                        <ChevronDown className="size-3.5" />
                      ) : (
                        <ChevronRight className="size-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => navigate(`/?pack=${encodeURIComponent(pack.code)}`)}
                      className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring/50"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Folder
                          className={cn(
                            'size-3.5 shrink-0',
                            isPackActive
                              ? 'text-foreground'
                              : 'text-muted-foreground group-hover:text-foreground',
                          )}
                        />
                        <span className="truncate font-medium">
                          {getPackLabel(pack.code, locale)}
                        </span>
                      </span>
                      {packCount > 0 && (
                        <span
                          className={cn(
                            'shrink-0 rounded-sm px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums',
                            isPackActive
                              ? 'bg-muted text-foreground'
                              : 'text-muted-foreground/75',
                          )}
                        >
                          {packCount}
                        </span>
                      )}
                    </button>
                  </div>

                  {isExpanded && (
                    <div className="ml-3.5 mt-0.5 space-y-0.5 border-l border-sidebar-border pl-2">
                      {packFeeds.length === 0 ? (
                        <div className="px-2 py-1 text-[11px] text-muted-foreground">
                          {t('nav.feedsEmpty')}
                        </div>
                      ) : (
                        packFeeds.map((feed) => {
                          const isFeedActive = isRadarRoute && activeSourceId === feed.sourceId;
                          return (
                            <button
                              key={feed.sourceId}
                              type="button"
                              onClick={() => navigate(`/?sourceId=${feed.sourceId}`)}
                              title={feed.sourceName}
                              className={cn(
                                'flex w-full items-center justify-between gap-2 rounded-md border px-2 py-1 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring/50',
                                isFeedActive
                                  ? 'border-border/60 bg-background font-medium text-foreground shadow-xs dark:border-zinc-700/60 dark:bg-zinc-800/75'
                                  : 'border-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground dark:hover:bg-sidebar-accent',
                              )}
                            >
                              <span className="truncate">
                                {formatShortSourceName(feed.sourceName, locale)}
                              </span>
                              {isAuthenticated && feed.unread > 0 && (
                                <span
                                  className={cn(
                                    'shrink-0 font-mono text-[11px] tabular-nums',
                                    isFeedActive
                                      ? 'text-foreground'
                                      : 'text-muted-foreground',
                                  )}
                                >
                                  {feed.unread}
                                </span>
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex-1" />
      )}

      {/* Rail Footer: Compact Primary Actions + Account Status + Mascot Companion */}
      <div className={cn('shrink-0 border-t border-sidebar-border/70', collapsed ? 'p-1.5' : 'p-2')}>
        {collapsed ? (
          <div className="flex flex-col items-center gap-1.5">
            {isAdmin && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  onClick={() => setIngestOpen(true)}
                  title={t('nav.ingestUrl')}
                  aria-label={t('nav.ingestUrl')}
                >
                  <Plus className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  onClick={triggerFetchNow}
                  disabled={isFetchingNow}
                  title={t('nav.fetchNow')}
                  aria-label={t('nav.fetchNow')}
                >
                  <RefreshCw className={cn('size-3.5', isFetchingNow && 'animate-spin')} />
                </Button>
              </>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={toggleTheme}
              className="text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              title={theme === 'dark' ? t('theme.switchToLight') : t('theme.switchToDark')}
              aria-label={t('theme.toggleAria')}
            >
              {theme === 'dark' ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setShortcutsOpen(true)}
              className="font-mono text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              title={t('nav.shortcutsTitle')}
              aria-label={t('nav.shortcutsAria')}
            >
              ?
            </Button>
            {isAuthenticated && user ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={logout}
                className="hover:bg-sidebar-accent"
                title={`${user.displayName || user.username} — ${t('nav.signOut')}`}
                aria-label={t('nav.signOut')}
              >
                <UserAvatar user={user} size="sm" />
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={openLoginModal}
                className="text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                title={t('nav.signIn')}
                aria-label={t('nav.signIn')}
              >
                <LogIn className="size-4" />
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {isAdmin && (
              <div className="grid grid-cols-2 gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => setIngestOpen(true)}
                  className="h-8 justify-center px-2"
                >
                  <Plus className="size-3.5" />
                  <span className="truncate">{t('nav.ingestUrl')}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={triggerFetchNow}
                  disabled={isFetchingNow}
                  className="h-8 justify-center px-2"
                >
                  <RefreshCw className={cn('size-3.5', isFetchingNow && 'animate-spin')} />
                  <span className="truncate">
                    {isFetchingNow ? t('nav.fetching') : t('nav.fetchNow')}
                  </span>
                </Button>
              </div>
            )}

            {isAuthenticated && user && (
              <div className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 text-xs">
                <div className="flex min-w-0 items-center gap-2">
                  <UserAvatar user={user} size="sm" />
                  <span className="truncate font-medium text-sidebar-foreground">
                    {user.displayName || user.username}
                  </span>
                  {isAdmin && (
                    <Badge
                      variant="secondary"
                      className="h-4 border-sidebar-border px-1.5 py-0 text-[10px] leading-none text-muted-foreground"
                    >
                      {t('nav.adminBadge')}
                    </Badge>
                  )}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={logout}
                  className="size-6 shrink-0 text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                  title={t('nav.signOut')}
                  aria-label={t('nav.signOut')}
                >
                  <LogOut className="size-3.5" />
                </Button>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 px-1.5 py-1">
              <div className="flex min-w-0 items-center gap-2">
                <FathomMascot
                  variant="radar"
                  size="sm"
                  className="!h-6 !w-6 !rounded-md !p-0.5"
                />
                <span className="truncate text-xs font-medium tracking-tight text-sidebar-foreground/85">
                  Fathom
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-0.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => void handleCopyCuratedRss()}
                  className={cn(
                    'size-7 text-muted-foreground hover:bg-background/60 hover:text-foreground dark:hover:bg-sidebar-accent',
                    rssCopied &&
                      'bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 hover:text-emerald-700 dark:text-emerald-400 dark:hover:text-emerald-400',
                  )}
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
                >
                  {rssCopied ? <Check className="size-3.5" /> : <Rss className="size-3.5" />}
                </Button>

                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={toggleTheme}
                  className="size-7 text-muted-foreground hover:bg-background/60 hover:text-foreground dark:hover:bg-sidebar-accent"
                  title={theme === 'dark' ? t('theme.switchToLight') : t('theme.switchToDark')}
                  aria-label={t('theme.toggleAria')}
                >
                  {theme === 'dark' ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
                </Button>

                {!isMobile && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setShortcutsOpen(true)}
                    className="size-7 font-mono text-xs text-muted-foreground hover:bg-background/60 hover:text-foreground dark:hover:bg-sidebar-accent"
                    title={t('nav.shortcutsTitle')}
                    aria-label={t('nav.shortcutsAria')}
                  >
                    ?
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div
      className={cn(
        'flex min-h-screen bg-sidebar text-foreground lg:gap-2 lg:p-2',
        isDesktopSplitViewport && 'xl:h-screen xl:overflow-hidden',
      )}
    >
      {/* Desktop Persistent Collapsible Left RSS Sidebar (sits directly on bg-sidebar) */}
      <aside
        className={cn(
          'sticky top-2 hidden h-[calc(100vh-1rem)] shrink-0 bg-sidebar transition-[width] duration-200 lg:block',
          sidebarCollapsed ? 'w-[56px]' : 'w-[248px]',
        )}
      >
        {renderRailContent(sidebarCollapsed, false)}
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-[1px]"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <aside className="relative z-10 h-full w-[272px] max-w-[85vw] border-r border-sidebar-border bg-sidebar shadow-lg">
            {renderRailContent(false, true)}
          </aside>
        </div>
      )}

      {/* Authentic shadcn SidebarInset Elevated Canvas */}
      <div
        className={cn(
          'flex min-w-0 flex-1 flex-col overflow-clip bg-background lg:rounded-xl lg:border lg:border-border lg:shadow-xs dark:lg:border-zinc-800/95',
          isDesktopSplitViewport && 'xl:h-full xl:overflow-hidden',
        )}
      >
        {/* Crisp Single-Row Top Command Header (48px) */}
        <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center justify-between gap-1.5 border-b border-border bg-background/95 px-3 backdrop-blur-md sm:gap-3 sm:px-4">
          {/* Left: Mobile Drawer Toggle + Scope Title + Unread Badge + Unread/All Segmented Control */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              onClick={() => setMobileDrawerOpen(true)}
              className="size-9 shrink-0 md:size-8 lg:hidden"
              aria-label={t('nav.openSidebarAria')}
            >
              <Menu className="size-4" />
            </Button>

            <div className="flex min-w-0 items-center gap-2">
              <h1 className="truncate text-sm font-semibold tracking-tight text-foreground sm:text-[15px]">
                {activeScope.title}
              </h1>
              {typeof activeScope.unread === 'number' && activeScope.unread > 0 && (
                <Badge
                  variant="secondary"
                  className="h-5 rounded-full border-border/70 px-2 py-0 font-mono text-[11px] leading-none tabular-nums"
                >
                  {activeScope.unread}
                </Badge>
              )}
            </div>

            {isRadarRoute && isAuthenticated && (
              <div
                className="ml-1 hidden h-8 items-center rounded-md border border-border bg-muted p-0.5 sm:inline-flex"
                role="group"
                aria-label={t('feed.readFilterAria')}
              >
                <button
                  type="button"
                  onClick={() => setUnreadOnly(true)}
                  aria-pressed={unreadOnly}
                  className={cn(
                    'inline-flex h-full items-center rounded-[5px] border border-transparent px-2.5 text-xs font-medium transition-[color,box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                    unreadOnly
                      ? 'bg-background text-foreground shadow-xs dark:border-input dark:bg-input/30'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t('feed.unreadOnly')}
                </button>
                <button
                  type="button"
                  onClick={() => setUnreadOnly(false)}
                  aria-pressed={!unreadOnly}
                  className={cn(
                    'inline-flex h-full items-center rounded-[5px] border border-transparent px-2.5 text-xs font-medium transition-[color,box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                    !unreadOnly
                      ? 'bg-background text-foreground shadow-xs dark:border-input dark:bg-input/30'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t('feed.all')}
                </button>
              </div>
            )}
          </div>

          {/* Center: Instant Search Input with inline '/' shortcut Kbd & hot keyword suggestions (on Radar) */}
          {isRadarRoute && (
            <SearchBox
              value={search}
              onChange={setSearch}
              inputRef={searchInputRef}
              placeholder={t('feed.searchPlaceholder')}
              showShortcutHint
              containerClassName="hidden max-w-md flex-1 md:block"
              inputClassName="h-8"
            />
          )}

          {/* Right: 3 Clean Groups — View Mode (+ Mark Read), 中/EN, Account / Login */}
          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            {isRadarRoute && (
              <>
                <ViewModeSegmented value={viewMode} onChange={setViewMode} />

                {isAuthenticated && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      requireAuth(() =>
                        triggerMarkScopeRead({
                          packCode:
                            activeSourceId === null && activePack !== 'all' ? activePack : null,
                          sourceId: activeSourceId,
                        }),
                      )
                    }
                    disabled={isMarkingRead}
                    className="h-9 min-w-[36px] px-2 md:h-8 md:min-w-0 md:px-2.5"
                    title={t('feed.markReadScopeTitle', { action: markAllLabel })}
                  >
                    <CheckCheck className="size-3.5 text-muted-foreground" />
                    <span className="hidden 2xl:inline">
                      {isMarkingRead ? t('feed.markingRead') : markAllLabel}
                    </span>
                  </Button>
                )}

                <Separator orientation="vertical" className="mx-0.5 hidden h-4 sm:block" />
              </>
            )}

            {/* 中 / EN */}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={toggleLocale}
              className="h-9 gap-0.5 px-2 text-muted-foreground md:h-8"
              title={t('lang.switchTitle')}
              aria-label={t('lang.switchAria')}
            >
              <span
                className={
                  locale === 'zh-CN' ? 'font-semibold text-foreground' : 'text-muted-foreground'
                }
              >
                中
              </span>
              <span className="text-border">/</span>
              <span
                className={cn(
                  'font-mono text-[11px]',
                  locale === 'en' ? 'font-semibold text-foreground' : 'text-muted-foreground',
                )}
              >
                EN
              </span>
            </Button>

            {/* Account Display / Sign In Button */}
            {isAuthenticated && user ? (
              <div className="inline-flex h-9 items-center gap-1.5 rounded-md border border-input bg-background pl-1.5 pr-1 text-xs shadow-xs dark:bg-input/30 md:h-8">
                <UserAvatar user={user} size="sm" />
                <span className="hidden max-w-[110px] truncate font-medium text-foreground sm:inline">
                  {user.displayName || user.username}
                </span>
                {isAdmin && (
                  <Badge
                    variant="secondary"
                    className="hidden h-4 px-1.5 py-0 text-[10px] leading-none text-muted-foreground md:inline-flex"
                  >
                    {t('nav.adminBadge')}
                  </Badge>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={logout}
                  className="size-7 text-muted-foreground hover:text-foreground md:size-6"
                  title={t('nav.signOut')}
                  aria-label={t('nav.signOut')}
                >
                  <LogOut className="size-3.5" />
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={openLoginModal}
                className="h-9 min-w-[36px] px-2.5 md:h-8 md:min-w-0"
                title={t('nav.adminLoginTitle')}
              >
                <LogIn className="size-3.5" />
                <span className="hidden sm:inline">{t('nav.signIn')}</span>
              </Button>
            )}
          </div>
        </header>

        {/* OAuth Callback Error Banner */}
        {authError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 border-b border-destructive/25 bg-destructive/10 px-4 py-2 text-xs font-medium text-destructive"
          >
            <span className="flex items-center gap-2">
              <AlertCircle className="size-3.5 shrink-0" />
              <span>{formatOAuthError(authError, t)}</span>
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={clearAuthError}
              className="size-6 text-destructive/80 hover:bg-destructive/15 hover:text-destructive"
              aria-label={t('feed.dismissMessageAria')}
            >
              <X className="size-3.5" />
            </Button>
          </div>
        )}

        {/* Global Action Feedback Banner (from Fetch / Mark Read) */}
        {bannerMessage && (
          <div className="flex items-center justify-between gap-3 border-b border-border bg-muted/60 px-4 py-2 text-xs font-medium text-foreground">
            <span>{bannerMessage}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setBannerMessage(null)}
              className="size-6 text-muted-foreground hover:text-foreground"
              aria-label={t('feed.dismissMessageAria')}
            >
              <X className="size-3.5" />
            </Button>
          </div>
        )}

        {/* Main Viewport */}
        {isRadarRoute ? (
          <main
            className={cn(
              'flex min-h-0 flex-1 flex-col',
              isDesktopSplitViewport && 'xl:overflow-hidden',
            )}
          >
            {children}
          </main>
        ) : (
          <main className="w-full flex-1">
            <div
              className={cn(
                'mx-auto w-full px-4 py-6 sm:px-6',
                isDetailRoute || isModelsRoute ? 'max-w-6xl' : 'max-w-5xl',
              )}
            >
              {children}
            </div>
          </main>
        )}
      </div>

      {loginModalOpen && (
        <LoginModal
          onClose={closeLoginModal}
          onLogin={login}
          githubOAuthEnabled={githubOAuthEnabled}
          currentUser={user}
        />
      )}
      {ingestOpen && (
        <Suspense fallback={null}>
          <QuickIngestModal onClose={() => setIngestOpen(false)} />
        </Suspense>
      )}
      {shortcutsOpen && (
        <Suspense fallback={null}>
          <ShortcutsModal onClose={() => setShortcutsOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}

function RailNavItem({
  icon,
  label,
  badge,
  badgeTone = 'neutral',
  active,
  collapsed,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  badge?: number | string;
  badgeTone?: 'neutral' | 'green';
  active: boolean;
  collapsed: boolean;
  onClick: () => void;
}) {
  const showBadge = typeof badge === 'number' ? badge > 0 : Boolean(badge);
  const isStringBadge = typeof badge === 'string';

  return (
    <button
      type="button"
      onClick={onClick}
      title={collapsed ? `${label}${showBadge ? ` (${badge})` : ''}` : undefined}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group relative flex min-h-[36px] w-full items-center rounded-md border text-[13px] transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-sidebar-ring/50 md:min-h-0',
        collapsed ? 'justify-center p-2' : 'justify-between gap-2 px-2.5 py-1.5',
        active
          ? 'border-border/60 bg-background font-medium text-foreground shadow-xs dark:border-zinc-700/60 dark:bg-zinc-800/75'
          : 'border-transparent font-medium text-muted-foreground hover:bg-background/60 hover:text-foreground dark:hover:bg-sidebar-accent',
      )}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <span
          className={cn(
            'inline-flex shrink-0 items-center justify-center',
            active
              ? 'text-foreground'
              : 'text-muted-foreground group-hover:text-foreground',
          )}
        >
          {icon}
        </span>
        {!collapsed && <span className="truncate">{label}</span>}
      </span>

      {!collapsed && showBadge && (
        <Badge
          variant={badgeTone === 'green' ? 'success' : 'secondary'}
          className={cn(
            isStringBadge
              ? 'h-[18px] rounded-full px-1.5 py-0 text-[10px] font-semibold leading-none tracking-wide'
              : 'h-5 px-1.5 py-0 font-mono text-[11px] leading-none tabular-nums',
            badgeTone !== 'green' &&
              (active
                ? 'border-border/60 bg-muted text-foreground'
                : 'border-transparent bg-background/70 text-muted-foreground'),
          )}
        >
          {badge}
        </Badge>
      )}

      {collapsed && showBadge && (
        <span
          className={cn(
            'absolute right-1.5 top-1.5 size-1.5 rounded-full',
            badgeTone === 'green'
              ? 'bg-emerald-600 dark:bg-emerald-400'
              : active
                ? 'bg-sidebar-primary'
                : 'bg-sidebar-foreground/50',
          )}
        />
      )}
    </button>
  );
}

function ViewModeSegmented({
  value,
  onChange,
}: {
  value: ViewMode;
  onChange: (next: ViewMode) => void;
}) {
  const { t } = useI18n();
  const options: { mode: ViewMode; icon: React.ReactNode; label: string; title: string }[] = [
    {
      mode: 'split',
      icon: <Columns2 className="size-3.5" />,
      label: t('feed.splitViewShort'),
      title: t('feed.splitView'),
    },
    {
      mode: 'cards',
      icon: <LayoutGrid className="size-3.5" />,
      label: t('feed.cardViewShort'),
      title: t('feed.cardView'),
    },
    {
      mode: 'compact',
      icon: <List className="size-3.5" />,
      label: t('feed.compactViewShort'),
      title: t('feed.compactView'),
    },
  ];

  return (
    <div
      className="inline-flex h-9 items-center rounded-md border border-border bg-muted p-0.5 md:h-8"
      role="group"
      aria-label={t('feed.viewModeAria')}
    >
      {options.map((opt) => {
        const active = value === opt.mode;
        return (
          <button
            key={opt.mode}
            type="button"
            onClick={() => onChange(opt.mode)}
            title={opt.title}
            aria-label={opt.title}
            aria-pressed={active}
            className={cn(
              'inline-flex h-full items-center gap-1 rounded-[5px] border border-transparent px-1.5 text-xs font-medium transition-[color,box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-ring/50 sm:px-2',
              active
                ? 'bg-background text-foreground shadow-xs dark:border-input dark:bg-input/30'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {opt.icon}
            <span className="hidden xl:inline">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function formatOAuthError(
  reason: string,
  t: ReturnType<typeof useI18n>['t'],
): string {
  if (reason === 'access_denied') return t('auth.oauthError.access_denied');
  if (reason === 'invalid_state') return t('auth.oauthError.invalid_state');
  if (reason === 'oauth_not_configured') return t('auth.oauthError.oauth_not_configured');
  return t('auth.oauthError.default', { reason });
}

function UserAvatar({
  user,
  size = 'sm',
}: {
  user: UserProfile;
  size?: 'sm' | 'md';
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const label = (user.displayName || user.username || '?').trim();
  const initial = label.charAt(0).toUpperCase() || '?';
  const dim = size === 'md' ? 'size-7 text-xs' : 'size-5 text-[10px]';

  if (user.avatarUrl && !imgFailed) {
    return (
      <img
        src={user.avatarUrl}
        alt={label}
        onError={() => setImgFailed(true)}
        className={cn(dim, 'shrink-0 rounded-full border border-border object-cover')}
      />
    );
  }

  return (
    <span
      className={cn(
        dim,
        'inline-flex shrink-0 items-center justify-center rounded-full bg-primary font-semibold text-primary-foreground',
      )}
      aria-hidden="true"
    >
      {initial}
    </span>
  );
}

function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 0.297C5.37 0.297 0 5.67 0 12.297c0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

function LoginModal({
  onClose,
  onLogin,
  githubOAuthEnabled,
  currentUser,
}: {
  onClose: () => void;
  onLogin: (password: string) => Promise<void>;
  githubOAuthEnabled: boolean;
  currentUser: UserProfile | null;
}) {
  const { t } = useI18n();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await onLogin(password);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('auth.authFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-sm gap-4" closeLabel={t('common.close')}>
        <DialogHeader className="items-center pt-1 text-center sm:text-center">
          <FathomMascot variant="radar" size="sm" />
          <DialogTitle className="mt-1.5 text-base font-semibold tracking-tight">
            {t('auth.modalTitle')}
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            {t('auth.modalSubtitle')}
          </DialogDescription>
        </DialogHeader>

        {currentUser && currentUser.role !== 'ADMIN' && (
          <div className="rounded-md border border-border bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            {t('auth.signedInUserUpgradeNote', { username: currentUser.username })}
          </div>
        )}

        {/* Primary Action: GitHub OAuth */}
        <div>
          {githubOAuthEnabled ? (
            <a
              href={api.githubLoginUrl()}
              className={cn(buttonVariants({ variant: 'default', size: 'default' }), 'w-full text-xs')}
            >
              <GitHubIcon className="size-4" />
              <span>{t('auth.continueWithGithub')}</span>
            </a>
          ) : (
            <div className="space-y-2">
              <Button type="button" variant="secondary" disabled className="w-full text-xs">
                <GitHubIcon className="size-4" />
                <span>{t('auth.continueWithGithub')}</span>
              </Button>
              <p className="text-center text-[11px] leading-relaxed text-muted-foreground">
                {t('auth.githubDisabledNote')}
              </p>
            </div>
          )}
        </div>

        {/* Divider */}
        <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
          <Separator className="flex-1" />
          <span className="shrink-0">{t('common.or')}</span>
          <Separator className="flex-1" />
        </div>

        {/* Secondary Action: Admin Password Login */}
        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="space-y-1.5">
            <label
              className="block text-xs font-semibold leading-none text-foreground"
              htmlFor="admin-password"
            >
              {t('auth.adminSectionTitle')}
            </label>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {t('auth.modalDescBefore')}
              <code className="rounded-sm border border-border bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
                FATHOM_ADMIN_PASSWORD
              </code>
              {t('auth.modalDescAfter')}
            </p>
            <Input
              id="admin-password"
              type="password"
              required
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (error) setError(null);
              }}
              placeholder={t('auth.passwordPlaceholder')}
              aria-invalid={Boolean(error)}
              className="mt-1"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <DialogFooter className="pt-1">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="secondary" size="sm" disabled={submitting}>
              {submitting ? t('auth.verifying') : t('auth.signInAsAdmin')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
