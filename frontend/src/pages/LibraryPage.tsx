import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bookmark, Download, ExternalLink, Search } from 'lucide-react';
import { api } from '../lib/api';
import {
  ContentTypeBadge,
  ScoreDial,
  SecurityBadge,
  VerdictBadge,
} from '../components/Badges';

export function LibraryPage() {
  const [pack, setPack] = useState('all');
  const [search, setSearch] = useState('');

  const { data: items = [], isLoading } = useQuery({
    queryKey: ['library', { pack, search }],
    queryFn: () => api.listLibrary({ pack, q: search }),
  });

  const exportHref = api.libraryExportUrl({ pack, q: search });

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Library &amp; Notes</h1>
          <p className="text-sm text-muted">
            Saved signals, verified highlights, and personal engineering notes ready for Markdown export.
          </p>
        </div>

        <a
          href={exportHref}
          download
          className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800 dark:bg-teal-500 dark:text-slate-950"
        >
          <Download className="h-3.5 w-3.5" />
          Export Markdown
        </a>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
        <div className="relative sm:col-span-8">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search saved items and personal notes…"
            className="w-full rounded-lg border border-line bg-surface py-2 pl-9 pr-3 text-sm text-ink outline-none focus:border-teal-600"
          />
        </div>
        <select
          value={pack}
          onChange={(e) => setPack(e.target.value)}
          className="rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-teal-600 sm:col-span-4"
        >
          <option value="all">All Starter Packs</option>
          <option value="ai_agent">AI Agent / Skill / Harness</option>
          <option value="ai_engineering">AI Engineering</option>
          <option value="oss_design">Show HN &amp; OSS Design</option>
        </select>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {[1, 2].map((n) => (
            <div key={n} className="h-28 animate-pulse rounded-xl border border-line bg-surface" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-line bg-surface p-10 text-center">
          <Bookmark className="mx-auto h-6 w-6 text-muted" />
          <p className="mt-2 text-sm font-medium">Your library has no saved signals yet.</p>
          <p className="mt-1 text-xs text-muted">
            Bookmark items from the Radar feed or add personal notes in the Inspector workbench.
          </p>
          <Link
            to="/"
            className="mt-4 inline-block rounded-md border border-line px-3 py-1.5 text-xs font-medium text-ink hover:bg-elevated"
          >
            Browse Radar
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <article
              key={item.id}
              className="rounded-xl border border-line bg-surface p-5"
            >
              <div className="flex items-start gap-4">
                <ScoreDial score={item.analysis?.score} />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <VerdictBadge verdict={item.analysis?.verdict} />
                    <ContentTypeBadge type={item.contentType} />
                    <SecurityBadge
                      riskLevel={item.analysis?.securityReport?.risk_level}
                      hasSkillMd={item.analysis?.securityReport?.has_skill_md}
                    />
                    <span className="font-mono text-[11px] text-muted">{item.packCode}</span>
                  </div>

                  <div className="flex items-start justify-between gap-3">
                    <Link
                      to={`/items/${item.id}`}
                      className="text-base font-semibold leading-snug text-ink hover:text-teal-700 dark:hover:text-teal-300"
                    >
                      {item.title}
                    </Link>
                    <a
                      href={item.canonicalUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 rounded border border-line p-1.5 text-muted hover:text-ink"
                      title="Open canonical source"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>

                  <p className="text-sm text-muted">
                    {item.analysis?.oneLiner || item.rawSummary}
                  </p>

                  {item.note.noteMarkdown && (
                    <div className="rounded-lg border border-line bg-elevated/60 p-3">
                      <div className="text-[11px] font-semibold text-muted">Personal note</div>
                      <p className="mt-1 whitespace-pre-wrap font-mono text-xs leading-relaxed text-ink">
                        {item.note.noteMarkdown}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
