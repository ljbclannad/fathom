import React, { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileUp,
  Loader2,
  Play,
  Plus,
  Radar,
  RefreshCw,
  Rss,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatRelativeDate, STARTER_PACKS } from '../lib/packs';
import type { FeedProbeResult, FetchRunSummary, OpmlImportResponse, SourceItem } from '../types';

export function SourcesPage() {
  const { requireAdmin } = useAuth();
  const queryClient = useQueryClient();
  const [addOpen, setAddOpen] = useState(false);
  const [opmlOpen, setOpmlOpen] = useState(false);
  const [packFilter, setPackFilter] = useState('all');
  const [lastRun, setLastRun] = useState<FetchRunSummary | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Smart Feed Auto-Probe state
  const [probeUrl, setProbeUrl] = useState('');
  const [probeResult, setProbeResult] = useState<FeedProbeResult | null>(null);
  const [probeTitle, setProbeTitle] = useState('');
  const [probePackCode, setProbePackCode] = useState('ai_engineering');
  const [probeError, setProbeError] = useState<string | null>(null);

  const { data: packs = [] } = useQuery({
    queryKey: ['packs'],
    queryFn: api.listPacks,
  });

  const { data: sources = [], isLoading } = useQuery({
    queryKey: ['sources', packFilter],
    queryFn: () => api.listSources(packFilter),
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['sources'] });
    void queryClient.invalidateQueries({ queryKey: ['packs'] });
    void queryClient.invalidateQueries({ queryKey: ['stats'] });
  };

  const togglePackMutation = useMutation({
    mutationFn: ({ code, enabled }: { code: string; enabled: boolean }) =>
      api.togglePack(code, enabled),
    onSuccess: invalidateAll,
  });

  const toggleSourceMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) =>
      api.updateSource(id, { enabled }),
    onSuccess: invalidateAll,
  });

  const deleteSourceMutation = useMutation({
    mutationFn: (id: number) => api.deleteSource(id),
    onSuccess: invalidateAll,
  });

  const fetchNowMutation = useMutation({
    mutationFn: () => api.fetchNow(),
    onSuccess: (summary) => {
      setLastRun(summary);
      invalidateAll();
      void queryClient.invalidateQueries({ queryKey: ['items'] });
    },
  });

  const fetchOneMutation = useMutation({
    mutationFn: (id: number) => api.fetchSource(id),
    onSuccess: (summary) => {
      setLastRun(summary);
      invalidateAll();
      void queryClient.invalidateQueries({ queryKey: ['items'] });
    },
  });

  const probeMutation = useMutation({
    mutationFn: (url: string) => api.probeSource(url),
    onSuccess: (result) => {
      setProbeError(null);
      setProbeResult(result);
      setProbeTitle(result.title || result.feedUrl);
    },
    onError: (err) => {
      setProbeResult(null);
      setProbeError(
        err instanceof ApiError
          ? err.message
          : 'Could not discover an RSS or Atom feed at this URL.'
      );
    },
  });

  const subscribeProbedMutation = useMutation({
    mutationFn: () => {
      if (!probeResult) throw new Error('No probed feed');
      return api.createSource({
        packCode: probePackCode,
        sourceType: 'rss',
        name: probeTitle.trim() || probeResult.title || probeResult.feedUrl,
        endpoint: probeResult.feedUrl,
        fetchIntervalMin: 60,
        enabled: true,
      });
    },
    onSuccess: (created) => {
      invalidateAll();
      setNotice(`Subscribed to "${created.name}". Click Fetch now to pull its latest posts.`);
      setProbeResult(null);
      setProbeUrl('');
      setProbeTitle('');
    },
    onError: (err) => {
      setProbeError(err instanceof Error ? err.message : 'Failed to subscribe to feed.');
    },
  });

  const handleProbeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = probeUrl.trim();
    if (!trimmed) return;
    requireAdmin(() => {
      setProbeError(null);
      setNotice(null);
      probeMutation.mutate(trimmed);
    });
  };

  return (
    <div className="space-y-6">
      {/* Header & OPML / Fetch Actions */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Sources &amp; OPML</h1>
          <p className="text-sm text-muted">
            Auto-discover RSS/Atom feeds, import or export OPML subscriptions, and manage Starter
            Packs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={api.opmlExportUrl()}
            download="fathom-feeds.opml"
            className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-xs font-medium text-ink hover:bg-elevated"
          >
            <Download className="h-3.5 w-3.5" />
            Export OPML
          </a>

          <button
            type="button"
            onClick={() => requireAdmin(() => setOpmlOpen(true))}
            className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-xs font-medium text-ink hover:bg-elevated"
          >
            <Upload className="h-3.5 w-3.5" />
            Import OPML
          </button>

          <button
            type="button"
            onClick={() => requireAdmin(() => setAddOpen(true))}
            className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-xs font-medium text-ink hover:bg-elevated"
          >
            <Plus className="h-3.5 w-3.5" />
            Manual source
          </button>

          <button
            type="button"
            onClick={() => requireAdmin(() => fetchNowMutation.mutate())}
            disabled={fetchNowMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-500 dark:text-slate-950"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${fetchNowMutation.isPending ? 'animate-spin' : ''}`}
            />
            {fetchNowMutation.isPending ? 'Fetching…' : 'Fetch now'}
          </button>
        </div>
      </div>

      {/* Notices */}
      {notice && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-teal-600/35 bg-teal-500/10 px-4 py-3 text-xs text-teal-900 dark:text-teal-200">
          <span className="font-medium">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-muted hover:text-ink"
          >
            Dismiss
          </button>
        </div>
      )}

      {lastRun && (
        <div className="rounded-xl border border-teal-600/35 bg-teal-500/10 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-teal-900 dark:text-teal-200">
              {lastRun.alreadyRunning
                ? 'A fetch cycle is already running.'
                : `Fetch complete — ${lastRun.sourcesProcessed} source(s) checked, ${lastRun.itemsDiscovered} new item(s) discovered, ${lastRun.itemsAnalyzed} verified.`}
            </span>
            <button
              type="button"
              onClick={() => setLastRun(null)}
              className="text-muted hover:text-ink"
            >
              Dismiss
            </button>
          </div>
          {lastRun.errors.length > 0 && (
            <ul className="mt-2 list-disc pl-4 text-red-700 dark:text-red-300">
              {lastRun.errors.slice(0, 4).map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Smart Auto-Probe RSS Discovery Panel */}
      <section className="rounded-xl border border-line bg-surface p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Radar className="h-4 w-4 text-teal-700 dark:text-teal-400" />
              <h2 className="text-sm font-semibold">Smart Feed Discovery</h2>
            </div>
            <p className="mt-1 text-xs text-muted">
              Paste any blog homepage or feed URL (e.g.{' '}
              <code className="font-mono">https://simonwillison.net</code>). Fathom auto-detects
              RSS/Atom links, previews the latest entries, and subscribes in one click.
            </p>
          </div>
        </div>

        <form onSubmit={handleProbeSubmit} className="mt-3.5 flex flex-col gap-2.5 sm:flex-row">
          <input
            type="url"
            required
            value={probeUrl}
            onChange={(e) => setProbeUrl(e.target.value)}
            placeholder="https://simonwillison.net or https://blog.example.dev/feed.xml"
            className="min-w-0 flex-1 rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none focus:border-teal-600"
          />
          <button
            type="submit"
            disabled={probeMutation.isPending || !probeUrl.trim()}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-500 dark:text-slate-950"
          >
            {probeMutation.isPending ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Probing…
              </>
            ) : (
              <>
                <Rss className="h-3.5 w-3.5" />
                Probe Feed
              </>
            )}
          </button>
        </form>

        {probeError && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{probeError}</span>
          </div>
        )}

        {/* Discovered Feed Preview Card */}
        {probeResult && (
          <div className="mt-4 rounded-xl border border-teal-600/35 bg-elevated/45 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded border border-teal-600/30 bg-teal-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-teal-800 dark:text-teal-300">
                    {probeResult.feedType || 'RSS'}
                  </span>
                  <span className="truncate font-mono text-xs text-muted" title={probeResult.feedUrl}>
                    {probeResult.feedUrl}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-12">
                  <div className="sm:col-span-7">
                    <label className="block text-[11px] font-medium text-muted">Feed name</label>
                    <input
                      type="text"
                      value={probeTitle}
                      onChange={(e) => setProbeTitle(e.target.value)}
                      className="mt-1 w-full rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm font-medium text-ink outline-none focus:border-teal-600"
                    />
                  </div>
                  <div className="sm:col-span-5">
                    <label className="block text-[11px] font-medium text-muted">Starter Pack</label>
                    <select
                      value={probePackCode}
                      onChange={(e) => setProbePackCode(e.target.value)}
                      className="mt-1 w-full rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm text-ink outline-none focus:border-teal-600"
                    >
                      {STARTER_PACKS.map((p) => (
                        <option key={p.code} value={p.code}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2 sm:pt-5">
                <button
                  type="button"
                  onClick={() => {
                    setProbeResult(null);
                    setProbeError(null);
                  }}
                  className="rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-muted hover:text-ink"
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  onClick={() => requireAdmin(() => subscribeProbedMutation.mutate())}
                  disabled={subscribeProbedMutation.isPending}
                  className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-500 dark:text-slate-950"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {subscribeProbedMutation.isPending ? 'Subscribing…' : 'Subscribe'}
                </button>
              </div>
            </div>

            {probeResult.previewItems?.length > 0 && (
              <div className="mt-3.5 border-t border-line pt-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Latest entries preview
                </div>
                <ul className="mt-2 divide-y divide-line/60 rounded-lg border border-line bg-surface">
                  {probeResult.previewItems.slice(0, 3).map((entry, idx) => (
                    <li
                      key={`${entry.url}-${idx}`}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                    >
                      <a
                        href={entry.url}
                        target="_blank"
                        rel="noreferrer"
                        className="flex min-w-0 items-center gap-1.5 font-medium text-ink hover:text-teal-700 dark:hover:text-teal-300"
                      >
                        <span className="truncate">{entry.title}</span>
                        <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
                      </a>
                      {entry.publishedAt && (
                        <span className="shrink-0 font-mono text-[11px] text-muted">
                          {formatRelativeDate(entry.publishedAt) ||
                            new Date(entry.publishedAt).toLocaleDateString()}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Starter Pack Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {packs.map((pack) => (
          <div
            key={pack.code}
            className="flex flex-col justify-between rounded-xl border border-line bg-surface p-4"
          >
            <div>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold">{pack.name}</h2>
                  <p className="mt-0.5 font-mono text-[11px] text-muted">{pack.code}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={pack.enabled}
                  onClick={() =>
                    requireAdmin(() =>
                      togglePackMutation.mutate({ code: pack.code, enabled: !pack.enabled })
                    )
                  }
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                    pack.enabled ? 'bg-teal-600' : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
                      pack.enabled ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-muted">{pack.subtitle}</p>
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-line pt-3 font-mono text-xs text-muted">
              <span>
                {pack.enabledSources}/{pack.totalSources} sources active
              </span>
              <span>{pack.itemCount} items</span>
            </div>
          </div>
        ))}
      </div>

      {/* Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        {['all', 'ai_agent', 'ai_engineering', 'oss_design'].map((code) => (
          <button
            key={code}
            type="button"
            onClick={() => setPackFilter(code)}
            className={`rounded-md px-2.5 py-1 text-xs font-medium ${
              packFilter === code
                ? 'bg-elevated text-ink'
                : 'text-muted hover:bg-elevated/60 hover:text-ink'
            }`}
          >
            {code === 'all' ? 'All packs' : code}
          </button>
        ))}
      </div>

      {/* Sources Status Table */}
      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-line bg-elevated/60 text-xs text-muted">
            <tr>
              <th className="px-4 py-3 font-medium">Source</th>
              <th className="px-4 py-3 font-medium">Pack &amp; Type</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Last fetched</th>
              <th className="px-4 py-3 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {isLoading ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-xs text-muted">
                  Loading sources…
                </td>
              </tr>
            ) : sources.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-xs text-muted">
                  No sources in this pack yet. Probe a blog URL or import an OPML file above.
                </td>
              </tr>
            ) : (
              sources.map((src: SourceItem) => (
                <tr key={src.id} className="hover:bg-elevated/35">
                  <td className="px-4 py-3">
                    <Link
                      to={`/?sourceId=${src.id}`}
                      className="font-medium text-ink hover:text-teal-700 dark:hover:text-teal-300"
                    >
                      {src.name}
                    </Link>
                    <div className="max-w-md truncate font-mono text-[11px] text-muted">
                      {src.endpoint || '(default query)'}
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-muted">
                    <div>{src.packCode}</div>
                    <div className="text-[11px]">{src.sourceType}</div>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {src.lastError ? (
                      <span
                        className="inline-flex items-center gap-1 text-red-700 dark:text-red-300"
                        title={src.lastError}
                      >
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span className="max-w-[180px] truncate">{src.lastError}</span>
                      </span>
                    ) : src.enabled ? (
                      <span className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-300">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Active
                      </span>
                    ) : (
                      <span className="text-muted">Paused</span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-muted">
                    {src.lastFetchedAt
                      ? new Date(src.lastFetchedAt).toLocaleString()
                      : 'Never'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          requireAdmin(() =>
                            toggleSourceMutation.mutate({ id: src.id, enabled: !src.enabled })
                          )
                        }
                        className="rounded border border-line px-2 py-1 text-xs text-muted hover:text-ink"
                      >
                        {src.enabled ? 'Pause' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        onClick={() => requireAdmin(() => fetchOneMutation.mutate(src.id))}
                        disabled={fetchOneMutation.isPending}
                        className="rounded border border-line p-1 text-muted hover:text-ink disabled:opacity-50"
                        title="Fetch this source now"
                      >
                        <Play className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => requireAdmin(() => deleteSourceMutation.mutate(src.id))}
                        className="rounded border border-line p-1 text-muted hover:text-red-600"
                        title="Delete source"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {addOpen && <AddSourceModal onClose={() => setAddOpen(false)} />}
      {opmlOpen && (
        <ImportOpmlModal
          onClose={() => setOpmlOpen(false)}
          onImported={(res) => {
            invalidateAll();
            setNotice(
              `OPML import finished: ${res.importedCount} feed(s) imported, ${res.skippedCount} skipped.`
            );
          }}
        />
      )}
    </div>
  );
}

function ImportOpmlModal({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: (result: OpmlImportResponse) => void;
}) {
  const [defaultPackCode, setDefaultPackCode] = useState('ai_engineering');
  const [opmlXml, setOpmlXml] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [result, setResult] = useState<OpmlImportResponse | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      api.importOpml({
        opmlXml: opmlXml.trim(),
        defaultPackCode,
      }),
    onSuccess: (res) => {
      setResult(res);
      onImported(res);
    },
  });

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFileError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setOpmlXml(reader.result);
      } else {
        setFileError('Unable to read file as text.');
      }
    };
    reader.onerror = () => {
      setFileError('Failed to read the selected OPML file.');
    };
    reader.readAsText(file);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!opmlXml.trim()) return;
    mutation.mutate();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-line bg-surface p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Upload className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <h2 className="text-base font-semibold">Import OPML feeds</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-muted hover:bg-elevated hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-1.5 text-xs leading-relaxed text-muted">
          Upload a <code className="font-mono">.opml</code> / <code className="font-mono">.xml</code>{' '}
          export from Feedly, Inoreader, NetNewsWire, or paste OPML XML directly. Duplicate feed
          URLs are automatically skipped.
        </p>

        {result ? (
          <div className="mt-4 space-y-3">
            <div className="rounded-lg border border-teal-600/35 bg-teal-500/10 p-4 text-xs">
              <p className="font-semibold text-teal-900 dark:text-teal-200">
                Imported {result.importedCount} feed{result.importedCount === 1 ? '' : 's'} ·{' '}
                Skipped {result.skippedCount} duplicate{result.skippedCount === 1 ? '' : 's'}
              </p>
              {result.sources.length > 0 && (
                <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-ink">
                  {result.sources.map((src) => (
                    <li key={src.id} className="truncate font-mono text-[11px]">
                      + {src.name} ({src.endpoint})
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800 dark:bg-teal-500 dark:text-slate-950"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-muted">Target Starter Pack</label>
              <select
                value={defaultPackCode}
                onChange={(e) => setDefaultPackCode(e.target.value)}
                className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-2 text-sm text-ink outline-none focus:border-teal-600"
              >
                {STARTER_PACKS.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.label} ({p.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-muted">
                Upload .opml / .xml file
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept=".opml,.xml,text/xml,application/xml"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-1 flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-line bg-canvas px-4 py-4 text-xs text-muted transition-colors hover:border-teal-600/50 hover:text-ink"
              >
                <FileUp className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <span>
                  {fileName
                    ? `Loaded: ${fileName} (${opmlXml.length.toLocaleString()} chars)`
                    : 'Choose an OPML or XML file from disk'}
                </span>
              </button>
              {fileError && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fileError}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-muted">
                Or paste OPML XML directly
              </label>
              <textarea
                rows={6}
                required
                value={opmlXml}
                onChange={(e) => setOpmlXml(e.target.value)}
                placeholder={'<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <body>\n    <outline text="Blog" xmlUrl="https://example.dev/feed.xml" />\n  </body>\n</opml>'}
                className="mt-1 w-full rounded-lg border border-line bg-canvas p-2.5 font-mono text-[11px] leading-relaxed text-ink outline-none focus:border-teal-600"
              />
            </div>

            {mutation.error && (
              <p className="text-xs text-red-600 dark:text-red-400">
                {mutation.error instanceof Error ? mutation.error.message : 'OPML import failed.'}
              </p>
            )}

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
                disabled={mutation.isPending || !opmlXml.trim()}
                className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-500 dark:text-slate-950"
              >
                {mutation.isPending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Importing…
                  </>
                ) : (
                  'Import feeds'
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function AddSourceModal({ onClose }: { onClose: () => void }) {
  const [packCode, setPackCode] = useState('ai_agent');
  const [sourceType, setSourceType] = useState('rss');
  const [name, setName] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [fetchIntervalMin, setFetchIntervalMin] = useState(60);
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: () =>
      api.createSource({
        packCode,
        sourceType,
        name: name.trim(),
        endpoint: endpoint.trim(),
        fetchIntervalMin,
        enabled: true,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['sources'] });
      void queryClient.invalidateQueries({ queryKey: ['packs'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
      onClose();
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    mutation.mutate();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-xl border border-line bg-surface p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Add signal source</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-muted hover:bg-elevated hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-muted">Starter Pack</label>
              <select
                value={packCode}
                onChange={(e) => setPackCode(e.target.value)}
                className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-2 text-sm text-ink outline-none focus:border-teal-600"
              >
                <option value="ai_agent">ai_agent</option>
                <option value="ai_engineering">ai_engineering</option>
                <option value="oss_design">oss_design</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-muted">Source type</label>
              <select
                value={sourceType}
                onChange={(e) => setSourceType(e.target.value)}
                className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-2 text-sm text-ink outline-none focus:border-teal-600"
              >
                <option value="rss">RSS / Atom</option>
                <option value="github_release">GitHub Release</option>
                <option value="github_search">GitHub Search</option>
                <option value="hn">HN Algolia</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-muted">Display name</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Releases: openai/codex"
              className="mt-1 w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none focus:border-teal-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-muted">
              Endpoint (Feed URL, owner/repo, or search query)
            </label>
            <input
              type="text"
              required
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
              placeholder={
                sourceType === 'rss'
                  ? 'https://example.dev/feed.xml'
                  : sourceType === 'github_release'
                    ? 'owner/repo'
                    : 'topic:agent-skills stars:>=10'
              }
              className="mt-1 w-full rounded-md border border-line bg-canvas px-3 py-2 font-mono text-xs text-ink outline-none focus:border-teal-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-muted">
              Fetch interval (minutes)
            </label>
            <input
              type="number"
              min={15}
              max={1440}
              value={fetchIntervalMin}
              onChange={(e) => setFetchIntervalMin(Number(e.target.value))}
              className="mt-1 w-32 rounded-md border border-line bg-canvas px-3 py-1.5 font-mono text-xs text-ink outline-none focus:border-teal-600"
            />
          </div>

          {mutation.error && (
            <p className="text-xs text-red-600 dark:text-red-400">
              {mutation.error instanceof Error ? mutation.error.message : 'Failed to create source.'}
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
              {mutation.isPending ? 'Adding…' : 'Create source'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
