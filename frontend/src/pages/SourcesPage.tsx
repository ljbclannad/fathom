import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowRight,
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
} from 'lucide-react';
import { api, API_BASE, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { copyTextToClipboard } from '../lib/clipboard';
import { useI18n } from '../lib/i18n';
import {
  buildCuratedRssUrl,
  DEFAULT_RSS_MIN_SCORE,
  localeToRssLang,
  MAX_RSS_QUERY_LENGTH,
  normalizeRssQuery,
  type RssLang,
} from '../lib/rss';
import { usePageMeta } from '../lib/usePageMeta';
import {
  formatDateTime,
  formatRelativeDate,
  formatShortDate,
  getPackDescription,
  getPackLabel,
  getPackShortLabel,
  STARTER_PACKS,
} from '../lib/packs';
import { cn } from '../lib/utils';
import type {
  FeedProbeResult,
  FetchRunSummary,
  OpmlImportResponse,
  ReanalyzeBatchResponse,
  SourceItem,
} from '../types';
import {
  Badge,
  Button,
  buttonVariants,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Separator,
  Skeleton,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
  Textarea,
} from '../components/ui';

const SELECT_CLASS =
  'flex h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30';

export function SourcesPage() {
  const navigate = useNavigate();
  const { isAdmin, requireAdmin } = useAuth();
  const { locale, t } = useI18n();
  usePageMeta({
    title:
      locale === 'zh-CN'
        ? '信源目录与精选 RSS — Fathom'
        : 'Signal Sources & Curated RSS — Fathom',
    description:
      locale === 'zh-CN'
        ? '浏览 50+ AI 实验室、GitHub、HN 与独立工程博客信源目录，一键订阅 Fathom 精选去水 RSS。'
        : 'Explore 50+ tracked AI lab, GitHub, Hacker News, and engineering blog sources and subscribe via curated RSS.',
    canonicalPath: '/sources',
  });
  const queryClient = useQueryClient();
  const [addOpen, setAddOpen] = useState(false);
  const [opmlOpen, setOpmlOpen] = useState(false);
  const [packFilter, setPackFilter] = useState('all');
  const [lastRun, setLastRun] = useState<FetchRunSummary | null>(null);
  const [reanalyzeResult, setReanalyzeResult] = useState<ReanalyzeBatchResponse | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rssCopied, setRssCopied] = useState(false);
  const rssCopyTimerRef = useRef<number | null>(null);

  // Custom Keyword RSS Builder state
  const [rssKeyword, setRssKeyword] = useState('');
  const [rssMinScore, setRssMinScore] = useState<number>(DEFAULT_RSS_MIN_SCORE);
  const [rssLang, setRssLang] = useState<RssLang>(() => localeToRssLang(locale));
  const [builderCopied, setBuilderCopied] = useState(false);
  const builderCopyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setRssLang(localeToRssLang(locale));
  }, [locale]);

  useEffect(() => {
    return () => {
      if (rssCopyTimerRef.current !== null) {
        window.clearTimeout(rssCopyTimerRef.current);
      }
      if (builderCopyTimerRef.current !== null) {
        window.clearTimeout(builderCopyTimerRef.current);
      }
    };
  }, []);

  const customRssUrl = useMemo(
    () =>
      buildCuratedRssUrl({
        apiBase: API_BASE,
        lang: rssLang,
        pack: packFilter,
        q: rssKeyword,
        minScore: rssMinScore,
      }),
    [rssLang, packFilter, rssKeyword, rssMinScore],
  );

  const hasCustomBuilderOptions =
    packFilter !== 'all' ||
    Boolean(normalizeRssQuery(rssKeyword)) ||
    rssMinScore !== DEFAULT_RSS_MIN_SCORE ||
    rssLang !== 'zh';

  const handleCopyCuratedRss = async () => {
    const hasPackScope = packFilter !== 'all';
    const url = buildCuratedRssUrl({
      apiBase: API_BASE,
      lang: localeToRssLang(locale),
      pack: packFilter,
    });
    const ok = await copyTextToClipboard(url);
    if (!ok) return;
    setRssCopied(true);
    setNotice(t(hasPackScope ? 'rss.customCopiedNotice' : 'rss.curatedCopiedNotice', { url }));
    if (rssCopyTimerRef.current !== null) {
      window.clearTimeout(rssCopyTimerRef.current);
    }
    rssCopyTimerRef.current = window.setTimeout(() => {
      setRssCopied(false);
      rssCopyTimerRef.current = null;
    }, 2000);
  };

  const handleCopyCustomBuilderRss = async () => {
    const ok = await copyTextToClipboard(customRssUrl);
    if (!ok) return;
    setBuilderCopied(true);
    setNotice(
      t(hasCustomBuilderOptions ? 'rss.customCopiedNotice' : 'rss.curatedCopiedNotice', {
        url: customRssUrl,
      }),
    );
    if (builderCopyTimerRef.current !== null) {
      window.clearTimeout(builderCopyTimerRef.current);
    }
    builderCopyTimerRef.current = window.setTimeout(() => {
      setBuilderCopied(false);
      builderCopyTimerRef.current = null;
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
    staleTime: 5 * 60 * 1000,
  });

  const { data: sources = [], isLoading } = useQuery({
    queryKey: ['sources', packFilter],
    queryFn: () => api.listSources(packFilter),
    staleTime: 5 * 60 * 1000,
  });

  const health = useQuery({
    queryKey: ['sources', 'tasks'],
    queryFn: api.getHealth,
    enabled: isAdmin,
    refetchInterval: 60_000,
  });
  const tasks = health.data?.tasks;
  const hourly = tasks?.find(row => row.task === 'hourly');
  const schedule = health.data?.schedule;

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
    onError: () => {
      setLastRun(null);
      setNotice(t('sources.fetchFailed'));
    },
    onSuccess: (summary) => {
      setNotice(null);
      setLastRun(summary);
      invalidateAll();
      void queryClient.invalidateQueries({ queryKey: ['items'] });
    },
  });

  const fetchOneMutation = useMutation({
    mutationFn: (id: number) => api.fetchSource(id),
    onError: () => {
      setLastRun(null);
      setNotice(t('sources.fetchFailed'));
    },
    onSuccess: (summary) => {
      setNotice(null);
      setLastRun(summary);
      invalidateAll();
      void queryClient.invalidateQueries({ queryKey: ['items'] });
    },
  });

  const reanalyzeBatchMutation = useMutation({
    mutationFn: () => api.reanalyzeBatch({ limit: 15, onlyMissingBilingual: true }),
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
          <h2 className="text-xl font-bold tracking-tight text-foreground">{t('sources.title')}</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground sm:text-sm">
            {isAdmin ? t('sources.subtitle') : t('sources.subtitleVisitor')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleCopyCuratedRss()}
            title={t('rss.curatedTitle')}
            className={cn(
              'min-h-[36px] md:min-h-0',
              rssCopied &&
                'border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-700 hover:bg-emerald-500/[0.12] hover:text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-400',
            )}
          >
            {rssCopied ? (
              <Check className="size-3.5" />
            ) : (
              <Rss className="size-3.5 text-muted-foreground" />
            )}
            <span>
              {rssCopied
                ? packFilter !== 'all'
                  ? t('rss.customCopied')
                  : t('rss.curatedCopied')
                : t('rss.curatedBtn')}
            </span>
          </Button>

          <a
            href={api.opmlExportUrl()}
            download="fathom-feeds.opml"
            className={cn(
              buttonVariants({ variant: 'outline', size: 'sm' }),
              'min-h-[36px] md:min-h-0',
            )}
          >
            <Download className="size-3.5" />
            <span>{t('sources.exportOpml')}</span>
          </a>

          {isAdmin && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => requireAdmin(() => setOpmlOpen(true))}
                className="min-h-[36px] md:min-h-0"
              >
                <Upload className="size-3.5" />
                <span>{t('sources.importOpml')}</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => requireAdmin(() => setAddOpen(true))}
                className="min-h-[36px] md:min-h-0"
              >
                <Plus className="size-3.5" />
                <span>{t('sources.addManual')}</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => requireAdmin(() => reanalyzeBatchMutation.mutate())}
                disabled={reanalyzeBatchMutation.isPending}
                title={t('admin.reanalyzeBatchTitle')}
                className="min-h-[36px] md:min-h-0"
              >
                {reanalyzeBatchMutation.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Languages className="size-3.5 text-muted-foreground" />
                )}
                <span>
                  {reanalyzeBatchMutation.isPending
                    ? t('admin.reanalyzeBatchRunning')
                    : t('admin.reanalyzeBatchBtn')}
                </span>
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => requireAdmin(() => cleanupMutation.mutate())}
                disabled={cleanupMutation.isPending}
                title={t('sources.cleanupTitle')}
                className="min-h-[36px] text-muted-foreground hover:text-foreground md:min-h-0"
              >
                {cleanupMutation.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Eraser className="size-3.5" />
                )}
                <span>
                  {cleanupMutation.isPending
                    ? t('sources.cleanupRunning')
                    : t('sources.cleanupBtn')}
                </span>
              </Button>

              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={() => requireAdmin(() => fetchNowMutation.mutate())}
                disabled={fetchNowMutation.isPending}
                className="min-h-[36px] px-3.5 md:min-h-0"
              >
                <RefreshCw
                  className={cn('size-3.5', fetchNowMutation.isPending && 'animate-spin')}
                />
                <span>
                  {fetchNowMutation.isPending ? t('sources.fetching') : t('sources.fetchNow')}
                </span>
              </Button>
            </>
          )}
        </div>
      </div>

      {isAdmin && (
        <section className="space-y-2 rounded-lg border border-border px-4 py-3 text-xs">
          {schedule && (
            <p className="leading-relaxed text-muted-foreground">
              {t('sources.schedule', schedule)}
            </p>
          )}
          {health.isError || (!health.isPending && !tasks) ? (
            <p role="alert" className="text-destructive">{t('sources.taskUnavailable')}</p>
          ) : (
            <>
              {(['hourly', 'models'] as const).map(task => (
                tasks && !tasks.some(row => row.task === task) && (
                  <p key={task}>{t(`sources.task.${task}`)} · {t('sources.taskUnknown')}</p>
                )
              ))}
              {tasks?.map(row => {
                if (row.status === 'ok' && row.task !== 'hourly' && row.task !== 'models') return null;
                // 仅合并同一轮同状态的告警，手动抓取和租约过期独立展示。
                if (row.task === 'fetch' && row.runId && row.runId === hourly?.runId &&
                    row.status === hourly.status && row.issue === hourly.issue) {
                  return null;
                }
                const external = row.task === 'indexNow' && row.status === 'partial';
                const sourceWarning = row.status === 'partial' && row.issue === 'source';
                const alert = row.status !== 'ok' && row.status !== 'running' && !external && !sourceWarning;
                let label = t(`sources.state.${row.status}`);
                if (sourceWarning) label = t('sources.singleSource');
                if (row.issue === 'queue' && row.status === 'error') label = t('sources.indexQueueError');
                if (external) {
                  label = row.issue === 'history'
                    ? t('sources.indexHistory')
                    : t('sources.indexPending', { count: row.failures });
                }
                return (
                  <div
                    key={row.task}
                    role={alert ? 'alert' : 'status'}
                    className={cn('flex flex-wrap items-center gap-x-3 gap-y-1',
                      alert && 'text-destructive', (external || sourceWarning) && 'text-amber-700 dark:text-amber-400')}
                  >
                    <span className="font-medium">
                      {t(`sources.task.${row.task}`)} · {label}
                    </span>
                    {external && row.issue?.startsWith('HTTP ') && <span>{row.issue}</span>}
                    {external && row.issue === 'timeout' && <span>{t('sources.indexTimeout')}</span>}
                    {external && row.issue === 'network' && <span>{t('sources.indexNetwork')}</span>}
                    {external && row.retryAt && <span>{t('sources.indexRetry', { time: formatDateTime(row.retryAt, locale) })}</span>}
                    {external && !!row.exhausted && <span>{t('sources.indexExhausted', { count: row.exhausted })}</span>}
                    <span>{formatDateTime(row.updatedAt, locale)}</span>
                    {(alert || external || sourceWarning) && (
                      <span>{row.lastSuccessAt
                        ? t('sources.taskSuccess', { time: formatDateTime(row.lastSuccessAt, locale) })
                        : t('sources.neverFetched')}</span>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </section>
      )}

      {/* Notices */}
      {notice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/50 px-4 py-2.5 text-xs text-foreground"
        >
          <span className="font-medium">{notice}</span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => setNotice(null)}
            className="h-6 px-2 text-muted-foreground hover:text-foreground"
          >
            {t('common.dismiss')}
          </Button>
        </div>
      )}

      {lastRun && (
        <div
          role={lastRun.errors.length ? 'alert' : 'status'}
          className="rounded-lg border border-border bg-muted/50 p-4 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-foreground">
              {lastRun.status === 'error'
                ? t('sources.fetchFailed')
                : lastRun.errors.length
                  ? t('sources.fetchPartial', { count: lastRun.errors.length })
                  : lastRun.alreadyRunning
                    ? t('sources.fetchAlreadyRunning')
                    : t('sources.fetchComplete', {
                        sources: lastRun.sourcesProcessed,
                        discovered: lastRun.itemsDiscovered,
                        analyzed: lastRun.itemsAnalyzed,
                      })}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setLastRun(null)}
              className="h-6 px-2 text-muted-foreground hover:text-foreground"
            >
              {t('common.dismiss')}
            </Button>
          </div>
          {lastRun.errors.length > 0 && (
            <ul className="mt-2 list-disc pl-4 text-destructive">
              {lastRun.errors.slice(0, 4).map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {reanalyzeResult && (
        <div className="rounded-lg border border-border bg-muted/50 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-foreground">
              {(() => {
                const remaining =
                  reanalyzeResult.remainingMissingBilingual ?? reanalyzeResult.remaining;
                if (reanalyzeResult.updated === 0 && remaining === 0) {
                  return t('admin.reanalyzeBatchEmpty');
                }
                if (remaining > 0) {
                  return t('admin.reanalyzeBatchProgress', {
                    updated: reanalyzeResult.updated,
                    remaining,
                  });
                }
                return t('admin.reanalyzeBatchDone', { updated: reanalyzeResult.updated });
              })()}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setReanalyzeResult(null)}
              className="h-6 px-2 text-muted-foreground hover:text-foreground"
            >
              {t('common.dismiss')}
            </Button>
          </div>
          {reanalyzeResult.errors.length > 0 && (
            <ul className="mt-2 list-disc pl-4 text-destructive">
              {reanalyzeResult.errors.slice(0, 4).map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Smart Auto-Probe RSS Discovery Panel (Admin only) */}
      {isAdmin && (
        <Card className="gap-3 py-5 shadow-xs">
          <CardHeader className="block px-5">
            <div className="flex items-center gap-2">
              <Radar className="size-4 text-foreground" />
              <CardTitle className="text-sm font-semibold tracking-tight text-foreground">
                {t('sources.probeTitle')}
              </CardTitle>
            </div>
            <CardDescription className="mt-1 text-xs leading-relaxed">
              {t('sources.probeDescBefore')}
              <code className="rounded-sm bg-muted px-1 py-0.5 font-mono text-foreground">
                https://simonwillison.net
              </code>
              {t('sources.probeDescAfter')}
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-3 px-5">
            <form onSubmit={handleProbeSubmit} className="flex flex-col gap-2.5 sm:flex-row">
              <Input
                type="url"
                required
                value={probeUrl}
                onChange={(e) => setProbeUrl(e.target.value)}
                placeholder={t('sources.probePlaceholder')}
                className="min-w-0 flex-1 bg-background"
              />
              <Button
                type="submit"
                variant="default"
                size="default"
                disabled={probeMutation.isPending || !probeUrl.trim()}
                className="h-9 shrink-0 px-4 text-xs"
              >
                {probeMutation.isPending ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" />
                    <span>{t('sources.probing')}</span>
                  </>
                ) : (
                  <>
                    <Rss className="size-3.5" />
                    <span>{t('sources.probeBtn')}</span>
                  </>
                )}
              </Button>
            </form>

            {probeError && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                <AlertCircle className="size-4 shrink-0" />
                <span>{probeError}</span>
              </div>
            )}

            {/* Discovered Feed Preview Card */}
            {probeResult && (
              <div className="rounded-lg border border-border bg-muted/40 p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className="bg-background font-mono text-[11px]">
                        {probeResult.feedType || 'RSS'}
                      </Badge>
                      <span
                        className="truncate font-mono text-xs text-muted-foreground"
                        title={probeResult.feedUrl}
                      >
                        {probeResult.feedUrl}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 pt-0.5 sm:grid-cols-12">
                      <div className="space-y-1 sm:col-span-7">
                        <label className="block text-xs font-medium text-muted-foreground">
                          {t('sources.feedNameLabel')}
                        </label>
                        <Input
                          type="text"
                          value={probeTitle}
                          onChange={(e) => setProbeTitle(e.target.value)}
                          className="h-8 bg-background text-sm font-medium"
                        />
                      </div>
                      <div className="space-y-1 sm:col-span-5">
                        <label className="block text-xs font-medium text-muted-foreground">
                          {t('sources.starterPackLabel')}
                        </label>
                        <select
                          value={probePackCode}
                          onChange={(e) => setProbePackCode(e.target.value)}
                          className={cn(SELECT_CLASS, 'h-8')}
                        >
                          {STARTER_PACKS.map((p) => (
                            <option
                              key={p.code}
                              value={p.code}
                              className="bg-popover text-popover-foreground"
                            >
                              {getPackLabel(p.code, locale)}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2 sm:pt-6">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setProbeResult(null);
                        setProbeError(null);
                      }}
                    >
                      {t('common.cancel')}
                    </Button>
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      onClick={() => requireAdmin(() => subscribeProbedMutation.mutate())}
                      disabled={subscribeProbedMutation.isPending}
                    >
                      <Plus className="size-3.5" />
                      <span>
                        {subscribeProbedMutation.isPending
                          ? t('sources.subscribing')
                          : t('sources.subscribe')}
                      </span>
                    </Button>
                  </div>
                </div>

                {probeResult.previewItems?.length > 0 && (
                  <div className="mt-4 space-y-2 border-t border-border pt-3">
                    <div className="text-xs font-semibold text-muted-foreground">
                      {t('sources.previewHeading')}
                    </div>
                    <ul className="divide-y divide-border rounded-md border border-border bg-card">
                      {probeResult.previewItems.slice(0, 3).map((entry, idx) => (
                        <li
                          key={`${entry.url}-${idx}`}
                          className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                        >
                          <a
                            href={entry.url}
                            target="_blank"
                            rel="noreferrer"
                            className="fathom-link flex min-w-0 items-center gap-1.5 font-medium text-foreground"
                          >
                            <span className="truncate">{entry.title}</span>
                            <ExternalLink className="size-3 shrink-0 opacity-60" />
                          </a>
                          {entry.publishedAt && (
                            <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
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
          </CardContent>
        </Card>
      )}

      {/* Custom Keyword & Bilingual Curated RSS Builder */}
      <Card className="gap-3 py-4 shadow-xs" data-testid="custom-rss-builder">
        <CardHeader className="block px-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Rss className="size-4 text-foreground" />
              <CardTitle className="text-sm font-semibold tracking-tight text-foreground">
                {t('rss.builderTitle')}
              </CardTitle>
            </div>
            {packFilter !== 'all' && (
              <Badge variant="secondary" className="h-5 px-2 py-0 text-[11px] font-medium">
                {getPackShortLabel(packFilter, locale)}
              </Badge>
            )}
          </div>
          <CardDescription className="mt-1 text-xs leading-relaxed">
            {t('rss.builderDesc')}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-3 px-5">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
            <div className="space-y-1 sm:col-span-5">
              <label
                htmlFor="rss-builder-keyword"
                className="block text-[11px] font-medium text-muted-foreground"
              >
                {t('rss.builderKeywordLabel')}
              </label>
              <Input
                id="rss-builder-keyword"
                type="text"
                maxLength={MAX_RSS_QUERY_LENGTH}
                value={rssKeyword}
                onChange={(e) => setRssKeyword(e.target.value)}
                placeholder={t('rss.builderKeywordPlaceholder')}
                className="h-8 bg-background text-xs"
              />
            </div>

            <div className="space-y-1 sm:col-span-3">
              <label
                htmlFor="rss-builder-pack"
                className="block text-[11px] font-medium text-muted-foreground"
              >
                {t('rss.builderPackLabel')}
              </label>
              <select
                id="rss-builder-pack"
                value={packFilter}
                onChange={(e) => setPackFilter(e.target.value)}
                className={cn(SELECT_CLASS, 'h-8 text-xs')}
              >
                <option value="all" className="bg-popover text-popover-foreground">
                  {t('sources.allPacks')}
                </option>
                {STARTER_PACKS.map((p) => (
                  <option
                    key={p.code}
                    value={p.code}
                    className="bg-popover text-popover-foreground"
                  >
                    {getPackShortLabel(p.code, locale)}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:col-span-4">
              <div className="space-y-1">
                <label
                  htmlFor="rss-builder-min-score"
                  className="block text-[11px] font-medium text-muted-foreground"
                >
                  {t('rss.builderMinScoreLabel')}
                </label>
                <select
                  id="rss-builder-min-score"
                  value={rssMinScore}
                  onChange={(e) => setRssMinScore(Number(e.target.value))}
                  className={cn(SELECT_CLASS, 'h-8 font-mono text-xs tabular-nums')}
                >
                  {[75, 80, 85].map((score) => (
                    <option
                      key={score}
                      value={score}
                      className="bg-popover text-popover-foreground"
                    >
                      {t('rss.builderMinScoreOption', { score })}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <span className="block text-[11px] font-medium text-muted-foreground">
                  {t('rss.builderLangLabel')}
                </span>
                <div
                  role="group"
                  aria-label={t('rss.builderLangLabel')}
                  className="grid h-8 grid-cols-2 items-center rounded-md border border-input bg-muted/60 p-0.5"
                >
                  {(['zh', 'en'] as const).map((code) => {
                    const active = rssLang === code;
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() => setRssLang(code)}
                        aria-pressed={active}
                        className={cn(
                          'inline-flex h-full items-center justify-center rounded-[5px] text-xs font-medium transition-[color,box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                          active
                            ? 'bg-background text-foreground shadow-xs dark:bg-input/40'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {code === 'zh' ? t('rss.builderLangZh') : t('rss.builderLangEn')}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-2 sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 items-center gap-2 px-1.5">
              <code
                aria-label={t('rss.builderPreviewAria')}
                title={customRssUrl}
                data-testid="custom-rss-preview-url"
                className="min-w-0 flex-1 truncate font-mono text-xs text-foreground"
              >
                {customRssUrl}
              </code>
              <a
                href={customRssUrl}
                target="_blank"
                rel="noreferrer"
                title={t('rss.builderOpenTitle')}
                aria-label={t('rss.builderOpenTitle')}
                className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
              >
                <ExternalLink className="size-3.5" />
              </a>
            </div>
            <Button
              type="button"
              variant={builderCopied ? 'outline' : 'default'}
              size="sm"
              onClick={() => void handleCopyCustomBuilderRss()}
              data-testid="custom-rss-copy-btn"
              className={cn(
                'h-8 shrink-0 px-3 text-xs',
                builderCopied &&
                  'border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-700 hover:bg-emerald-500/[0.12] hover:text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-400',
              )}
            >
              {builderCopied ? <Check className="size-3.5" /> : <Rss className="size-3.5" />}
              <span>
                {builderCopied
                  ? hasCustomBuilderOptions
                    ? t('rss.customCopied')
                    : t('rss.curatedCopied')
                  : t('rss.builderCopyBtn')}
              </span>
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Starter Pack Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {packs.map((pack) => {
          const packHref = `/?pack=${encodeURIComponent(pack.code)}`;
          const packLabel = getPackLabel(pack.code, locale, pack.name);
          return (
            <Card
              key={pack.code}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('a, button, [role="switch"]')) return;
                navigate(packHref);
              }}
              className="group cursor-pointer justify-between gap-4 py-4 shadow-xs transition-colors hover:border-foreground/25 hover:bg-muted/20"
            >
              <div className="space-y-2.5 px-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <CardTitle className="text-sm font-semibold tracking-tight text-foreground">
                      <Link
                        to={packHref}
                        aria-label={t('sources.viewPackSignalsAria', { name: packLabel })}
                        className="fathom-link text-foreground"
                      >
                        {packLabel}
                      </Link>
                    </CardTitle>
                    <p className="mt-1 font-mono text-[11px] text-muted-foreground">{pack.code}</p>
                  </div>
                  {isAdmin ? (
                    <Switch
                      checked={pack.enabled}
                      onCheckedChange={(checked) =>
                        requireAdmin(() =>
                          togglePackMutation.mutate({ code: pack.code, enabled: checked }),
                        )
                      }
                      aria-label={packLabel}
                    />
                  ) : (
                    <Badge
                      variant={pack.enabled ? 'success' : 'secondary'}
                      className="h-5 px-1.5 py-0 text-[11px]"
                    >
                      {pack.enabled ? t('sources.statusActive') : t('sources.statusPaused')}
                    </Badge>
                  )}
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {getPackDescription(pack.code, locale, pack.subtitle)}
                </p>
              </div>

              <CardFooter className="justify-between gap-2 border-t border-border px-4 pt-3 text-xs text-muted-foreground">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono tabular-nums">
                  <span>
                    {t('sources.packSourcesActive', {
                      enabled: pack.enabledSources,
                      total: pack.totalSources,
                    })}
                  </span>
                  <span className="opacity-45" aria-hidden="true">
                    ·
                  </span>
                  <span>{t('sources.packItemsCount', { count: pack.itemCount })}</span>
                </div>
                <Link
                  to={packHref}
                  aria-label={t('sources.viewPackSignalsAria', { name: packLabel })}
                  className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground/80 transition-colors group-hover:text-foreground"
                >
                  <span>{t('sources.viewSignals')}</span>
                  <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" />
                </Link>
              </CardFooter>
            </Card>
          );
        })}
      </div>

      {/* Pack Filter Tabs */}
      <Tabs value={packFilter} onValueChange={setPackFilter}>
        <TabsList className="h-9 max-w-full overflow-x-auto">
          {['all', 'ai_agent', 'ai_engineering', 'oss_design'].map((code) => (
            <TabsTrigger key={code} value={code} className="px-3 text-xs">
              {code === 'all' ? t('sources.allPacks') : getPackShortLabel(code, locale)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {/* Dense Sources Status Table */}
      <Card className="gap-0 overflow-hidden py-0 shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full caption-bottom text-left text-sm">
            <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th className="h-10 px-4 font-medium">{t('sources.colSource')}</th>
                <th className="h-10 px-4 font-medium">{t('sources.colPackType')}</th>
                <th className="h-10 px-4 font-medium">{t('sources.colStatus')}</th>
                <th className="h-10 px-4 font-medium">{t('sources.colLastFetched')}</th>
                <th className="h-10 px-4 text-right font-medium">{t('sources.colActions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading ? (
                [1, 2, 3, 4].map((row) => (
                  <tr key={row}>
                    <td className="px-4 py-3">
                      <Skeleton className="h-4 w-44" />
                      <Skeleton className="mt-1.5 h-3 w-64" />
                    </td>
                    <td className="px-4 py-3">
                      <Skeleton className="h-4 w-20" />
                    </td>
                    <td className="px-4 py-3">
                      <Skeleton className="h-5 w-16" />
                    </td>
                    <td className="px-4 py-3">
                      <Skeleton className="h-4 w-28" />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Skeleton className="ml-auto h-7 w-24" />
                    </td>
                  </tr>
                ))
              ) : sources.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center text-xs text-muted-foreground"
                  >
                    {isAdmin ? t('sources.empty') : t('sources.emptyVisitor')}
                  </td>
                </tr>
              ) : (
                sources.map((src: SourceItem) => (
                  <tr
                    key={src.id}
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest('a, button')) return;
                      navigate(`/?sourceId=${src.id}`);
                    }}
                    className="group cursor-pointer transition-colors hover:bg-muted/40"
                  >
                    <td className="px-4 py-3">
                      <Link
                        to={`/?sourceId=${src.id}`}
                        className="fathom-link font-medium text-foreground"
                      >
                        {src.name}
                      </Link>
                      <div className="mt-0.5 max-w-md truncate font-mono text-[11px] text-muted-foreground">
                        {src.endpoint || t('sources.defaultQuery')}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      <div className="font-medium text-foreground">
                        {getPackShortLabel(src.packCode, locale)}
                      </div>
                      <div className="mt-1">
                        <Badge
                          variant="secondary"
                          className="h-5 border-border/60 px-1.5 py-0 font-mono text-[10px] font-normal text-muted-foreground"
                        >
                          {formatSourceType(src.sourceType)}
                        </Badge>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {src.lastError ? (
                        <Badge
                          variant="destructive"
                          className="max-w-[210px] justify-start font-normal"
                          title={src.lastError}
                        >
                          <AlertCircle className="size-3 shrink-0" />
                          <span className="truncate">{src.lastError}</span>
                        </Badge>
                      ) : src.enabled ? (
                        <Badge variant="success" className="h-5 px-1.5 py-0 text-[11px]">
                          <CheckCircle2 className="size-3" />
                          <span>{t('sources.statusActive')}</span>
                        </Badge>
                      ) : (
                        <Badge
                          variant="secondary"
                          className="h-5 px-1.5 py-0 text-[11px] text-muted-foreground"
                        >
                          {t('sources.statusPaused')}
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums text-muted-foreground">
                      {src.lastFetchedAt
                        ? formatDateTime(src.lastFetchedAt, locale)
                        : t('sources.neverFetched')}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <Link
                          to={`/?sourceId=${src.id}`}
                          aria-label={t('sources.viewSignalsAria', { name: src.name })}
                          className={cn(
                            buttonVariants({ variant: 'outline', size: 'xs' }),
                            'h-7 shrink-0 gap-1 bg-background px-2.5 text-xs text-muted-foreground hover:text-foreground',
                          )}
                        >
                          <span>{t('sources.viewSignals')}</span>
                          <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" />
                        </Link>
                        {isAdmin && (
                          <>
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() =>
                                requireAdmin(() =>
                                  toggleSourceMutation.mutate({ id: src.id, enabled: !src.enabled }),
                                )
                              }
                              className="text-muted-foreground hover:text-foreground"
                            >
                              {src.enabled ? t('common.pause') : t('common.enable')}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon-sm"
                              onClick={() => requireAdmin(() => fetchOneMutation.mutate(src.id))}
                              disabled={fetchOneMutation.isPending}
                              className="size-7 text-muted-foreground hover:text-foreground"
                              title={t('sources.fetchOneTitle')}
                              aria-label={t('sources.fetchOneTitle')}
                            >
                              <Play className="size-3.5" />
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon-sm"
                              onClick={() => requireAdmin(() => deleteSourceMutation.mutate(src.id))}
                              className="size-7 text-muted-foreground hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                              title={t('sources.deleteSourceTitle')}
                              aria-label={t('sources.deleteSourceTitle')}
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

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
              }),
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
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-lg gap-4" closeLabel={t('common.close')}>
        <DialogHeader className="text-left">
          <DialogTitle className="flex items-center gap-2 text-base font-semibold tracking-tight">
            <Upload className="size-4 text-muted-foreground" />
            <span>{t('sources.opmlModalTitle')}</span>
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            {t('sources.opmlModalDescBefore')}
            <code className="rounded-sm border border-border bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
              .opml
            </code>
            {t('sources.opmlModalDescMid')}
            <code className="rounded-sm border border-border bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
              .xml
            </code>
            {t('sources.opmlModalDescAfter')}
          </DialogDescription>
        </DialogHeader>

        <Separator />

        {result ? (
          <div className="space-y-4">
            <div className="rounded-md border border-border bg-muted/45 p-4 text-xs">
              <p className="font-semibold text-foreground">
                {t('sources.opmlResultSummary', {
                  imported: result.importedCount,
                  skipped: result.skippedCount,
                })}
              </p>
              {result.sources.length > 0 && (
                <ul className="fathom-scroll mt-2 max-h-40 space-y-1 overflow-y-auto text-muted-foreground">
                  {result.sources.map((src) => (
                    <li key={src.id} className="truncate font-mono text-[11px]">
                      + {src.name} ({src.endpoint})
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <DialogFooter>
              <Button type="button" size="sm" onClick={onClose}>
                {t('common.done')}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-foreground">
                {t('sources.opmlTargetPack')}
              </label>
              <select
                value={defaultPackCode}
                onChange={(e) => setDefaultPackCode(e.target.value)}
                className={SELECT_CLASS}
              >
                {STARTER_PACKS.map((p) => (
                  <option
                    key={p.code}
                    value={p.code}
                    className="bg-popover text-popover-foreground"
                  >
                    {getPackLabel(p.code, locale)} ({p.code})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-foreground">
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
                className="flex w-full items-center justify-center gap-2 rounded-md border border-dashed border-border bg-muted/30 px-4 py-4 text-xs text-muted-foreground transition-colors hover:border-foreground/40 hover:bg-muted/60 hover:text-foreground"
              >
                <FileUp className="size-4 text-foreground" />
                <span>
                  {fileName
                    ? t('sources.opmlLoadedFile', {
                        fileName,
                        count: opmlXml.length.toLocaleString(),
                      })
                    : t('sources.opmlChooseFile')}
                </span>
              </button>
              {fileError && <p className="text-xs text-destructive">{fileError}</p>}
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-foreground">
                {t('sources.opmlPasteLabel')}
              </label>
              <Textarea
                rows={6}
                required
                value={opmlXml}
                onChange={(e) => setOpmlXml(e.target.value)}
                placeholder={
                  '<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <body>\n    <outline text="Blog" xmlUrl="https://example.dev/feed.xml" />\n  </body>\n</opml>'
                }
                className="font-mono text-[11px] leading-relaxed"
              />
            </div>

            {mutation.error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  {mutation.error instanceof Error
                    ? mutation.error.message
                    : t('sources.opmlImportFailed')}
                </span>
              </div>
            )}

            <DialogFooter className="pt-1">
              <Button type="button" variant="outline" size="sm" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={mutation.isPending || !opmlXml.trim()}
              >
                {mutation.isPending ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" />
                    <span>{t('sources.opmlImporting')}</span>
                  </>
                ) : (
                  t('sources.opmlImportBtn')
                )}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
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
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-md gap-4" closeLabel={t('common.close')}>
        <DialogHeader className="text-left">
          <DialogTitle className="text-base font-semibold tracking-tight">
            {t('sources.addModalTitle')}
          </DialogTitle>
        </DialogHeader>

        <Separator />

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-foreground">
                {t('sources.starterPackLabel')}
              </label>
              <select
                value={packCode}
                onChange={(e) => setPackCode(e.target.value)}
                className={SELECT_CLASS}
              >
                {STARTER_PACKS.map((p) => (
                  <option
                    key={p.code}
                    value={p.code}
                    className="bg-popover text-popover-foreground"
                  >
                    {getPackShortLabel(p.code, locale)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-foreground">
                {t('sources.sourceTypeLabel')}
              </label>
              <select
                value={sourceType}
                onChange={(e) => setSourceType(e.target.value)}
                className={SELECT_CLASS}
              >
                <option value="rss" className="bg-popover text-popover-foreground">
                  {t('sources.type.rss')}
                </option>
                <option value="hf_papers" className="bg-popover text-popover-foreground">
                  {t('sources.type.hf_papers')}
                </option>
                <option value="web_index" className="bg-popover text-popover-foreground">
                  {t('sources.type.web_index')}
                </option>
                <option value="github_release" className="bg-popover text-popover-foreground">
                  {t('sources.type.github_release')}
                </option>
                <option value="github_search" className="bg-popover text-popover-foreground">
                  {t('sources.type.github_search')}
                </option>
                <option value="hn" className="bg-popover text-popover-foreground">
                  {t('sources.type.hn')}
                </option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-foreground">
              {t('sources.displayNameLabel')}
            </label>
            <Input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('sources.displayNamePlaceholder')}
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-foreground">
              {t('sources.endpointLabel')}
            </label>
            <Input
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
              className="font-mono text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-foreground">
              {t('sources.fetchIntervalLabel')}
            </label>
            <Input
              type="number"
              min={15}
              max={1440}
              value={fetchIntervalMin}
              onChange={(e) => setFetchIntervalMin(Number(e.target.value))}
              className="w-32 font-mono text-xs tabular-nums"
            />
          </div>

          {mutation.error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span>
                {mutation.error instanceof Error
                  ? mutation.error.message
                  : t('sources.createFailed')}
              </span>
            </div>
          )}

          <DialogFooter className="pt-1">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={mutation.isPending}>
              {mutation.isPending ? t('sources.adding') : t('sources.createBtn')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
