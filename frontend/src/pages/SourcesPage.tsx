import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { FetchRunSummary, SourceItem } from '../types';

export function SourcesPage() {
  const { requireAdmin } = useAuth();
  const queryClient = useQueryClient();
  const [addOpen, setAddOpen] = useState(false);
  const [packFilter, setPackFilter] = useState('all');
  const [lastRun, setLastRun] = useState<FetchRunSummary | null>(null);

  const { data: packs = [] } = useQuery({
    queryKey: ['packs'],
    queryFn: api.listPacks,
  });

  const { data: sources = [], isLoading } = useQuery({
    queryKey: ['sources', packFilter],
    queryFn: () => api.listSources(packFilter),
  });

  const togglePackMutation = useMutation({
    mutationFn: ({ code, enabled }: { code: string; enabled: boolean }) =>
      api.togglePack(code, enabled),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['packs'] });
      void queryClient.invalidateQueries({ queryKey: ['sources'] });
    },
  });

  const toggleSourceMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) =>
      api.updateSource(id, { enabled }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['sources'] });
      void queryClient.invalidateQueries({ queryKey: ['packs'] });
    },
  });

  const deleteSourceMutation = useMutation({
    mutationFn: (id: number) => api.deleteSource(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['sources'] });
      void queryClient.invalidateQueries({ queryKey: ['packs'] });
    },
  });

  const fetchNowMutation = useMutation({
    mutationFn: () => api.fetchNow(),
    onSuccess: (summary) => {
      setLastRun(summary);
      void queryClient.invalidateQueries({ queryKey: ['sources'] });
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['packs'] });
    },
  });

  const fetchOneMutation = useMutation({
    mutationFn: (id: number) => api.fetchSource(id),
    onSuccess: (summary) => {
      setLastRun(summary);
      void queryClient.invalidateQueries({ queryKey: ['sources'] });
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['packs'] });
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Sources &amp; Starter Packs</h1>
          <p className="text-sm text-muted">
            Toggle curated radar packs, monitor fetch health, or register custom GitHub, RSS, and HN sources.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => requireAdmin(() => setAddOpen(true))}
            className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-xs font-medium text-ink hover:bg-elevated"
          >
            <Plus className="h-3.5 w-3.5" />
            Add source
          </button>

          <button
            type="button"
            onClick={() => requireAdmin(() => fetchNowMutation.mutate())}
            disabled={fetchNowMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-500 dark:text-slate-950"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${fetchNowMutation.isPending ? 'animate-spin' : ''}`} />
            {fetchNowMutation.isPending ? 'Fetching…' : 'Fetch now'}
          </button>
        </div>
      </div>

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
            ) : (
              sources.map((src: SourceItem) => (
                <tr key={src.id} className="hover:bg-elevated/35">
                  <td className="px-4 py-3">
                    <div className="font-medium text-ink">{src.name}</div>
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
