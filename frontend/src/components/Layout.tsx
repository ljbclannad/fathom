import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Bookmark,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Columns2,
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
  Search,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { copyTextToClipboard } from '../lib/clipboard';
import { useI18n } from '../lib/i18n';
import { getPackLabel, STARTER_PACKS } from '../lib/packs';
import { useTheme } from '../lib/theme';
import { useWorkbench, type ViewMode } from '../lib/workbench';
import type { SourceStat, UserProfile } from '../types';
import { FathomMark } from './FathomMark';
import { FathomMascot } from './FathomMascot';
import { QuickIngestModal } from './QuickIngestModal';
import { ShortcutsModal } from './ShortcutsModal';

const EXPANDED_PACKS_KEY = 'fathom_expanded_packs';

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
  return { ai_agent: true, ai_engineering: false, oss_design: false };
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

  const handleCopyCuratedRss = async () => {
    const url = api.curatedFeedUrl(activePack);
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

  const { data: stats } = useQuery({
    queryKey: ['stats'],
    queryFn: api.getStatsSummary,
    staleTime: 15_000,
    retry: 1,
  });

  const { data: sources = [] } = useQuery({
    queryKey: ['sources', 'all'],
    queryFn: () => api.listSources('all'),
    staleTime: 60_000,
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
    if (isLibraryRoute)
      return { title: t('nav.library'), unread: isAuthenticated ? (stats?.bookmarkedItems ?? null) : null };
    if (isSourcesRoute) return { title: t('nav.sources'), unread: sources.length || null };
    if (isDetailRoute) return { title: t('nav.readerScopeTitle'), unread: null };

    if (activeSourceId !== null) {
      const foundStat = stats?.bySource?.find((s) => s.sourceId === activeSourceId);
      const foundSrc = sources.find((s) => s.id === activeSourceId);
      return {
        title:
          foundStat?.sourceName ||
          foundSrc?.name ||
          t('feed.fallbackSourceName', { id: activeSourceId }),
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
    <div className="flex h-full flex-col bg-rail text-ink">
      {/* Rail Brand Header */}
      <div
        className={`flex h-[52px] shrink-0 items-center border-b border-line ${
          collapsed ? 'justify-center px-2' : 'justify-between px-3.5'
        }`}
      >
        <Link
          to="/"
          className="flex min-w-0 items-center gap-2.5"
          title="Fathom"
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-selected text-selected-ink">
            <FathomMark className="h-[18px] w-[18px]" />
          </span>
          {!collapsed && (
            <span className="truncate text-[15px] font-bold tracking-tight text-ink">Fathom</span>
          )}
        </Link>

        {isMobile ? (
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(false)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-line bg-surface text-muted hover:bg-elevated hover:text-ink"
            aria-label={t('nav.closeSidebarAria')}
          >
            <X className="h-4 w-4" />
          </button>
        ) : !collapsed ? (
          <button
            type="button"
            onClick={toggleSidebar}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-elevated hover:text-ink"
            title={t('nav.collapseRailTitle')}
            aria-label={t('nav.collapseRailTitle')}
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      {/* Expand Toggle when collapsed on desktop */}
      {collapsed && !isMobile && (
        <div className="flex justify-center border-b border-line py-2">
          <button
            type="button"
            onClick={toggleSidebar}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-elevated hover:text-ink"
            title={t('nav.expandRailTitle')}
            aria-label={t('nav.expandRailTitle')}
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Primary Navigation */}
      <nav
        className={`shrink-0 space-y-0.5 ${collapsed ? 'px-2 py-2.5' : 'px-2.5 py-3'}`}
        aria-label={t('nav.primaryNavAria')}
      >
        <RailNavItem
          icon={<Inbox className="h-4 w-4 shrink-0" />}
          label={t('nav.radar')}
          badge={isAuthenticated ? stats?.unreadItems : undefined}
          active={isAllSignalsActive}
          collapsed={collapsed}
          onClick={() => navigate('/')}
        />
        <RailNavItem
          icon={<Sparkles className="h-4 w-4 shrink-0" />}
          label={t('nav.mustRead')}
          badge={isAuthenticated ? stats?.mustReadUnread : undefined}
          badgeTone="green"
          active={isMustReadActive}
          collapsed={collapsed}
          onClick={() => navigate('/?verdict=must_read')}
        />
        <RailNavItem
          icon={<Newspaper className="h-4 w-4 shrink-0" />}
          label={t('nav.digest')}
          active={isDigestRoute}
          collapsed={collapsed}
          onClick={() => navigate('/digest')}
        />
        <RailNavItem
          icon={<Bookmark className="h-4 w-4 shrink-0" />}
          label={t('nav.library')}
          badge={isAuthenticated ? stats?.bookmarkedItems : undefined}
          active={isLibraryRoute}
          collapsed={collapsed}
          onClick={() => navigate('/library')}
        />
        <RailNavItem
          icon={<Rss className="h-4 w-4 shrink-0" />}
          label={t('nav.sources')}
          badge={totalSourceCount > 0 ? totalSourceCount : undefined}
          active={isSourcesRoute}
          collapsed={collapsed}
          onClick={() => navigate('/sources')}
        />
      </nav>

      {/* Collapsible Starter Pack Feed Tree */}
      {!collapsed ? (
        <div className="fathom-scroll min-h-0 flex-1 overflow-y-auto border-t border-line px-2.5 py-3">
          <div className="mb-1.5 flex items-center justify-between px-2">
            <span className="text-[11px] font-medium text-muted">{t('nav.feedsTreeTitle')}</span>
            {totalSourceCount > 0 && (
              <span className="font-mono text-[11px] tabular-nums text-muted">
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

              return (
                <div key={pack.code}>
                  <div
                    className={`group flex items-center gap-1 rounded-md px-1.5 py-1.5 text-[13px] transition-colors ${
                      isPackActive
                        ? 'bg-selected text-selected-ink'
                        : 'text-ink hover:bg-elevated'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        togglePackFolder(pack.code);
                      }}
                      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors ${
                        isPackActive
                          ? 'text-selected-ink/80 hover:text-selected-ink'
                          : 'text-muted hover:text-ink'
                      }`}
                      aria-label={
                        isExpanded ? t('nav.collapsePackAria') : t('nav.expandPackAria')
                      }
                      aria-expanded={isExpanded}
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => navigate(`/?pack=${encodeURIComponent(pack.code)}`)}
                      className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Folder
                          className={`h-3.5 w-3.5 shrink-0 ${
                            isPackActive ? 'text-selected-ink' : 'text-muted'
                          }`}
                        />
                        <span className="truncate font-medium">
                          {getPackLabel(pack.code, locale)}
                        </span>
                      </span>
                      {isAuthenticated && packUnread > 0 && (
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums ${
                            isPackActive
                              ? 'bg-selected-ink/15 text-selected-ink'
                              : 'text-muted'
                          }`}
                        >
                          {packUnread}
                        </span>
                      )}
                    </button>
                  </div>

                  {isExpanded && (
                    <div className="ml-3.5 mt-0.5 space-y-0.5 border-l border-line pl-2">
                      {packFeeds.length === 0 ? (
                        <div className="px-2 py-1 text-[11px] text-muted">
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
                              className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors ${
                                isFeedActive
                                  ? 'bg-selected font-medium text-selected-ink'
                                  : 'text-muted hover:bg-elevated hover:text-ink'
                              }`}
                            >
                              <span className="truncate">{feed.sourceName}</span>
                              {isAuthenticated && feed.unread > 0 && (
                                <span
                                  className={`shrink-0 font-mono text-[11px] tabular-nums ${
                                    isFeedActive ? 'text-selected-ink/85' : 'text-muted'
                                  }`}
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

      {/* Rail Footer: Compact Primary Actions + Account Status */}
      <div className={`shrink-0 border-t border-line ${collapsed ? 'p-2' : 'p-2.5'}`}>
        {collapsed ? (
          <div className="flex flex-col items-center gap-1.5">
            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => setIngestOpen(true)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-surface text-ink transition-colors hover:bg-elevated"
                  title={t('nav.ingestUrl')}
                  aria-label={t('nav.ingestUrl')}
                >
                  <Plus className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={triggerFetchNow}
                  disabled={isFetchingNow}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-surface text-muted transition-colors hover:bg-elevated hover:text-ink disabled:opacity-50"
                  title={t('nav.fetchNow')}
                  aria-label={t('nav.fetchNow')}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isFetchingNow ? 'animate-spin' : ''}`} />
                </button>
              </>
            )}
            {isAuthenticated && user ? (
              <button
                type="button"
                onClick={logout}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-elevated"
                title={`${user.displayName || user.username} — ${t('nav.signOut')}`}
                aria-label={t('nav.signOut')}
              >
                <UserAvatar user={user} size="sm" />
              </button>
            ) : (
              <button
                type="button"
                onClick={openLoginModal}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-elevated hover:text-ink"
                title={t('nav.signIn')}
                aria-label={t('nav.signIn')}
              >
                <LogIn className="h-4 w-4" />
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {isAdmin && (
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setIngestOpen(true)}
                  className="inline-flex items-center justify-center gap-1 rounded-md border border-line bg-surface px-2 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-elevated"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span className="truncate">{t('nav.ingestUrl')}</span>
                </button>
                <button
                  type="button"
                  onClick={triggerFetchNow}
                  disabled={isFetchingNow}
                  className="inline-flex items-center justify-center gap-1 rounded-md border border-line bg-surface px-2 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-elevated disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${isFetchingNow ? 'animate-spin' : ''}`}
                  />
                  <span className="truncate">
                    {isFetchingNow ? t('nav.fetching') : t('nav.fetchNow')}
                  </span>
                </button>
              </div>
            )}

            {isAuthenticated && user ? (
              <div className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1.5 text-xs">
                <div className="flex min-w-0 items-center gap-2">
                  <UserAvatar user={user} size="sm" />
                  <span className="truncate font-medium text-ink">
                    {user.displayName || user.username}
                  </span>
                  {isAdmin && (
                    <span className="shrink-0 rounded border border-line bg-elevated px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted">
                      {t('nav.adminBadge')}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={logout}
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-elevated hover:text-ink"
                  title={t('nav.signOut')}
                  aria-label={t('nav.signOut')}
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={openLoginModal}
                className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-xs text-muted transition-colors hover:bg-elevated hover:text-ink"
                title={t('nav.adminLoginTitle')}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-muted/50" />
                  <span className="truncate">{t('nav.adminStatusOff')}</span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 font-medium text-ink">
                  <LogIn className="h-3 w-3" />
                  <span>{t('nav.signIn')}</span>
                </span>
              </button>
            )}

            {!isMobile ? (
              <div className="flex items-center justify-between gap-2 border-t border-line/70 px-1.5 pt-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <FathomMascot variant="radar" size="sm" className="!h-9 !w-9 !rounded-lg !p-0.5" />
                  <div className="min-w-0">
                    <div className="truncate text-[11px] font-semibold tracking-tight text-ink">
                      Fathom
                    </div>
                    <div className="truncate text-[10px] text-muted">{t('nav.tagline')}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyCuratedRss()}
                  className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors ${
                    rssCopied
                      ? 'border-sem-green/30 bg-sem-green/[0.08] text-sem-green'
                      : 'border-line bg-surface text-muted hover:bg-elevated hover:text-ink'
                  }`}
                  title={rssCopied ? t('rss.curatedCopied') : t('rss.curatedTitle')}
                  aria-label={t('rss.curatedTitle')}
                >
                  {rssCopied ? <Check className="h-3.5 w-3.5" /> : <Rss className="h-3.5 w-3.5" />}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleCopyCuratedRss()}
                className={`flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                  rssCopied
                    ? 'border-sem-green/30 bg-sem-green/[0.08] text-sem-green'
                    : 'border-line bg-surface text-muted hover:bg-elevated hover:text-ink'
                }`}
                title={t('rss.curatedTitle')}
              >
                {rssCopied ? <Check className="h-3.5 w-3.5" /> : <Rss className="h-3.5 w-3.5" />}
                <span>{rssCopied ? t('rss.curatedCopied') : t('rss.curatedBtn')}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-canvas text-ink">
      {/* Desktop Persistent Collapsible Left RSS Rail */}
      <aside
        className={`sticky top-0 hidden h-screen shrink-0 border-r border-line transition-[width] duration-200 lg:block ${
          sidebarCollapsed ? 'w-[60px]' : 'w-[252px]'
        }`}
      >
        {renderRailContent(sidebarCollapsed, false)}
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/45 backdrop-blur-[1px]"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <aside className="relative z-10 h-full w-[272px] max-w-[85vw] border-r border-line bg-rail">
            {renderRailContent(false, true)}
          </aside>
        </div>
      )}

      {/* Right Workspace Column: Sticky Command Top Bar + Main Content */}
      <div
        className={`flex min-w-0 flex-1 flex-col ${
          isDesktopSplitViewport ? 'xl:h-screen xl:overflow-hidden' : ''
        }`}
      >
        {/* Sticky Frosted Command Top Bar (52px) */}
        <header className="sticky top-0 z-30 flex h-[52px] shrink-0 items-center justify-between gap-1.5 border-b border-line bg-canvas/85 px-2.5 backdrop-blur-md sm:gap-3 sm:px-4">
          {/* Left: Mobile Drawer Toggle + Scope Title + Unread Badge + Unread/All Segmented Toggle */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-line bg-surface text-muted hover:bg-elevated hover:text-ink md:h-8 md:w-8 lg:hidden"
              aria-label={t('nav.openSidebarAria')}
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="flex min-w-0 items-center gap-2">
              <h1 className="truncate text-sm font-semibold tracking-tight text-ink sm:text-[15px]">
                {activeScope.title}
              </h1>
              {typeof activeScope.unread === 'number' && activeScope.unread > 0 && (
                <span className="shrink-0 rounded-full border border-line bg-elevated px-2 py-0.5 font-mono text-[11px] font-medium leading-none tabular-nums text-ink">
                  {activeScope.unread}
                </span>
              )}
            </div>

            {isRadarRoute && isAuthenticated && (
              <div
                className="ml-1 hidden items-center rounded-full border border-line bg-rail p-0.5 sm:inline-flex"
                role="group"
                aria-label={t('feed.readFilterAria')}
              >
                <button
                  type="button"
                  onClick={() => setUnreadOnly(true)}
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors ${
                    unreadOnly
                      ? 'bg-selected text-selected-ink'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  {t('feed.unreadOnly')}
                </button>
                <button
                  type="button"
                  onClick={() => setUnreadOnly(false)}
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors ${
                    !unreadOnly
                      ? 'bg-selected text-selected-ink'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  {t('feed.all')}
                </button>
              </div>
            )}
          </div>

          {/* Center: Instant Search Input with inline '/' shortcut keycap (on Radar) */}
          {isRadarRoute && (
            <div className="relative hidden max-w-md flex-1 md:block">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted" />
              <input
                ref={searchInputRef}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('feed.searchPlaceholder')}
                className="h-8 w-full rounded-md border border-line bg-rail pl-8 pr-8 text-xs text-ink outline-none transition-colors placeholder:text-muted focus:border-ink focus:bg-canvas"
              />
              {search ? (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-1.5 rounded p-0.5 text-muted hover:text-ink"
                  aria-label={t('common.clear')}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : (
                <kbd className="pointer-events-none absolute right-2 top-1.5 rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] leading-none text-muted">
                  /
                </kbd>
              )}
            </div>
          )}

          {/* Right: View Mode Switcher, Mark Read, 中/EN, Theme, ?, Admin */}
          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            {isRadarRoute && (
              <>
                <ViewModeSegmented value={viewMode} onChange={setViewMode} />

                {isAuthenticated && (
                  <button
                    type="button"
                    onClick={() =>
                      requireAuth(() =>
                        triggerMarkScopeRead({
                          packCode:
                            activeSourceId === null && activePack !== 'all' ? activePack : null,
                          sourceId: activeSourceId,
                        })
                      )
                    }
                    disabled={isMarkingRead}
                    className="inline-flex h-9 min-w-[36px] items-center justify-center gap-1.5 rounded-md border border-line bg-surface px-2 text-xs font-medium text-ink transition-colors hover:bg-elevated disabled:opacity-50 md:h-8 md:min-w-0 md:px-2.5"
                    title={t('feed.markReadScopeTitle', { action: markAllLabel })}
                  >
                    <CheckCheck className="h-3.5 w-3.5 text-muted" />
                    <span className="hidden 2xl:inline">
                      {isMarkingRead ? t('feed.markingRead') : markAllLabel}
                    </span>
                  </button>
                )}
              </>
            )}

            {/* 中 / EN */}
            <button
              type="button"
              onClick={toggleLocale}
              className="inline-flex h-9 items-center gap-0.5 rounded-md border border-line bg-surface px-2 text-xs font-medium text-muted transition-colors hover:bg-elevated hover:text-ink md:h-8"
              title={t('lang.switchTitle')}
              aria-label={t('lang.switchAria')}
            >
              <span className={locale === 'zh-CN' ? 'font-semibold text-ink' : 'text-muted'}>
                中
              </span>
              <span className="text-line">/</span>
              <span
                className={`font-mono text-[11px] ${
                  locale === 'en' ? 'font-semibold text-ink' : 'text-muted'
                }`}
              >
                EN
              </span>
            </button>

            {/* Light / Dark Theme */}
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-line bg-surface text-muted transition-colors hover:bg-elevated hover:text-ink md:h-8 md:w-8"
              title={theme === 'dark' ? t('theme.switchToLight') : t('theme.switchToDark')}
              aria-label={t('theme.toggleAria')}
            >
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>

            {/* Keyboard Shortcuts (?) */}
            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              className="hidden h-8 w-8 items-center justify-center rounded-md border border-line bg-surface font-mono text-xs font-medium text-muted transition-colors hover:bg-elevated hover:text-ink sm:inline-flex"
              title={t('nav.shortcutsTitle')}
              aria-label={t('nav.shortcutsAria')}
            >
              ?
            </button>

            {/* Account Display / Sign In Button */}
            {isAuthenticated && user ? (
              <div className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line bg-surface pl-1.5 pr-1 text-xs md:h-8">
                <UserAvatar user={user} size="sm" />
                <span className="hidden max-w-[110px] truncate font-medium text-ink sm:inline">
                  {user.displayName || user.username}
                </span>
                {isAdmin && (
                  <span className="hidden rounded bg-elevated px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted md:inline">
                    {t('nav.adminBadge')}
                  </span>
                )}
                <button
                  type="button"
                  onClick={logout}
                  className="inline-flex h-7 w-7 items-center justify-center rounded text-muted transition-colors hover:bg-elevated hover:text-ink md:h-6 md:w-6"
                  title={t('nav.signOut')}
                  aria-label={t('nav.signOut')}
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={openLoginModal}
                className="inline-flex h-9 min-w-[36px] items-center justify-center gap-1.5 rounded-md bg-selected px-2.5 text-xs font-medium text-selected-ink transition-opacity hover:opacity-90 md:h-8 md:min-w-0"
                title={t('nav.adminLoginTitle')}
              >
                <LogIn className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t('nav.signIn')}</span>
              </button>
            )}
          </div>
        </header>

        {/* OAuth Callback Error Banner */}
        {authError && (
          <div className="flex items-center justify-between gap-3 border-b border-sem-red/30 bg-sem-red/[0.06] px-4 py-2 text-xs font-medium text-sem-red">
            <span>{formatOAuthError(authError, t)}</span>
            <button
              type="button"
              onClick={clearAuthError}
              className="rounded p-0.5 text-sem-red/80 hover:bg-sem-red/10 hover:text-sem-red"
              aria-label={t('feed.dismissMessageAria')}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Global Action Feedback Banner (from Fetch / Mark Read) */}
        {bannerMessage && (
          <div className="flex items-center justify-between gap-3 border-b border-line bg-elevated px-4 py-2 text-xs font-medium text-ink">
            <span>{bannerMessage}</span>
            <button
              type="button"
              onClick={() => setBannerMessage(null)}
              className="rounded p-0.5 text-muted hover:bg-surface hover:text-ink"
              aria-label={t('feed.dismissMessageAria')}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Main Viewport */}
        {isDesktopSplitViewport ? (
          <main className="flex min-h-0 flex-1 flex-col xl:overflow-hidden">
            {children}
          </main>
        ) : (
          <main className="w-full flex-1">
            <div
              className={`mx-auto w-full px-4 py-6 sm:px-6 ${
                isDetailRoute
                  ? 'max-w-6xl'
                  : isRadarRoute
                    ? 'max-w-5xl'
                    : 'max-w-5xl'
              }`}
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
      {ingestOpen && <QuickIngestModal onClose={() => setIngestOpen(false)} />}
      {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}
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
  badge?: number;
  badgeTone?: 'neutral' | 'green';
  active: boolean;
  collapsed: boolean;
  onClick: () => void;
}) {
  const showBadge = typeof badge === 'number' && badge > 0;

  return (
    <button
      type="button"
      onClick={onClick}
      title={collapsed ? `${label}${showBadge ? ` (${badge})` : ''}` : undefined}
      className={`relative flex min-h-[36px] w-full items-center rounded-md text-[13px] transition-colors md:min-h-0 ${
        collapsed ? 'justify-center p-2' : 'justify-between gap-2 px-2.5 py-1.5'
      } ${
        active
          ? 'bg-selected font-medium text-selected-ink'
          : 'font-medium text-muted hover:bg-elevated hover:text-ink'
      }`}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        {icon}
        {!collapsed && <span className="truncate">{label}</span>}
      </span>

      {!collapsed && showBadge && (
        <span
          className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums ${
            active
              ? 'bg-selected-ink/15 text-selected-ink'
              : badgeTone === 'green'
                ? 'bg-sem-green/[0.10] text-sem-green'
                : 'bg-elevated text-muted'
          }`}
        >
          {badge}
        </span>
      )}

      {collapsed && showBadge && (
        <span
          className={`absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full ${
            active
              ? 'bg-selected-ink'
              : badgeTone === 'green'
                ? 'bg-sem-green'
                : 'bg-ink/60'
          }`}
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
      icon: <Columns2 className="h-3.5 w-3.5" />,
      label: t('feed.splitViewShort'),
      title: t('feed.splitView'),
    },
    {
      mode: 'cards',
      icon: <LayoutGrid className="h-3.5 w-3.5" />,
      label: t('feed.cardViewShort'),
      title: t('feed.cardView'),
    },
    {
      mode: 'compact',
      icon: <List className="h-3.5 w-3.5" />,
      label: t('feed.compactViewShort'),
      title: t('feed.compactView'),
    },
  ];

  return (
    <div
      className="inline-flex h-9 items-center rounded-md border border-line bg-rail p-0.5 md:h-8"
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
            className={`inline-flex h-full items-center gap-1 rounded px-1.5 text-xs font-medium transition-colors sm:px-2 ${
              active
                ? 'bg-selected text-selected-ink'
                : 'text-muted hover:text-ink'
            }`}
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
  t: ReturnType<typeof useI18n>['t']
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
  const dim = size === 'md' ? 'h-7 w-7 text-xs' : 'h-5 w-5 text-[10px]';

  if (user.avatarUrl && !imgFailed) {
    return (
      <img
        src={user.avatarUrl}
        alt={label}
        onError={() => setImgFailed(true)}
        className={`${dim} shrink-0 rounded-full border border-line object-cover`}
      />
    );
  }

  return (
    <span
      className={`${dim} inline-flex shrink-0 items-center justify-center rounded-full bg-selected font-semibold text-selected-ink`}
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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-card border border-line bg-surface p-5"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t('auth.modalTitle')}
      >
        <div className="relative flex flex-col items-center pt-1 text-center">
          <button
            type="button"
            onClick={onClose}
            className="absolute right-0 top-0 inline-flex h-7 w-7 items-center justify-center rounded-full border border-line text-muted hover:bg-elevated hover:text-ink"
            aria-label={t('common.close')}
          >
            <X className="h-3.5 w-3.5" />
          </button>
          <FathomMascot variant="radar" size="sm" />
          <h2 className="mt-2.5 text-base font-bold tracking-tight text-ink">
            {t('auth.modalTitle')}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">{t('auth.modalSubtitle')}</p>
        </div>

        {currentUser && currentUser.role !== 'ADMIN' && (
          <div className="mt-3 rounded-lg border border-line bg-elevated px-3 py-2 text-xs leading-relaxed text-muted">
            {t('auth.signedInUserUpgradeNote', { username: currentUser.username })}
          </div>
        )}

        {/* Primary Action: GitHub OAuth */}
        <div className="mt-4">
          {githubOAuthEnabled ? (
            <a
              href={api.githubLoginUrl()}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-selected px-4 py-2.5 text-xs font-medium text-selected-ink transition-opacity hover:opacity-90"
            >
              <GitHubIcon className="h-4 w-4" />
              <span>{t('auth.continueWithGithub')}</span>
            </a>
          ) : (
            <div className="space-y-2">
              <button
                type="button"
                disabled
                className="flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-lg border border-line bg-elevated px-4 py-2.5 text-xs font-medium text-muted opacity-70"
              >
                <GitHubIcon className="h-4 w-4" />
                <span>{t('auth.continueWithGithub')}</span>
              </button>
              <p className="text-center text-[11px] leading-relaxed text-muted">
                {t('auth.githubDisabledNote')}
              </p>
            </div>
          )}
        </div>

        {/* Divider */}
        <div className="my-4 flex items-center gap-3 text-[11px] text-muted">
          <span className="h-px flex-1 bg-line" />
          <span>{t('common.or')}</span>
          <span className="h-px flex-1 bg-line" />
        </div>

        {/* Secondary Action: Admin Password Login */}
        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <div className="flex items-center justify-between">
              <label className="block text-xs font-semibold text-ink" htmlFor="admin-password">
                {t('auth.adminSectionTitle')}
              </label>
            </div>
            <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
              {t('auth.modalDescBefore')}
              <code className="rounded bg-elevated px-1 py-0.5 font-mono text-ink">
                FATHOM_ADMIN_PASSWORD
              </code>
              {t('auth.modalDescAfter')}
            </p>
            <input
              id="admin-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t('auth.passwordPlaceholder')}
              className="mt-2 w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none focus:border-ink"
            />
          </div>
          {error && <p className="text-xs text-sem-red">{error}</p>}
          <div className="flex justify-end gap-2 pt-0.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-line bg-surface px-3.5 py-1.5 text-xs font-medium text-muted hover:bg-elevated hover:text-ink"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg border border-line bg-elevated px-4 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-selected hover:text-selected-ink disabled:opacity-50"
            >
              {submitting ? t('auth.verifying') : t('auth.signInAsAdmin')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
