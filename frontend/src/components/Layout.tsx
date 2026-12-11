import React, { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bookmark,
  ChevronDown,
  ChevronRight,
  Compass,
  FolderKanban,
  Lock,
  LogOut,
  Menu,
  Moon,
  Newspaper,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Radio,
  Rss,
  Search,
  Sparkles,
  Sun,
  Unlock,
  X,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { useTheme } from '../lib/theme';
import { api, ApiError } from '../lib/api';
import { getPackShortLabel, STARTER_PACKS } from '../lib/packs';
import type { SourceStat } from '../types';

const SIDEBAR_STORAGE_KEY = 'fathom_sidebar_collapsed';

export function Layout({ children }: { children: React.ReactNode }) {
  const { isAdmin, openLoginModal, logout, loginModalOpen, closeLoginModal, login, requireAdmin } =
    useAuth();
  const { theme, toggleTheme } = useTheme();
  const [ingestOpen, setIngestOpen] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
  });
  const [feedsExpanded, setFeedsExpanded] = useState(true);
  const [feedFilter, setFeedFilter] = useState('');

  const location = useLocation();
  const navigate = useNavigate();

  const searchParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const activePack = searchParams.get('pack') || '';
  const activeSourceIdParam = searchParams.get('sourceId');
  const activeSourceId = activeSourceIdParam ? Number(activeSourceIdParam) : null;
  const isRadarRoute = location.pathname === '/';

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

  useEffect(() => {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, String(sidebarCollapsed));
  }, [sidebarCollapsed]);

  // Close mobile drawer on route or query change
  useEffect(() => {
    setMobileDrawerOpen(false);
  }, [location.pathname, location.search]);

  // Close mobile drawer on Escape
  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileDrawerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileDrawerOpen]);

  // Merge pack stats with known starter packs
  const packList = useMemo(() => {
    const statMap = new Map((stats?.byPack ?? []).map((p) => [p.packCode, p]));
    const codes = new Set<string>(STARTER_PACKS.map((p) => p.code));
    for (const p of stats?.byPack ?? []) {
      codes.add(p.packCode);
    }
    return Array.from(codes).map((code) => ({
      code,
      label: getPackShortLabel(code),
      unread: statMap.get(code)?.unread ?? 0,
      total: statMap.get(code)?.total ?? 0,
    }));
  }, [stats]);

  // Merge source stats with full sources list so every subscribed feed is clickable
  const sidebarSources = useMemo<SourceStat[]>(() => {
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
    const list = Array.from(byId.values());
    list.sort((a, b) => {
      if (b.unread !== a.unread) return b.unread - a.unread;
      return a.sourceName.localeCompare(b.sourceName);
    });
    if (!feedFilter.trim()) return list;
    const needle = feedFilter.trim().toLowerCase();
    return list.filter(
      (s) =>
        s.sourceName.toLowerCase().includes(needle) ||
        s.packCode.toLowerCase().includes(needle)
    );
  }, [stats, sources, feedFilter]);

  const sidebarContent = (
    <div className="flex h-full flex-col bg-surface">
      {/* Sidebar Brand Header */}
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-4">
        <Link to="/" className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-teal-700 text-white dark:bg-teal-500 dark:text-slate-950">
            <Compass className="h-4 w-4" />
          </span>
          <div className="leading-tight">
            <span className="block text-sm font-bold tracking-tight text-ink">Fathom</span>
            <span className="block text-[10px] font-medium text-muted">AI Signal Reader</span>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setMobileDrawerOpen(false)}
          className="rounded p-1 text-muted hover:bg-elevated hover:text-ink lg:hidden"
          aria-label="Close navigation menu"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable Navigation Body */}
      <div className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {/* Primary Views */}
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => navigate('/')}
            className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium transition-colors ${
              isRadarRoute && !activePack && !activeSourceId
                ? 'bg-teal-500/10 text-teal-800 dark:bg-teal-500/15 dark:text-teal-300'
                : 'text-ink hover:bg-elevated/70'
            }`}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Radio className="h-4 w-4 shrink-0" />
              <span className="truncate">All Signals</span>
            </span>
            {typeof stats?.unreadItems === 'number' && (
              <CountBadge count={stats.unreadItems} highlight={stats.unreadItems > 0} />
            )}
          </button>

          <SidebarNavLink
            to="/digest"
            icon={<Newspaper className="h-4 w-4 shrink-0" />}
            label="Daily Digest"
          />

          <SidebarNavLink
            to="/library"
            icon={<Bookmark className="h-4 w-4 shrink-0" />}
            label="Library"
            badge={
              typeof stats?.bookmarkedItems === 'number' && stats.bookmarkedItems > 0 ? (
                <CountBadge count={stats.bookmarkedItems} />
              ) : null
            }
          />

          <SidebarNavLink
            to="/sources"
            icon={<Rss className="h-4 w-4 shrink-0" />}
            label="Sources & OPML"
          />
        </div>

        {/* Starter Packs */}
        <div>
          <div className="flex items-center justify-between px-2.5 pb-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Starter Packs
            </span>
          </div>
          <div className="space-y-0.5">
            {packList.map((pack) => {
              const active = isRadarRoute && activePack === pack.code && !activeSourceId;
              return (
                <button
                  key={pack.code}
                  type="button"
                  onClick={() => navigate(`/?pack=${encodeURIComponent(pack.code)}`)}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                    active
                      ? 'bg-elevated text-ink'
                      : 'text-muted hover:bg-elevated/60 hover:text-ink'
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    <FolderKanban className="h-3.5 w-3.5 shrink-0 opacity-75" />
                    <span className="truncate">{pack.label}</span>
                  </span>
                  {stats && (
                    <CountBadge count={pack.unread} highlight={pack.unread > 0 && active} />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Feeds / Sources Quick Filter */}
        <div>
          <button
            type="button"
            onClick={() => setFeedsExpanded((v) => !v)}
            className="flex w-full items-center justify-between px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted hover:text-ink"
          >
            <span className="flex items-center gap-1">
              {feedsExpanded ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
              Feeds
            </span>
            <span className="font-mono text-[10px] font-normal opacity-80">
              {sidebarSources.length}
            </span>
          </button>

          {feedsExpanded && (
            <div className="space-y-1">
              {(stats?.bySource?.length ?? 0) + sources.length > 6 && (
                <div className="relative px-1 pb-1">
                  <Search className="pointer-events-none absolute left-3 top-2 h-3 w-3 text-muted" />
                  <input
                    type="search"
                    value={feedFilter}
                    onChange={(e) => setFeedFilter(e.target.value)}
                    placeholder="Filter feeds…"
                    className="w-full rounded-md border border-line bg-canvas py-1 pl-7 pr-2 text-xs text-ink outline-none focus:border-teal-600"
                  />
                </div>
              )}

              {sidebarSources.length === 0 ? (
                <p className="px-2.5 py-2 text-xs text-muted">
                  {feedFilter ? 'No matching feeds.' : 'No active feeds yet.'}
                </p>
              ) : (
                <div className="space-y-0.5">
                  {sidebarSources.map((src) => {
                    const active = isRadarRoute && activeSourceId === src.sourceId;
                    return (
                      <button
                        key={src.sourceId}
                        type="button"
                        onClick={() => navigate(`/?sourceId=${src.sourceId}`)}
                        title={`${src.sourceName} (${src.unread} unread / ${src.total} total)`}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                          active
                            ? 'bg-elevated font-medium text-ink'
                            : 'text-muted hover:bg-elevated/60 hover:text-ink'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                              src.unread > 0
                                ? 'bg-teal-600 dark:bg-teal-400'
                                : 'bg-line'
                            }`}
                          />
                          <span className="truncate">{src.sourceName}</span>
                        </span>
                        {src.unread > 0 && (
                          <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted">
                            {src.unread}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Sidebar Footer Metrics */}
      {stats && (
        <div className="shrink-0 border-t border-line bg-elevated/40 px-4 py-2.5">
          <div className="flex items-center justify-between font-mono text-[11px] text-muted">
            <span>Today: {stats.todayItems}</span>
            <span className="inline-flex items-center gap-1 text-teal-800 dark:text-teal-300">
              <Sparkles className="h-3 w-3" />
              {stats.mustReadUnread} must-read
            </span>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex min-h-screen bg-canvas text-ink">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden shrink-0 border-r border-line transition-[width] duration-200 lg:sticky lg:top-0 lg:block lg:h-screen ${
          sidebarCollapsed ? 'lg:w-0 lg:overflow-hidden lg:border-r-0' : 'lg:w-64'
        }`}
      >
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <aside className="relative z-10 h-full w-72 max-w-[85vw] border-r border-line shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur">
          <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
            <div className="flex items-center gap-2.5">
              {/* Mobile menu button */}
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-surface text-muted hover:text-ink lg:hidden"
                aria-label="Open navigation menu"
              >
                <Menu className="h-4 w-4" />
              </button>

              {/* Desktop sidebar collapse toggle */}
              <button
                type="button"
                onClick={() => setSidebarCollapsed((v) => !v)}
                className="hidden h-8 w-8 items-center justify-center rounded-md border border-line bg-surface text-muted hover:text-ink lg:inline-flex"
                title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              >
                {sidebarCollapsed ? (
                  <PanelLeftOpen className="h-4 w-4" />
                ) : (
                  <PanelLeftClose className="h-4 w-4" />
                )}
              </button>

              {/* Brand mark shown when sidebar is collapsed or on mobile */}
              <Link
                to="/"
                className={`items-center gap-2 ${sidebarCollapsed ? 'flex' : 'flex lg:hidden'}`}
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-md bg-teal-700 text-white dark:bg-teal-500 dark:text-slate-950">
                  <Compass className="h-4 w-4" />
                </span>
                <span className="text-sm font-bold tracking-tight">Fathom</span>
              </Link>

              {/* Live unread summary pill on wide screens */}
              {stats && !sidebarCollapsed && (
                <div className="hidden items-center gap-2 text-xs text-muted xl:flex">
                  <span className="font-mono">{stats.unreadItems} unread</span>
                  <span>·</span>
                  <span className="font-mono">{stats.totalItems} total signals</span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => requireAdmin(() => setIngestOpen(true))}
                className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 dark:bg-teal-500 dark:text-slate-950 dark:hover:bg-teal-400"
              >
                <Plus className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Ingest URL</span>
              </button>

              <button
                type="button"
                onClick={toggleTheme}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-surface text-muted hover:text-ink"
                title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                aria-label="Toggle color theme"
              >
                {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>

              {isAdmin ? (
                <button
                  type="button"
                  onClick={logout}
                  className="inline-flex items-center gap-1.5 rounded-md border border-teal-600/35 bg-teal-500/10 px-2.5 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-500/20 dark:text-teal-300"
                  title="Admin session active — click to lock"
                >
                  <Unlock className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Admin</span>
                  <LogOut className="h-3 w-3 opacity-70" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={openLoginModal}
                  className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-muted hover:text-ink"
                  title="Sign in to unlock write actions"
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Admin login</span>
                </button>
              )}
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">{children}</main>
      </div>

      {loginModalOpen && <AdminLoginModal onClose={closeLoginModal} onLogin={login} />}
      {ingestOpen && <QuickIngestModal onClose={() => setIngestOpen(false)} />}
    </div>
  );
}

function SidebarNavLink({
  to,
  icon,
  label,
  badge,
}: {
  to: string;
  icon: React.ReactNode;
  label: string;
  badge?: React.ReactNode;
}) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        `flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors ${
          isActive
            ? 'bg-teal-500/10 text-teal-800 dark:bg-teal-500/15 dark:text-teal-300'
            : 'text-ink hover:bg-elevated/70'
        }`
      }
    >
      <span className="flex items-center gap-2.5 truncate">
        {icon}
        <span className="truncate">{label}</span>
      </span>
      {badge}
    </NavLink>
  );
}

function CountBadge({ count, highlight }: { count: number; highlight?: boolean }) {
  return (
    <span
      className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] tabular-nums ${
        highlight
          ? 'bg-teal-600/15 font-semibold text-teal-800 dark:bg-teal-400/15 dark:text-teal-300'
          : 'bg-elevated text-muted'
      }`}
    >
      {count}
    </span>
  );
}

function AdminLoginModal({
  onClose,
  onLogin,
}: {
  onClose: () => void;
  onLogin: (password: string) => Promise<void>;
}) {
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
      setError(err instanceof ApiError ? err.message : 'Unable to authenticate.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-xl border border-line bg-surface p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Unlock admin workbench</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-muted hover:bg-elevated hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-muted">
          Browsing is open to everyone. Sign in with your <code className="font-mono">FATHOM_ADMIN_PASSWORD</code> to
          ingest URLs, manage feeds &amp; OPML, ask AI, generate digests, and mark items read.
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-muted" htmlFor="admin-password">
              Admin password
            </label>
            <input
              id="admin-password"
              type="password"
              autoFocus
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="fathom-admin (default in dev)"
              className="mt-1 w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none focus:border-teal-600"
            />
          </div>
          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-line px-3 py-1.5 text-xs font-medium text-muted hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-500 dark:text-slate-950"
            >
              {submitting ? 'Verifying…' : 'Sign in'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function QuickIngestModal({ onClose }: { onClose: () => void }) {
  const [url, setUrl] = useState('');
  const [packCode, setPackCode] = useState('ai_agent');
  const [contentType, setContentType] = useState('');
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const mutation = useMutation({
    mutationFn: () =>
      api.ingestUrl({
        url: url.trim(),
        packCode,
        contentType: contentType || undefined,
      }),
    onSuccess: (detail) => {
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['packs'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
      onClose();
      navigate(`/items/${detail.id}`);
    },
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-xl border border-line bg-surface p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Ingest &amp; verify URL</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-muted hover:bg-elevated hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1.5 text-xs text-muted">
          Paste a GitHub repository, release, or technical article URL. Fathom inspects README,{' '}
          <code className="font-mono">SKILL.md</code>, security patterns, and runs verification.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            mutation.mutate();
          }}
          className="mt-4 space-y-3"
        >
          <div>
            <label className="block text-xs font-medium text-muted" htmlFor="ingest-url">
              URL
            </label>
            <input
              id="ingest-url"
              type="url"
              required
              autoFocus
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://github.com/owner/repo or https://blog.example/post"
              className="mt-1 w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none focus:border-teal-600"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-muted" htmlFor="ingest-pack">
                Starter Pack
              </label>
              <select
                id="ingest-pack"
                value={packCode}
                onChange={(e) => setPackCode(e.target.value)}
                className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-2 text-sm text-ink outline-none focus:border-teal-600"
              >
                <option value="ai_agent">AI Agent / Skill / Harness</option>
                <option value="ai_engineering">AI Engineering</option>
                <option value="oss_design">Show HN &amp; OSS Design</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-muted" htmlFor="ingest-type">
                Content type
              </label>
              <select
                id="ingest-type"
                value={contentType}
                onChange={(e) => setContentType(e.target.value)}
                className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-2 text-sm text-ink outline-none focus:border-teal-600"
              >
                <option value="">Auto-detect</option>
                <option value="skill">Skill</option>
                <option value="harness">Harness</option>
                <option value="agent">Agent</option>
                <option value="repo">OSS Repo</option>
                <option value="article">Article</option>
              </select>
            </div>
          </div>

          {mutation.error && (
            <p className="text-xs text-red-600 dark:text-red-400">
              {mutation.error instanceof Error ? mutation.error.message : 'Ingest failed.'}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-line px-3 py-1.5 text-xs font-medium text-muted hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={mutation.isPending}
              className="rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-500 dark:text-slate-950"
            >
              {mutation.isPending ? 'Inspecting…' : 'Ingest & verify'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
