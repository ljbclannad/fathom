import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Download,
  Eraser,
  ExternalLink,
  FileUp,
  Languages,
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
import { copyTextToClipboard } from '../lib/clipboard';
import { useI18n } from '../lib/i18n';
import {
  formatDateTime,
  formatRelativeDate,
  formatShortDate,
  getPackDescription,
  getPackLabel,
  getPackShortLabel,
  STARTER_PACKS,
} from '../lib/packs';
import type {
  FeedProbeResult,
  FetchRunSummary,
  OpmlImportResponse,
  ReanalyzeBatchResponse,
  SourceItem,
} from '../types';

export function SourcesPage() {
  const { isAdmin, requireAdmin } = useAuth();
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();
  const [addOpen, setAddOpen] = useState(false);
  const [opmlOpen, setOpmlOpen] = useState(false);
  const [packFilter, setPackFilter] = useState('all');
  const [lastRun, setLastRun] = useState<FetchRunSummary | null>(null);
  const [reanalyzeResult, setReanalyzeResult] = useState<ReanalyzeBatchResponse | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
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
    const url = api.curatedFeedUrl(packFilter);
    const ok = await copyTextToClipboard(url);
    if (!ok) return;
    setRssCopied(true);
    setNotice(t('rss.curatedCopiedNotice', { url }));
    if (rssCopyTimerRef.current !== null) {
      window.clearTimeout(rssCopyTimerRef.current);
    }
    rssCopyTimerRef.current = window.setTimeout(() => {
      setRssCopied(false);
      rssCopyTimerRef.current = null;
    }, 2000);
  };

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

  const reanalyzeBatchMutation = useMutation({
    mutationFn: () => api.reanalyzeBatch({ limit: 8, minScore: 50, onlyNonChinese: true }),
    onSuccess: (res) => {
      setReanalyzeResult(res);
      setNotice(null);
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
      void queryClient.invalidateQueries({ queryKey: ['item'] });
    },
    onError: (err) => {
      setReanalyzeResult(null);
      setNotice(err instanceof ApiError ? err.message : t('admin.reanalyzeBatchError'));
    },
  });

  const cleanupMutation = useMutation({
    mutationFn: () => api.cleanupSources(30),
    onSuccess: (res) => {
      setNotice(t('sources.cleanupSuccess', { count: res.deletedItems }));
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
      void queryClient.invalidateQueries({ queryKey: ['packs'] });
    },
    onError: (err) => {
      setNotice(err instanceof ApiError ? err.message : t('sources.cleanupError'));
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
      setProbeError(err instanceof ApiError ? err.message : t('sources.probeErrorFallback'));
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
      setNotice(t('sources.subscribedNotice', { name: created.name }));
      setProbeResult(null);
      setProbeUrl('');
      setProbeTitle('');
    },
    onError: (err) => {
      setProbeError(err instanceof Error ? err.message : t('sources.subscribeErrorFallback'));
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

  const formatSourceType = (sourceType: string): string => {
    const map: Record<string, string> = {
      rss: t('sources.type.rss'),
      github_release: t('sources.type.github_release'),
      github_search: t('sources.type.github_search'),
      hn: t('sources.type.hn'),
      hf_papers: t('sources.type.hf_papers'),
      web_index: t('sources.type.web_index'),
    };
    return map[sourceType] || sourceType;
  };

  return (
    <div className="space-y-6">
      {/* Header & OPML / Fetch Actions */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-ink">{t('sources.title')}</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted sm:text-sm">
            {t('sources.subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCopyCuratedRss()}
            title={t('rss.curatedTitle')}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors md:min-h-0 ${
              rssCopied
                ? 'border-sem-green/30 bg-sem-green/[0.08] text-sem-green'
                : 'border-line bg-surface text-ink hover:bg-elevated'
            }`}
          >
            {rssCopied ? (
              <Check className="h-3.5 w-3.5" />
            ) : (
              <Rss className="h-3.5 w-3.5 text-muted" />
            )}
            <span>{rssCopied ? t('rss.curatedCopied') : t('rss.curatedBtn')}</span>
          </button>

          <a
            href={api.opmlExportUrl()}
            download="fathom-feeds.opml"
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-medium text-ink transition-colors hover:bg-elevated md:min-h-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{t('sources.exportOpml')}</span>
          </a>

          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => requireAdmin(() => setOpmlOpen(true))}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-medium text-ink transition-colors hover:bg-elevated md:min-h-0"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{t('sources.importOpml')}</span>
              </button>

              <button
                type="button"
                onClick={() => requireAdmin(() => setAddOpen(true))}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-medium text-ink transition-colors hover:bg-elevated md:min-h-0"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t('sources.addManual')}</span>
              </button>

              <button
                type="button"
                onClick={() => requireAdmin(() => reanalyzeBatchMutation.mutate())}
                disabled={reanalyzeBatchMutation.isPending}
                title={t('admin.reanalyzeBatchTitle')}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-medium text-ink transition-colors hover:bg-elevated disabled:opacity-50 md:min-h-0"
              >
                {reanalyzeBatchMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Languages className="h-3.5 w-3.5 text-muted" />
                )}
                <span>
                  {reanalyzeBatchMutation.isPending
                    ? t('admin.reanalyzeBatchRunning')
                    : t('admin.reanalyzeBatchBtn')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => requireAdmin(() => cleanupMutation.mutate())}
                disabled={cleanupMutation.isPending}
                title={t('sources.cleanupTitle')}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-medium text-muted transition-colors hover:bg-elevated hover:text-ink disabled:opacity-50 md:min-h-0"
              >
                {cleanupMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Eraser className="h-3.5 w-3.5 text-muted" />
                )}
                <span>
                  {cleanupMutation.isPending
                    ? t('sources.cleanupRunning')
                    : t('sources.cleanupBtn')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => requireAdmin(() => fetchNowMutation.mutate())}
                disabled={fetchNowMutation.isPending}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-selected px-3.5 py-2 text-xs font-medium text-selected-ink transition-opacity hover:opacity-90 disabled:opacity-50 md:min-h-0"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${fetchNowMutation.isPending ? 'animate-spin' : ''}`}
                />
                <span>
                  {fetchNowMutation.isPending ? t('sources.fetching') : t('sources.fetchNow')}
                </span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Notices */}
      {notice && (
        <div className="flex items-center justify-between gap-2 rounded-card border border-line bg-elevated px-4 py-3 text-xs text-ink">
          <span className="font-medium">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-muted hover:text-ink"
          >
            {t('common.dismiss')}
          </button>
        </div>
      )}

      {lastRun && (
        <div className="rounded-card border border-line bg-elevated p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-ink">
              {lastRun.alreadyRunning
                ? t('sources.fetchAlreadyRunning')
                : t('sources.fetchComplete', {
                    sources: lastRun.sourcesProcessed,
                    discovered: lastRun.itemsDiscovered,
                    analyzed: lastRun.itemsAnalyzed,
                  })}
            </span>
            <button
              type="button"
              onClick={() => setLastRun(null)}
              className="text-muted hover:text-ink"
            >
              {t('common.dismiss')}
            </button>
          </div>
          {lastRun.errors.length > 0 && (
            <ul className="mt-2 list-disc pl-4 text-sem-red">
              {lastRun.errors.slice(0, 4).map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {reanalyzeResult && (
        <div className="rounded-card border border-line bg-elevated p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-ink">
              {reanalyzeResult.updated === 0 && reanalyzeResult.remaining === 0
                ? t('admin.reanalyzeBatchEmpty')
                : reanalyzeResult.remaining > 0
                  ? t('admin.reanalyzeBatchProgress', {
                      updated: reanalyzeResult.updated,
                      remaining: reanalyzeResult.remaining,
                    })
                  : t('admin.reanalyzeBatchDone', { updated: reanalyzeResult.updated })}
            </span>
            <button
              type="button"
              onClick={() => setReanalyzeResult(null)}
              className="text-muted hover:text-ink"
            >
              {t('common.dismiss')}
            </button>
          </div>
          {reanalyzeResult.errors.length > 0 && (
            <ul className="mt-2 list-disc pl-4 text-sem-red">
              {reanalyzeResult.errors.slice(0, 4).map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Smart Auto-Probe RSS Discovery Panel (Admin only) */}
      {isAdmin && (
        <section className="rounded-card border border-line bg-surface p-5">
        <div className="flex items-center gap-2">
          <Radar className="h-4 w-4 text-ink" />
          <h2 className="text-sm font-bold tracking-tight text-ink">{t('sources.probeTitle')}</h2>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          {t('sources.probeDescBefore')}
          <code className="rounded bg-elevated px-1 py-0.5 font-mono text-ink">
            https://simonwillison.net
          </code>
          {t('sources.probeDescAfter')}
        </p>

        <form onSubmit={handleProbeSubmit} className="mt-3.5 flex flex-col gap-2.5 sm:flex-row">
          <input
            type="url"
            required
            value={probeUrl}
            onChange={(e) => setProbeUrl(e.target.value)}
            placeholder={t('sources.probePlaceholder')}
            className="min-w-0 flex-1 rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none focus:border-ink"
          />
          <button
            type="submit"
            disabled={probeMutation.isPending || !probeUrl.trim()}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-selected px-4 py-2 text-xs font-medium text-selected-ink transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {probeMutation.isPending ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>{t('sources.probing')}</span>
              </>
            ) : (
              <>
                <Rss className="h-3.5 w-3.5" />
                <span>{t('sources.probeBtn')}</span>
              </>
            )}
          </button>
        </form>

        {probeError && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-sem-red/30 bg-sem-red/[0.06] px-3 py-2 text-xs text-sem-red">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{probeError}</span>
          </div>
        )}

        {/* Discovered Feed Preview Card */}
        {probeResult && (
          <div className="mt-4 rounded-card border border-line bg-elevated p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded border border-line bg-surface px-2 py-0.5 font-mono text-[11px] font-medium text-ink">
                    {probeResult.feedType || 'RSS'}
                  </span>
                  <span
                    className="truncate font-mono text-xs text-muted"
                    title={probeResult.feedUrl}
                  >
                    {probeResult.feedUrl}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-12">
                  <div className="sm:col-span-7">
                    <label className="block text-xs font-medium text-muted">
                      {t('sources.feedNameLabel')}
                    </label>
                    <input
                      type="text"
                      value={probeTitle}
                      onChange={(e) => setProbeTitle(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm font-medium text-ink outline-none focus:border-ink"
                    />
                  </div>
                  <div className="sm:col-span-5">
                    <label className="block text-xs font-medium text-muted">
                      {t('sources.starterPackLabel')}
                    </label>
                    <select
                      value={probePackCode}
                      onChange={(e) => setProbePackCode(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm text-ink outline-none focus:border-ink"
                    >
                      {STARTER_PACKS.map((p) => (
                        <option key={p.code} value={p.code}>
                          {getPackLabel(p.code, locale)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2 sm:pt-6">
                <button
                  type="button"
                  onClick={() => {
                    setProbeResult(null);
                    setProbeError(null);
                  }}
                  className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-muted hover:text-ink"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => requireAdmin(() => subscribeProbedMutation.mutate())}
                  disabled={subscribeProbedMutation.isPending}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-selected px-3.5 py-1.5 text-xs font-medium text-selected-ink hover:opacity-90 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>
                    {subscribeProbedMutation.isPending
                      ? t('sources.subscribing')
                      : t('sources.subscribe')}
                  </span>
                </button>
              </div>
            </div>

            {probeResult.previewItems?.length > 0 && (
              <div className="mt-4 border-t border-line pt-3">
                <div className="text-xs font-semibold text-muted">{t('sources.previewHeading')}</div>
                <ul className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface">
                  {probeResult.previewItems.slice(0, 3).map((entry, idx) => (
                    <li
                      key={`${entry.url}-${idx}`}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                    >
                      <a
                        href={entry.url}
                        target="_blank"
                        rel="noreferrer"
                        className="fathom-link flex min-w-0 items-center gap-1.5 font-medium text-ink"
                      >
                        <span className="truncate">{entry.title}</span>
                        <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
                      </a>
                      {entry.publishedAt && (
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted">
                          {formatRelativeDate(entry.publishedAt, locale) ||
                            formatShortDate(entry.publishedAt, locale)}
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
      )}

      {/* Starter Pack Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {packs.map((pack) => (
          <div
            key={pack.code}
            className="flex flex-col justify-between rounded-card border border-line bg-surface p-4"
          >
            <div>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold tracking-tight text-ink">
                    {getPackLabel(pack.code, locale, pack.name)}
                  </h2>
                  <p className="mt-0.5 font-mono text-[11px] text-muted">{pack.code}</p>
                </div>
                {isAdmin ? (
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
                      pack.enabled ? 'bg-selected' : 'bg-line'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-surface transition ${
                        pack.enabled ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </button>
                ) : (
                  <span
                    className={`shrink-0 rounded border px-1.5 py-0.5 text-[11px] font-medium ${
                      pack.enabled
                        ? 'border-sem-green/25 bg-sem-green/[0.06] text-sem-green'
                        : 'border-line bg-elevated text-muted'
                    }`}
                  >
                    {pack.enabled ? t('sources.statusActive') : t('sources.statusPaused')}
                  </span>
                )}
              </div>
              <p className="mt-2.5 text-xs leading-relaxed text-muted">
                {getPackDescription(pack.code, locale, pack.subtitle)}
              </p>
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-line pt-3 font-mono text-xs tabular-nums text-muted">
              <span>
                {t('sources.packSourcesActive', {
                  enabled: pack.enabledSources,
                  total: pack.totalSources,
                })}
              </span>
              <span>{t('sources.packItemsCount', { count: pack.itemCount })}</span>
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
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              packFilter === code
                ? 'bg-selected text-selected-ink'
                : 'text-muted hover:bg-elevated hover:text-ink'
            }`}
          >
            {code === 'all' ? t('sources.allPacks') : getPackShortLabel(code, locale)}
          </button>
        ))}
      </div>

      {/* Sources Status Table */}
      <div className="overflow-x-auto rounded-card border border-line bg-surface">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-line bg-rail text-xs text-muted">
            <tr>
              <th className="px-4 py-3 font-medium">{t('sources.colSource')}</th>
              <th className="px-4 py-3 font-medium">{t('sources.colPackType')}</th>
              <th className="px-4 py-3 font-medium">{t('sources.colStatus')}</th>
              <th className="px-4 py-3 font-medium">{t('sources.colLastFetched')}</th>
              {isAdmin && <th className="px-4 py-3 text-right font-medium">{t('sources.colActions')}</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {isLoading ? (
              <tr>
                <td colSpan={isAdmin ? 5 : 4} className="px-4 py-8 text-center text-xs text-muted">
                  {t('sources.loading')}
                </td>
              </tr>
            ) : sources.length === 0 ? (
              <tr>
                <td colSpan={isAdmin ? 5 : 4} className="px-4 py-8 text-center text-xs text-muted">
                  {t('sources.empty')}
                </td>
              </tr>
            ) : (
              sources.map((src: SourceItem) => (
                <tr key={src.id} className="transition-colors hover:bg-elevated/50">
                  <td className="px-4 py-3">
                    <Link
                      to={`/?sourceId=${src.id}`}
                      className="fathom-link font-medium text-ink"
                    >
                      {src.name}
                    </Link>
                    <div className="mt-0.5 max-w-md truncate font-mono text-[11px] text-muted">
                      {src.endpoint || t('sources.defaultQuery')}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-muted">
                    <div className="font-medium text-ink">
                      {getPackShortLabel(src.packCode, locale)}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px]">
                      {formatSourceType(src.sourceType)}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {src.lastError ? (
                      <span
                        className="inline-flex items-center gap-1 text-sem-red"
                        title={src.lastError}
                      >
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span className="max-w-[180px] truncate">{src.lastError}</span>
                      </span>
                    ) : src.enabled ? (
                      <span className="inline-flex items-center gap-1 text-sem-green">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>{t('sources.statusActive')}</span>
                      </span>
                    ) : (
                      <span className="text-muted">{t('sources.statusPaused')}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs tabular-nums text-muted">
                    {src.lastFetchedAt
                      ? formatDateTime(src.lastFetchedAt, locale)
                      : t('sources.neverFetched')}
                  </td>
                  {isAdmin && (
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            requireAdmin(() =>
                              toggleSourceMutation.mutate({ id: src.id, enabled: !src.enabled })
                            )
                          }
                          className="rounded-lg border border-line bg-canvas px-2.5 py-1 text-xs text-muted hover:bg-elevated hover:text-ink"
                        >
                          {src.enabled ? t('common.pause') : t('common.enable')}
                        </button>
                        <button
                          type="button"
                          onClick={() => requireAdmin(() => fetchOneMutation.mutate(src.id))}
                          disabled={fetchOneMutation.isPending}
                          className="rounded-lg border border-line bg-canvas p-1.5 text-muted hover:bg-elevated hover:text-ink disabled:opacity-50"
                          title={t('sources.fetchOneTitle')}
                        >
                          <Play className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => requireAdmin(() => deleteSourceMutation.mutate(src.id))}
                          className="rounded-lg border border-line bg-canvas p-1.5 text-muted hover:bg-elevated hover:text-sem-red"
                          title={t('sources.deleteSourceTitle')}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  )}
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
              t('sources.opmlImportedNotice', {
                imported: res.importedCount,
                skipped: res.skippedCount,
              })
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
  const { locale, t } = useI18n();
  const [defaultPackCode, setDefaultPackCode] = useState('ai_engineering');
  const [opmlXml, setOpmlXml] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [result, setResult] = useState<OpmlImportResponse | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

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
        setFileError(t('sources.opmlReadTextError'));
      }
    };
    reader.onerror = () => {
      setFileError(t('sources.opmlReadFileError'));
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-card border border-line bg-surface p-5"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t('sources.opmlModalTitle')}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Upload className="h-4 w-4 text-ink" />
            <h2 className="text-base font-bold tracking-tight text-ink">
              {t('sources.opmlModalTitle')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-line text-muted hover:bg-elevated hover:text-ink"
            aria-label={t('common.close')}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <p className="mt-1.5 text-xs leading-relaxed text-muted">
          {t('sources.opmlModalDescBefore')}
          <code className="rounded bg-elevated px-1 py-0.5 font-mono text-ink">.opml</code>
          {t('sources.opmlModalDescMid')}
          <code className="rounded bg-elevated px-1 py-0.5 font-mono text-ink">.xml</code>
          {t('sources.opmlModalDescAfter')}
        </p>

        {result ? (
          <div className="mt-4 space-y-3">
            <div className="rounded-lg border border-line bg-elevated p-4 text-xs">
              <p className="font-semibold text-ink">
                {t('sources.opmlResultSummary', {
                  imported: result.importedCount,
                  skipped: result.skippedCount,
                })}
              </p>
              {result.sources.length > 0 && (
                <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-muted">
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
                className="rounded-lg bg-selected px-4 py-1.5 text-xs font-medium text-selected-ink hover:opacity-90"
              >
                {t('common.done')}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-muted">
                {t('sources.opmlTargetPack')}
              </label>
              <select
                value={defaultPackCode}
                onChange={(e) => setDefaultPackCode(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-line bg-canvas px-2.5 py-2 text-sm text-ink outline-none focus:border-ink"
              >
                {STARTER_PACKS.map((p) => (
                  <option key={p.code} value={p.code}>
                    {getPackLabel(p.code, locale)} ({p.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-muted">
                {t('sources.opmlUploadLabel')}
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
                className="mt-1.5 flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-line bg-canvas px-4 py-4 text-xs text-muted transition-colors hover:border-ink hover:text-ink"
              >
                <FileUp className="h-4 w-4 text-ink" />
                <span>
                  {fileName
                    ? t('sources.opmlLoadedFile', {
                        fileName,
                        count: opmlXml.length.toLocaleString(),
                      })
                    : t('sources.opmlChooseFile')}
                </span>
              </button>
              {fileError && <p className="mt-1 text-xs text-sem-red">{fileError}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-muted">
                {t('sources.opmlPasteLabel')}
              </label>
              <textarea
                rows={6}
                required
                value={opmlXml}
                onChange={(e) => setOpmlXml(e.target.value)}
                placeholder={'<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <body>\n    <outline text="Blog" xmlUrl="https://example.dev/feed.xml" />\n  </body>\n</opml>'}
                className="mt-1.5 w-full rounded-lg border border-line bg-canvas p-2.5 font-mono text-[11px] leading-relaxed text-ink outline-none focus:border-ink"
              />
            </div>

            {mutation.error && (
              <p className="text-xs text-sem-red">
                {mutation.error instanceof Error
                  ? mutation.error.message
                  : t('sources.opmlImportFailed')}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-line bg-surface px-3.5 py-1.5 text-xs font-medium text-muted hover:bg-elevated hover:text-ink"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={mutation.isPending || !opmlXml.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-selected px-4 py-1.5 text-xs font-medium text-selected-ink hover:opacity-90 disabled:opacity-50"
              >
                {mutation.isPending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>{t('sources.opmlImporting')}</span>
                  </>
                ) : (
                  t('sources.opmlImportBtn')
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
  const { locale, t } = useI18n();
  const [packCode, setPackCode] = useState('ai_agent');
  const [sourceType, setSourceType] = useState('rss');
  const [name, setName] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [fetchIntervalMin, setFetchIntervalMin] = useState(60);
  const queryClient = useQueryClient();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-card border border-line bg-surface p-5"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t('sources.addModalTitle')}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold tracking-tight text-ink">
            {t('sources.addModalTitle')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-line text-muted hover:bg-elevated hover:text-ink"
            aria-label={t('common.close')}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-muted">
                {t('sources.starterPackLabel')}
              </label>
              <select
                value={packCode}
                onChange={(e) => setPackCode(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-line bg-canvas px-2.5 py-2 text-sm text-ink outline-none focus:border-ink"
              >
                {STARTER_PACKS.map((p) => (
                  <option key={p.code} value={p.code}>
                    {getPackShortLabel(p.code, locale)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-muted">
                {t('sources.sourceTypeLabel')}
              </label>
              <select
                value={sourceType}
                onChange={(e) => setSourceType(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-line bg-canvas px-2.5 py-2 text-sm text-ink outline-none focus:border-ink"
              >
                <option value="rss">{t('sources.type.rss')}</option>
                <option value="hf_papers">{t('sources.type.hf_papers')}</option>
                <option value="web_index">{t('sources.type.web_index')}</option>
                <option value="github_release">{t('sources.type.github_release')}</option>
                <option value="github_search">{t('sources.type.github_search')}</option>
                <option value="hn">{t('sources.type.hn')}</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-muted">
              {t('sources.displayNameLabel')}
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('sources.displayNamePlaceholder')}
              className="mt-1.5 w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none focus:border-ink"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-muted">
              {t('sources.endpointLabel')}
            </label>
            <input
              type="text"
              required
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
              placeholder={
                sourceType === 'rss'
                  ? 'https://example.dev/feed.xml'
                  : sourceType === 'hf_papers'
                    ? 'https://huggingface.co/api/daily_papers'
                    : sourceType === 'web_index'
                      ? 'https://www.anthropic.com/engineering'
                      : sourceType === 'github_release'
                        ? 'owner/repo'
                        : sourceType === 'hn'
                          ? 'agentic coding'
                          : 'topic:agent-skills stars:>=10'
              }
              className="mt-1.5 w-full rounded-lg border border-line bg-canvas px-3 py-2 font-mono text-xs text-ink outline-none focus:border-ink"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-muted">
              {t('sources.fetchIntervalLabel')}
            </label>
            <input
              type="number"
              min={15}
              max={1440}
              value={fetchIntervalMin}
              onChange={(e) => setFetchIntervalMin(Number(e.target.value))}
              className="mt-1.5 w-32 rounded-lg border border-line bg-canvas px-3 py-1.5 font-mono text-xs tabular-nums text-ink outline-none focus:border-ink"
            />
          </div>

          {mutation.error && (
            <p className="text-xs text-sem-red">
              {mutation.error instanceof Error
                ? mutation.error.message
                : t('sources.createFailed')}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-line bg-surface px-3.5 py-1.5 text-xs font-medium text-muted hover:bg-elevated hover:text-ink"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={mutation.isPending}
              className="rounded-lg bg-selected px-4 py-1.5 text-xs font-medium text-selected-ink hover:opacity-90 disabled:opacity-50"
            >
              {mutation.isPending ? t('sources.adding') : t('sources.createBtn')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
