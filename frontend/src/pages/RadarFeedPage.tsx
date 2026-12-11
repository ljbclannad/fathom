import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bookmark,
  CheckCircle2,
  Circle,
  ExternalLink,
  Flame,
  Search,
  Star,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { ItemCard } from '../types';
import {
  ContentTypeBadge,
  ProvenanceBadge,
  ScoreDial,
  SecurityBadge,
  VerdictBadge,
} from '../components/Badges';

const PACK_TABS = [
  { code: 'all', label: 'All signals' },
  { code: 'ai_agent', label: 'AI Agent / Skill / Harness' },
  { code: 'ai_engineering', label: 'AI Engineering' },
  { code: 'oss_design', label: 'Show HN & OSS Design' },
];

export function RadarFeedPage() {
  const [pack, setPack] = useState('all');
  const [contentType, setContentType] = useState('all');
  const [verdict, setVerdict] = useState('all');
  const [riskLevel, setRiskLevel] = useState('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [search, setSearch] = useState('');

  const { requireAdmin } = useAuth();
  const queryClient = useQueryClient();

  const { data: packs } = useQuery({
    queryKey: ['packs'],
    queryFn: api.listPacks,
  });

  const { data: items = [], isLoading, error } = useQuery({
    queryKey: ['items', { pack, contentType, verdict, riskLevel, unreadOnly, search }],
    queryFn: () =>
      api.listItems({
        pack,
        contentType,
        verdict,
        riskLevel,
        unread: unreadOnly,
        q: search,
      }),
  });

  const toggleNoteMutation = useMutation({
    mutationFn: ({ id, isBookmarked, isRead }: { id: number; isBookmarked?: boolean; isRead?: boolean }) =>
      api.updateNote(id, { isBookmarked, isRead }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['library'] });
    },
  });

  const packCount = (code: string) => {
    if (!packs) return null;
    if (code === 'all') return packs.reduce((sum, p) => sum + p.itemCount, 0);
    return packs.find((p) => p.code === code)?.itemCount ?? 0;
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Signal Radar</h1>
          <p className="text-sm text-muted">
            Signal, verified. Code, fathomed. Curated releases, Agent Skills, engineering essays, and Show HN tools.
          </p>
        </div>
      </div>

      {/* Starter Pack Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-line pb-3">
        {PACK_TABS.map((tab) => {
          const active = pack === tab.code;
          const count = packCount(tab.code);
          return (
            <button
              key={tab.code}
              type="button"
              onClick={() => setPack(tab.code)}
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                active
                  ? 'bg-teal-700 text-white dark:bg-teal-500 dark:text-slate-950'
                  : 'border border-line bg-surface text-muted hover:text-ink'
              }`}
            >
              <span>{tab.label}</span>
              {count !== null && (
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[11px] ${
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

      {/* Filter Bar */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
        <div className="relative sm:col-span-5">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search titles, summaries, tags, or notes…"
            className="w-full rounded-lg border border-line bg-surface py-2 pl-9 pr-3 text-sm text-ink outline-none focus:border-teal-600"
          />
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

        <button
          type="button"
          onClick={() => setUnreadOnly((v) => !v)}
          className={`rounded-lg border px-2.5 py-2 text-xs font-medium sm:col-span-1 ${
            unreadOnly
              ? 'border-teal-600 bg-teal-500/10 text-teal-800 dark:text-teal-300'
              : 'border-line bg-surface text-muted hover:text-ink'
          }`}
        >
          Unread
        </button>
      </div>

      {/* Signal List */}
      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-32 animate-pulse rounded-xl border border-line bg-surface" />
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
            Clear a filter, or open Sources to trigger a fresh collection cycle.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
          {items.map((item) => (
            <SignalRow
              key={item.id}
              item={item}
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
    </div>
  );
}

function SignalRow({
  item,
  onToggleBookmark,
  onToggleRead,
}: {
  item: ItemCard;
  onToggleBookmark: () => void;
  onToggleRead: () => void;
}) {
  const stars = typeof item.metadata?.stars === 'number' ? item.metadata.stars : null;
  const hnPoints = typeof item.metadata?.hn_points === 'number' ? item.metadata.hn_points : null;
  const security = item.analysis?.securityReport;
  const highlights = item.analysis?.highlights?.slice(0, 2) ?? [];

  return (
    <article
      className={`flex gap-4 p-4 sm:p-5 ${
        item.note.isRead ? 'opacity-75' : ''
      }`}
    >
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
            className="text-base font-semibold leading-snug text-ink hover:text-teal-700 dark:hover:text-teal-300"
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
            <span>{item.author || item.sourceName}</span>
            <span>/</span>
            <time dateTime={item.publishedAt}>
              {new Date(item.publishedAt).toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })}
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
              onClick={onToggleBookmark}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium ${
                item.note.isBookmarked
                  ? 'border-teal-600/40 bg-teal-500/10 text-teal-800 dark:text-teal-300'
                  : 'border-line bg-surface text-muted hover:text-ink'
              }`}
              title={item.note.isBookmarked ? 'Remove bookmark' : 'Bookmark to library'}
            >
              <Bookmark className={`h-3.5 w-3.5 ${item.note.isBookmarked ? 'fill-current' : ''}`} />
              <span>{item.note.isBookmarked ? 'Saved' : 'Save'}</span>
            </button>

            <button
              type="button"
              onClick={onToggleRead}
              className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-xs font-medium text-muted hover:text-ink"
              title={item.note.isRead ? 'Mark unread' : 'Mark read'}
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
