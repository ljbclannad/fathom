import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bookmark,
  CheckCheck,
  CheckCircle2,
  Circle,
  ExternalLink,
  Flame,
  Keyboard,
  LayoutList,
  List,
  Lock,
  Rss,
  Search,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatRelativeDate, getPackLabel, STARTER_PACKS } from '../lib/packs';
import type { ItemCard } from '../types';
import {
  ContentTypeBadge,
  ProvenanceBadge,
  ScoreDial,
  SecurityBadge,
  VerdictBadge,
} from '../components/Badges';
import { ShortcutsModal } from '../components/ShortcutsModal';

const VIEW_MODE_KEY = 'fathom_feed_view_mode';

type ViewMode = 'card' | 'compact';

const PACK_TABS = [
  { code: 'all', label: 'All signals' },
  ...STARTER_PACKS.map((p) => ({ code: p.code, label: p.label })),
];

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
  const [selectedIndex, setSelectedIndex] = useState<number>(-1);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Map<number, HTMLElement>>(new Map());

  useEffect(() => {
    localStorage.setItem(VIEW_MODE_KEY, viewMode);
  }, [viewMode]);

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
          ? 'All matching signals are already marked read.'
          : `Marked ${res.updatedCount} signal${res.updatedCount === 1 ? '' : 's'} as read.`
      );
    },
  });

  // Auto-dismiss banner
  useEffect(() => {
    if (!bannerMessage) return;
    const timer = window.setTimeout(() => setBannerMessage(null), 4000);
    return () => window.clearTimeout(timer);
  }, [bannerMessage]);

  // Keyboard shortcuts handler
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (loginModalOpen) return;

      // Allow Escape to blur search input
      if (e.key === 'Escape') {
        if (shortcutsOpen) {
          setShortcutsOpen(false);
          return;
        }
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        return;
      }

      if (isTypingTarget(e.target)) return;

      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }

      if (shortcutsOpen) return;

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
  }, [items, selectedIndex, navigate, requireAdmin, toggleNoteMutation, shortcutsOpen, loginModalOpen]);

  const activeSourceInfo = useMemo(() => {
    if (sourceId === null) return null;
    const fromStats = stats?.bySource?.find((s) => s.sourceId === sourceId);
    if (fromStats) return fromStats;
    const fromItems = items.find((i) => i.sourceId === sourceId);
    if (fromItems) {
      return {
        sourceId,
        sourceName: fromItems.sourceName,
        packCode: fromItems.packCode,
        total: items.length,
        unread: items.filter((i) => !i.note.isRead).length,
      };
    }
    return {
      sourceId,
      sourceName: `Feed #${sourceId}`,
      packCode: '',
      total: items.length,
      unread: 0,
    };
  }, [sourceId, stats, items]);

  const selectPack = (code: string) => {
    setSelectedIndex(-1);
    if (code === 'all') {
      setSearchParams({});
    } else {
      setSearchParams({ pack: code });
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
      ? 'Mark feed read'
      : pack !== 'all'
        ? 'Mark pack read'
        : 'Mark all read';

  const headingTitle = activeSourceInfo
    ? activeSourceInfo.sourceName
    : pack !== 'all'
      ? getPackLabel(pack)
      : 'Signal Radar';

  const headingSubtitle = activeSourceInfo
    ? `Filtered to single feed${activeSourceInfo.packCode ? ` · ${getPackLabel(activeSourceInfo.packCode)}` : ''}`
    : 'AI-verified RSS feeds, engineering essays, GitHub releases, and Show HN signals.';

  const registerItemRef = (id: number, el: HTMLElement | null) => {
    if (el) {
      itemRefs.current.set(id, el);
    } else {
      itemRefs.current.delete(id);
    }
  };

  return (
    <div className="space-y-4">
      {/* Page Header & Power-User Controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-2xl font-bold tracking-tight">{headingTitle}</h1>
            {activeSourceInfo && (
              <button
                type="button"
                onClick={() => selectPack('all')}
                className="inline-flex items-center gap-1 rounded-full border border-teal-600/35 bg-teal-500/10 px-2.5 py-0.5 text-xs font-medium text-teal-800 hover:bg-teal-500/20 dark:text-teal-300"
              >
                <Rss className="h-3 w-3" />
                <span>Clear feed filter</span>
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          <p className="mt-0.5 text-sm text-muted">{headingSubtitle}</p>
        </div>

        {/* Right Toolbar: Unread/All, View Mode, Mark All Read, Shortcuts */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Unread Only / All Segmented Toggle */}
          <div
            className="inline-flex rounded-lg border border-line bg-surface p-0.5 text-xs font-medium"
            role="group"
            aria-label="Read status filter"
          >
            <button
              type="button"
              onClick={() => setUnreadOnly(false)}
              className={`rounded-md px-2.5 py-1 transition-colors ${
                !unreadOnly
                  ? 'bg-elevated text-ink shadow-sm'
                  : 'text-muted hover:text-ink'
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setUnreadOnly(true)}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors ${
                unreadOnly
                  ? 'bg-teal-700 text-white dark:bg-teal-500 dark:text-slate-950'
                  : 'text-muted hover:text-ink'
              }`}
            >
              <span>Unread Only</span>
              {typeof stats?.unreadItems === 'number' && sourceId === null && pack === 'all' && (
                <span className="font-mono text-[10px] opacity-85">{stats.unreadItems}</span>
              )}
            </button>
          </div>

          {/* Card / Compact View Mode Toggle */}
          <div
            className="inline-flex rounded-lg border border-line bg-surface p-0.5"
            role="group"
            aria-label="Feed view mode"
          >
            <button
              type="button"
              onClick={() => setViewMode('card')}
              title="Card view"
              aria-label="Card view"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                viewMode === 'card'
                  ? 'bg-elevated text-ink shadow-sm'
                  : 'text-muted hover:text-ink'
              }`}
            >
              <LayoutList className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Cards</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('compact')}
              title="Compact list view"
              aria-label="Compact list view"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                viewMode === 'compact'
                  ? 'bg-elevated text-ink shadow-sm'
                  : 'text-muted hover:text-ink'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Compact</span>
            </button>
          </div>

          {/* Mark All Read */}
          <button
            type="button"
            onClick={() => requireAdmin(() => markAllReadMutation.mutate())}
            disabled={markAllReadMutation.isPending}
            title={
              isAdmin
                ? `${markAllLabel} in current scope`
                : 'Sign in as Admin to mark signals read'
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-elevated disabled:opacity-50"
          >
            {isAdmin ? (
              <CheckCheck className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
            ) : (
              <Lock className="h-3.5 w-3.5 text-muted" />
            )}
            <span>{markAllReadMutation.isPending ? 'Marking…' : markAllLabel}</span>
          </button>

          {/* Keyboard Shortcuts Hint */}
          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            title="Keyboard shortcuts (?)"
            aria-label="Open keyboard shortcuts"
            className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1.5 text-xs font-medium text-muted hover:text-ink"
          >
            <Keyboard className="h-3.5 w-3.5" />
            <kbd className="font-mono text-[11px]">?</kbd>
          </button>
        </div>
      </div>

      {/* Quick Stats Strip (gracefully hidden when stats unavailable) */}
      {stats && sourceId === null && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1 text-muted">
            <span>Unread</span>
            <strong className="font-mono text-ink">{stats.unreadItems}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1 text-muted">
            <span>Today</span>
            <strong className="font-mono text-ink">{stats.todayItems}</strong>
          </span>
          {stats.mustReadUnread > 0 && (
            <button
              type="button"
              onClick={() => {
                setVerdict('must_read');
                setUnreadOnly(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-teal-600/35 bg-teal-500/10 px-2.5 py-1 font-medium text-teal-800 hover:bg-teal-500/20 dark:text-teal-300"
            >
              <Sparkles className="h-3 w-3" />
              <span className="font-mono">{stats.mustReadUnread}</span>
              <span>must-read unread</span>
            </button>
          )}
        </div>
      )}

      {/* Action Confirmation Banner */}
      {bannerMessage && (
        <div className="flex items-center justify-between rounded-lg border border-teal-600/35 bg-teal-500/10 px-3.5 py-2 text-xs text-teal-900 dark:text-teal-200">
          <span>{bannerMessage}</span>
          <button
            type="button"
            onClick={() => setBannerMessage(null)}
            className="rounded p-0.5 text-muted hover:text-ink"
            aria-label="Dismiss message"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Starter Pack Tabs (shown when not locked to a single source) */}
      {sourceId === null && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-line pb-3">
          {PACK_TABS.map((tab) => {
            const active = pack === tab.code;
            const count = packBadgeCount(tab.code);
            return (
              <button
                key={tab.code}
                type="button"
                onClick={() => selectPack(tab.code)}
                className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-teal-700 text-white dark:bg-teal-500 dark:text-slate-950'
                    : 'border border-line bg-surface text-muted hover:text-ink'
                }`}
              >
                <span>{tab.label}</span>
                {count !== null && (
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[11px] tabular-nums ${
                      active ? 'bg-black/15 text-inherit' : 'bg-elevated text-muted'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Filter Bar */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
        <div className="relative sm:col-span-6">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
          <input
            ref={searchInputRef}
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search titles, summaries, tags, or notes…"
            className="w-full rounded-lg border border-line bg-surface py-2 pl-9 pr-9 text-sm text-ink outline-none focus:border-teal-600"
          />
          {!search && (
            <kbd className="pointer-events-none absolute right-2.5 top-2 hidden rounded border border-line bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-muted sm:inline-block">
              /
            </kbd>
          )}
        </div>

        <select
          value={contentType}
          onChange={(e) => setContentType(e.target.value)}
          aria-label="Filter by content type"
          className="rounded-lg border border-line bg-surface px-2.5 py-2 text-sm text-ink outline-none focus:border-teal-600 sm:col-span-2"
        >
          <option value="all">All types</option>
          <option value="skill">Skill</option>
          <option value="harness">Harness</option>
          <option value="agent">Agent</option>
          <option value="repo">OSS Repo</option>
          <option value="article">Article</option>
        </select>

        <select
          value={verdict}
          onChange={(e) => setVerdict(e.target.value)}
          aria-label="Filter by verdict"
          className="rounded-lg border border-line bg-surface px-2.5 py-2 text-sm text-ink outline-none focus:border-teal-600 sm:col-span-2"
        >
          <option value="all">All verdicts</option>
          <option value="must_read">Must read</option>
          <option value="skim">Skim</option>
          <option value="skip">Skip</option>
        </select>

        <select
          value={riskLevel}
          onChange={(e) => setRiskLevel(e.target.value)}
          aria-label="Filter by security risk"
          className="rounded-lg border border-line bg-surface px-2.5 py-2 text-sm text-ink outline-none focus:border-teal-600 sm:col-span-2"
        >
          <option value="all">All risk levels</option>
          <option value="low">Low risk</option>
          <option value="medium">Medium risk</option>
          <option value="high">High risk</option>
        </select>
      </div>

      {/* Signal List */}
      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className={`animate-pulse rounded-xl border border-line bg-surface ${
                viewMode === 'compact' ? 'h-14' : 'h-32'
              }`}
            />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-700 dark:text-red-300">
          Failed to load radar feed. Check that the backend API is running.
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-line bg-surface p-10 text-center">
          <p className="text-sm font-medium">No signals match the active filters.</p>
          <p className="mt-1 text-xs text-muted">
            {unreadOnly
              ? 'You are all caught up here! Switch to All to revisit read signals.'
              : 'Clear a filter, or open Sources & OPML to subscribe and fetch feeds.'}
          </p>
          {unreadOnly && (
            <button
              type="button"
              onClick={() => setUnreadOnly(false)}
              className="mt-3 rounded-md border border-line px-3 py-1.5 text-xs font-medium text-ink hover:bg-elevated"
            >
              Show all signals
            </button>
          )}
        </div>
      ) : (
        <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
          {items.map((item, idx) =>
            viewMode === 'compact' ? (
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
            ) : (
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
            )
          )}
        </div>
      )}

      {/* Subtle Keyboard Navigation Hint Footer */}
      {items.length > 0 && (
        <div className="hidden items-center justify-between text-[11px] text-muted sm:flex">
          <div className="flex items-center gap-3">
            <span>
              <kbd className="rounded border border-line bg-surface px-1 py-0.5 font-mono text-[10px]">
                j
              </kbd>{' '}
              /{' '}
              <kbd className="rounded border border-line bg-surface px-1 py-0.5 font-mono text-[10px]">
                k
              </kbd>{' '}
              navigate
            </span>
            <span>
              <kbd className="rounded border border-line bg-surface px-1 py-0.5 font-mono text-[10px]">
                o
              </kbd>{' '}
              open
            </span>
            <span>
              <kbd className="rounded border border-line bg-surface px-1 py-0.5 font-mono text-[10px]">
                m
              </kbd>{' '}
              read
            </span>
            <span>
              <kbd className="rounded border border-line bg-surface px-1 py-0.5 font-mono text-[10px]">
                b
              </kbd>{' '}
              bookmark
            </span>
          </div>
          <span className="font-mono">{items.length} shown</span>
        </div>
      )}

      {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}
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
  const stars = typeof item.metadata?.stars === 'number' ? item.metadata.stars : null;
  const hnPoints = typeof item.metadata?.hn_points === 'number' ? item.metadata.hn_points : null;
  const security = item.analysis?.securityReport;
  const highlights = item.analysis?.highlights?.slice(0, 2) ?? [];

  return (
    <article
      ref={setRef}
      onClick={onSelect}
      className={`relative flex gap-4 p-4 transition-colors sm:p-5 ${
        item.note.isRead ? 'opacity-75' : ''
      } ${
        selected
          ? 'bg-teal-500/5 ring-2 ring-inset ring-teal-600/70 dark:ring-teal-400/70'
          : 'hover:bg-elevated/30'
      }`}
    >
      {/* Unread indicator bar */}
      {!item.note.isRead && (
        <span
          className="absolute bottom-4 left-0 top-4 w-0.5 rounded-r bg-teal-600 dark:bg-teal-400"
          aria-hidden="true"
        />
      )}

      <ScoreDial score={item.analysis?.score} />

      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <VerdictBadge verdict={item.analysis?.verdict} />
          <ContentTypeBadge type={item.contentType} />
          <ProvenanceBadge provenance={item.provenance} />
          <SecurityBadge riskLevel={security?.risk_level} hasSkillMd={security?.has_skill_md} />
          {stars !== null && stars > 0 && (
            <span className="inline-flex items-center gap-1 font-mono text-xs text-muted">
              <Star className="h-3.5 w-3.5" />
              {stars.toLocaleString()}
            </span>
          )}
          {hnPoints !== null && hnPoints > 0 && (
            <span className="inline-flex items-center gap-1 font-mono text-xs text-muted">
              <Flame className="h-3.5 w-3.5" />
              {hnPoints} pts
            </span>
          )}
        </div>

        <div>
          <Link
            to={`/items/${item.id}`}
            className={`text-base leading-snug hover:text-teal-700 dark:hover:text-teal-300 ${
              item.note.isRead ? 'font-medium text-ink/90' : 'font-semibold text-ink'
            }`}
          >
            {item.title}
          </Link>
          <p className="mt-1 text-sm text-muted">
            {item.analysis?.oneLiner || item.rawSummary}
          </p>
        </div>

        {highlights.length > 0 && (
          <ul className="space-y-1 text-xs text-muted">
            {highlights.map((h, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-teal-600 dark:bg-teal-400" />
                <span>{h}</span>
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <span className="font-medium text-ink/80">{item.sourceName}</span>
            {item.author && item.author !== item.sourceName && (
              <>
                <span>·</span>
                <span>{item.author}</span>
              </>
            )}
            <span>·</span>
            <time dateTime={item.publishedAt} title={new Date(item.publishedAt).toLocaleString()}>
              {formatRelativeDate(item.publishedAt) ||
                new Date(item.publishedAt).toLocaleDateString()}
            </time>
            {item.analysis?.tags?.slice(0, 4).map((tag) => (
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
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium ${
                item.note.isBookmarked
                  ? 'border-teal-600/40 bg-teal-500/10 text-teal-800 dark:text-teal-300'
                  : 'border-line bg-surface text-muted hover:text-ink'
              }`}
              title={item.note.isBookmarked ? 'Remove bookmark (b)' : 'Bookmark to library (b)'}
            >
              <Bookmark className={`h-3.5 w-3.5 ${item.note.isBookmarked ? 'fill-current' : ''}`} />
              <span>{item.note.isBookmarked ? 'Saved' : 'Save'}</span>
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleRead();
              }}
              className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-xs font-medium text-muted hover:text-ink"
              title={item.note.isRead ? 'Mark unread (m)' : 'Mark read (m)'}
            >
              {item.note.isRead ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
              ) : (
                <Circle className="h-3.5 w-3.5" />
              )}
              <span>{item.note.isRead ? 'Read' : 'Unread'}</span>
            </button>

            <a
              href={item.canonicalUrl}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-xs font-medium text-muted hover:text-ink"
              title="Open canonical source"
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
  const score = typeof item.analysis?.score === 'number' ? item.analysis.score : 0;
  const scoreTone =
    score >= 80
      ? 'text-teal-800 bg-teal-500/10 border-teal-600/30 dark:text-teal-300'
      : score >= 55
        ? 'text-amber-800 bg-amber-500/10 border-amber-600/30 dark:text-amber-300'
        : 'text-red-700 bg-red-500/10 border-red-600/30 dark:text-red-300';

  return (
    <article
      ref={setRef}
      onClick={onSelect}
      className={`group flex items-center gap-3 px-3.5 py-2.5 text-sm transition-colors ${
        item.note.isRead ? 'opacity-70' : ''
      } ${
        selected
          ? 'bg-teal-500/5 ring-2 ring-inset ring-teal-600/70 dark:ring-teal-400/70'
          : 'hover:bg-elevated/40'
      }`}
    >
      {/* Unread Dot */}
      <span
        className={`h-2 w-2 shrink-0 rounded-full ${
          item.note.isRead ? 'bg-transparent' : 'bg-teal-600 dark:bg-teal-400'
        }`}
        title={item.note.isRead ? 'Read' : 'Unread'}
      />

      {/* Compact Score */}
      <span
        className={`w-8 shrink-0 rounded border py-0.5 text-center font-mono text-[11px] font-semibold tabular-nums ${scoreTone}`}
        title={`Score: ${score}/100`}
      >
        {score}
      </span>

      {/* Title & One-liner */}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <Link
            to={`/items/${item.id}`}
            className={`truncate hover:text-teal-700 dark:hover:text-teal-300 ${
              item.note.isRead ? 'font-normal text-ink/85' : 'font-semibold text-ink'
            }`}
          >
            {item.title}
          </Link>
          <span className="hidden truncate text-xs text-muted xl:inline">
            — {item.analysis?.oneLiner || item.rawSummary}
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-muted sm:hidden">
          <span className="truncate">{item.sourceName}</span>
          <span>·</span>
          <time dateTime={item.publishedAt}>{formatRelativeDate(item.publishedAt)}</time>
        </div>
      </div>

      {/* Verdict & Source */}
      <div className="hidden shrink-0 items-center gap-2 md:flex">
        <VerdictBadge verdict={item.analysis?.verdict} />
        <span className="max-w-[140px] truncate text-xs text-muted" title={item.sourceName}>
          {item.sourceName}
        </span>
      </div>

      {/* Date */}
      <time
        dateTime={item.publishedAt}
        title={new Date(item.publishedAt).toLocaleString()}
        className="hidden w-14 shrink-0 text-right font-mono text-[11px] text-muted sm:block"
      >
        {formatRelativeDate(item.publishedAt)}
      </time>

      {/* Quick Actions */}
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleBookmark();
          }}
          className={`rounded p-1 transition-colors ${
            item.note.isBookmarked
              ? 'text-teal-700 dark:text-teal-300'
              : 'text-muted opacity-60 hover:text-ink hover:opacity-100'
          }`}
          title={item.note.isBookmarked ? 'Remove bookmark (b)' : 'Bookmark (b)'}
        >
          <Bookmark className={`h-3.5 w-3.5 ${item.note.isBookmarked ? 'fill-current' : ''}`} />
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleRead();
          }}
          className="rounded p-1 text-muted opacity-60 transition-colors hover:text-ink hover:opacity-100"
          title={item.note.isRead ? 'Mark unread (m)' : 'Mark read (m)'}
        >
          {item.note.isRead ? (
            <CheckCircle2 className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
          ) : (
            <Circle className="h-3.5 w-3.5" />
          )}
        </button>

        <a
          href={item.canonicalUrl}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="rounded p-1 text-muted opacity-60 transition-colors hover:text-ink hover:opacity-100"
          title="Open canonical source"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>
    </article>
  );
}
