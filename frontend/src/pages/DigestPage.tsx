import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertCircle,
  ArrowRight,
  Bell,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  Plus,
  Rss,
  Send,
  Sparkles,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import { api, API_BASE, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { copyTextToClipboard } from '../lib/clipboard';
import { useI18n, type Locale } from '../lib/i18n';
import { buildItemLinkState } from '../lib/navigation';
import { usePageMeta } from '../lib/usePageMeta';
import { formatDateTime, formatRelativeDate, getPackShortLabel } from '../lib/packs';
import { buildCuratedRssUrl, localeToRssLang } from '../lib/rss';
import { formatShortSourceName } from '../lib/signals';
import { cn } from '../lib/utils';
import type {
  DigestItem,
  DigestTopItem,
  WebhookItem,
  WebhookProvider,
  WebhookTestResult,
} from '../types';
import { VerdictBadge } from '../components/Badges';
import { FathomMascot } from '../components/FathomMascot';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Separator,
  Skeleton,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
} from '../components/ui';

const PROVIDER_PLACEHOLDERS: Record<WebhookProvider, string> = {
  feishu: 'https://open.feishu.cn/open-apis/bot/v2/hook/...',
  slack: 'https://hooks.slack.com/services/...',
  discord: 'https://discord.com/api/webhooks/...',
  generic: 'https://example.com/webhooks/fathom',
};

const SELECT_CLASS =
  'flex h-8 w-full min-w-0 rounded-md border border-input bg-background px-2.5 py-1 text-xs text-foreground shadow-xs transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30';

/**
 * Strips the redundant leading `# ...` H1 line (and any immediate `---` rule after the title
 * or leading metadata blockquote) so the digest card renders a single unified localized header.
 */
function stripLeadingDigestHeading(markdown: string): string {
  let text = (markdown || '').replace(/^\uFEFF/, '').trimStart();
  text = text.replace(/^#\s+[^\r\n]+(?:\r?\n)*/, '');
  text = text.replace(/^(?:[-*_]{3,})\s*(?:\r?\n)+/, '');
  text = text.replace(/^((?:>\s*[^\r\n]*(?:\r?\n|$))+)\s*(?:[-*_]{3,})\s*(?:\r?\n)+/, '$1\n');
  return text.trimStart();
}

function getDigestTopItemTitle(top: DigestTopItem, locale: Locale): string {
  if (locale === 'zh-CN') {
    return (top.titleZh || '').trim() || top.title;
  }
  return (top.titleEn || '').trim() || top.title;
}

function DigestScorePill({ score, title }: { score: number; title: string }) {
  const rounded = Math.max(0, Math.min(100, Math.round(score)));
  const tone =
    rounded >= 75
      ? 'bg-emerald-500/10 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300'
      : rounded >= 55
        ? 'bg-amber-500/10 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300'
        : 'bg-muted text-muted-foreground';
  return (
    <span
      title={title}
      className={cn(
        'inline-flex h-6 min-w-[30px] shrink-0 items-center justify-center rounded-md px-1.5 font-mono text-xs font-semibold leading-none tabular-nums',
        tone,
      )}
    >
      {rounded}
    </span>
  );
}

export function DigestPage() {
  const { isAdmin, requireAdmin } = useAuth();
  const { locale, t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const itemLinkState = useMemo(
    () => buildItemLinkState(location.pathname, location.search),
    [location.pathname, location.search],
  );
  usePageMeta({
    title:
      locale === 'zh-CN'
        ? '每日 AI 信号简报 — Fathom'
        : 'Daily AI Signal Digest — Fathom',
    description:
      locale === 'zh-CN'
        ? '每日汇总高分 AI 工程、开源项目与技术动态简报，支持飞书、Slack 与 Discord 推送。'
        : 'Daily curated digest of top-scored AI engineering, open-source releases, and developer signals.',
    canonicalPath: '/digest',
  });
  const queryClient = useQueryClient();

  // Digest generation controls
  const [hours, setHours] = useState<number>(24);
  const [alsoPush, setAlsoPush] = useState<boolean>(false);
  const [selectedDigestId, setSelectedDigestId] = useState<number | null>(null);
  const [digestNotice, setDigestNotice] = useState<string | null>(null);
  const [copiedAction, setCopiedAction] = useState<'md' | 'link' | 'rss' | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Notification channel / webhook state
  const [addWebhookOpen, setAddWebhookOpen] = useState(false);
  const [whName, setWhName] = useState('');
  const [whProvider, setWhProvider] = useState<WebhookProvider>('feishu');
  const [whUrl, setWhUrl] = useState('');
  const [whEnabled, setWhEnabled] = useState(true);
  const [testResults, setTestResults] = useState<Record<number, WebhookTestResult>>({});
  const [testingId, setTestingId] = useState<number | null>(null);

  const getProviderLabel = (provider: WebhookProvider): string => {
    const labels: Record<WebhookProvider, string> = {
      feishu: t('digest.provider.feishu'),
      slack: t('digest.provider.slack'),
      discord: t('digest.provider.discord'),
      generic: t('digest.provider.generic'),
    };
    return labels[provider] ?? labels.generic;
  };

  const {
    data: digests = [],
    isLoading: digestsLoading,
    error: digestsError,
  } = useQuery({
    queryKey: ['digests'],
    queryFn: api.listDigests,
    retry: 1,
  });

  const { data: webhooks = [], isLoading: webhooksLoading } = useQuery({
    queryKey: ['webhooks'],
    queryFn: api.listWebhooks,
    enabled: isAdmin,
    retry: 1,
  });

  // Select latest digest by default when list loads
  useEffect(() => {
    if (digests.length === 0) {
      setSelectedDigestId(null);
      return;
    }
    if (selectedDigestId === null || !digests.some((d) => d.id === selectedDigestId)) {
      setSelectedDigestId(digests[0].id);
    }
  }, [digests, selectedDigestId]);

  const activeDigest: DigestItem | null =
    digests.find((d) => d.id === selectedDigestId) ?? digests[0] ?? null;

  const renderedMarkdown = useMemo(() => {
    if (!activeDigest?.summaryMarkdown) return '';
    return stripLeadingDigestHeading(activeDigest.summaryMarkdown);
  }, [activeDigest]);

  const deepReadItems = useMemo(() => {
    if (!activeDigest?.topItems) return [];
    return activeDigest.topItems.filter(
      (top): top is DigestTopItem => typeof top.itemId === 'number' && top.itemId > 0,
    );
  }, [activeDigest]);

  const triggerCopiedState = (kind: 'md' | 'link' | 'rss', noticeMessage: string) => {
    setCopiedAction(kind);
    setDigestNotice(noticeMessage);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedAction(null);
      copyTimerRef.current = null;
    }, 2000);
  };

  const handleCopyDigestMarkdown = async () => {
    if (!activeDigest?.summaryMarkdown) return;
    const ok = await copyTextToClipboard(activeDigest.summaryMarkdown);
    if (ok) {
      triggerCopiedState('md', t('digest.copiedMarkdownNotice'));
    }
  };

  const handleCopyDigestLink = async () => {
    const origin =
      typeof window !== 'undefined' && window.location.origin
        ? window.location.origin
        : 'https://radar.manbangbang.com';
    const ok = await copyTextToClipboard(`${origin}/digest`);
    if (ok) {
      triggerCopiedState('link', t('digest.copiedLinkNotice'));
    }
  };

  const handleCopyDigestRss = async () => {
    const url = buildCuratedRssUrl({
      apiBase: API_BASE,
      lang: localeToRssLang(locale),
    });
    const ok = await copyTextToClipboard(url);
    if (ok) {
      triggerCopiedState('rss', t('digest.copiedRssNotice'));
    }
  };

  const generateMutation = useMutation({
    mutationFn: () => api.generateDigest({ hours, push: alsoPush }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ['digests'] });
      void queryClient.invalidateQueries({ queryKey: ['webhooks'] });
      setSelectedDigestId(created.id);
      setDigestNotice(
        alsoPush
          ? t('digest.generatedAndPushed', { title: created.title })
          : t('digest.generatedOnly', { title: created.title }),
      );
    },
  });

  const saveWebhookMutation = useMutation({
    mutationFn: (payload: {
      id?: number;
      name: string;
      provider: WebhookProvider;
      webhookUrl: string;
      enabled: boolean;
    }) => api.saveWebhook(payload),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: ['webhooks'] });
      if (!variables.id) {
        setWhName('');
        setWhUrl('');
        setWhEnabled(true);
        setAddWebhookOpen(false);
      }
    },
  });

  const deleteWebhookMutation = useMutation({
    mutationFn: (id: number) => api.deleteWebhook(id),
    onSuccess: (_data, id) => {
      void queryClient.invalidateQueries({ queryKey: ['webhooks'] });
      setTestResults((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    },
  });

  const testWebhookMutation = useMutation({
    mutationFn: async (id: number) => {
      setTestingId(id);
      return api.testWebhook(id);
    },
    onSuccess: (res, id) => {
      setTestResults((prev) => ({ ...prev, [id]: res }));
      void queryClient.invalidateQueries({ queryKey: ['webhooks'] });
    },
    onError: (err, id) => {
      setTestResults((prev) => ({
        ...prev,
        [id]: {
          ok: false,
          statusCode: err instanceof ApiError ? err.status : 0,
          message: err instanceof Error ? err.message : t('digest.testPushFail'),
        },
      }));
    },
    onSettled: () => {
      setTestingId(null);
    },
  });

  const handleAddWebhook = (e: React.FormEvent) => {
    e.preventDefault();
    if (!whName.trim() || !whUrl.trim()) return;
    requireAdmin(() => {
      saveWebhookMutation.mutate({
        name: whName.trim(),
        provider: whProvider,
        webhookUrl: whUrl.trim(),
        enabled: whEnabled,
      });
    });
  };

  return (
    <div className="space-y-6">
      {/* Page Header & Admin Digest Generator Toolbar */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground">{t('digest.title')}</h2>
          <p className="mt-1 max-w-[70ch] text-xs leading-relaxed text-muted-foreground sm:text-sm">
            {isAdmin ? t('digest.subtitle') : t('digest.subtitleVisitor')}
          </p>
        </div>

        {/* Admin Toolbar */}
        {isAdmin && (
          <Card className="flex-row flex-wrap items-center gap-3 bg-muted/35 p-2 shadow-xs">
            <Tabs
              value={String(hours)}
              onValueChange={(val) => setHours(val === '168' ? 168 : 24)}
            >
              <TabsList className="h-8" aria-label={t('digest.windowAria')}>
                <TabsTrigger value="24" className="px-2.5 text-xs">
                  {t('digest.window24h')}
                </TabsTrigger>
                <TabsTrigger value="168" className="px-2.5 text-xs">
                  {t('digest.window7d')}
                </TabsTrigger>
              </TabsList>
            </Tabs>

            <label className="inline-flex cursor-pointer items-center gap-2 px-1 text-xs text-muted-foreground hover:text-foreground">
              <Switch checked={alsoPush} onCheckedChange={setAlsoPush} />
              <span>{t('digest.alsoPush')}</span>
            </label>

            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={() => requireAdmin(() => generateMutation.mutate())}
              disabled={generateMutation.isPending}
              className="px-3.5"
            >
              {generateMutation.isPending ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" />
                  <span>{t('digest.generating')}</span>
                </>
              ) : (
                <>
                  <Sparkles className="size-3.5" />
                  <span>{t('digest.generateNow')}</span>
                </>
              )}
            </Button>
          </Card>
        )}
      </div>

      {/* Generation Feedback */}
      {digestNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/50 px-4 py-2.5 text-xs text-foreground"
        >
          <span className="font-medium">{digestNotice}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => setDigestNotice(null)}
            className="size-6 text-muted-foreground hover:text-foreground"
            aria-label={t('common.dismiss')}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      )}

      {generateMutation.error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-xs text-destructive"
        >
          <AlertCircle className="size-4 shrink-0" />
          <span>
            {generateMutation.error instanceof Error
              ? generateMutation.error.message
              : t('digest.generateFailed')}
          </span>
        </div>
      )}

      {/* Main Grid: Digest Viewer + Notifications Panel */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        {/* Left Column: Historical Digests & Editorial Viewer */}
        <section className="min-w-0 space-y-4">
          {digestsLoading ? (
            <div className="space-y-3">
              <div className="flex gap-2">
                <Skeleton className="h-12 w-36 rounded-lg" />
                <Skeleton className="h-12 w-36 rounded-lg" />
              </div>
              <Card className="gap-4 p-6 shadow-xs">
                <div className="flex gap-2">
                  <Skeleton className="h-5 w-24" />
                  <Skeleton className="h-5 w-28" />
                </div>
                <Skeleton className="h-6 w-3/4" />
                <Separator />
                <div className="space-y-2">
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-11/12" />
                  <Skeleton className="h-4 w-4/5" />
                </div>
              </Card>
            </div>
          ) : digestsError ? (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
            >
              {t('digest.loadError')}
            </div>
          ) : digests.length === 0 ? (
            <Card className="gap-0 p-10 text-center shadow-xs">
              <FathomMascot variant="reading" size="md" className="mx-auto" />
              <h2 className="mt-4 text-base font-semibold tracking-tight text-foreground">
                {t('digest.emptyTitle')}
              </h2>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground">
                {t('digest.emptyDesc')}
              </p>
              {isAdmin && (
                <div className="mt-4">
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    onClick={() => requireAdmin(() => generateMutation.mutate())}
                    disabled={generateMutation.isPending}
                    className="px-4"
                  >
                    <Sparkles className="size-3.5" />
                    <span>{t('digest.generateFirst')}</span>
                  </Button>
                </div>
              )}
            </Card>
          ) : (
            <>
              {/* Historical Digest Selector */}
              {digests.length > 1 && (
                <div className="relative">
                  <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-0.5 pr-4">
                    {digests.map((digest) => {
                      const active = activeDigest?.id === digest.id;
                      return (
                        <Button
                          key={digest.id}
                          type="button"
                          variant={active ? 'default' : 'outline'}
                          onClick={() => setSelectedDigestId(digest.id)}
                          className={cn(
                            'h-auto shrink-0 items-center justify-start gap-2 px-2.5 py-1.5 text-left text-xs',
                            !active && 'bg-card text-muted-foreground hover:text-foreground',
                          )}
                        >
                          <Calendar className="size-3.5 shrink-0 opacity-75" />
                          <div className="leading-tight">
                            <div className="font-mono text-[12px] font-semibold tabular-nums">
                              {digest.digestDate}
                            </div>
                            <div className="mt-0.5 text-[10.5px] font-normal opacity-80">
                              {t('digest.historyMeta', {
                                items: digest.itemCount,
                                mustRead: digest.mustReadCount,
                              })}
                            </div>
                          </div>
                        </Button>
                      );
                    })}
                  </div>
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background to-transparent"
                  />
                </div>
              )}

              {/* Active Editorial Digest Card */}
              {activeDigest && (
                <Card className="min-w-0 gap-0 p-5 shadow-xs sm:p-6">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-[22px]">
                        {t('digest.localizedTitle', { date: activeDigest.digestDate })}
                      </h2>

                      <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 font-mono text-xs tabular-nums text-muted-foreground">
                        <span>{t('digest.signalsReviewed', { count: activeDigest.itemCount })}</span>
                        <span className="opacity-40" aria-hidden="true">
                          ·
                        </span>
                        <Badge variant="success" className="h-5 px-1.5 py-0 font-mono text-[11px]">
                          {t('digest.mustReadCount', { count: activeDigest.mustReadCount })}
                        </Badge>
                        <span className="opacity-40" aria-hidden="true">
                          ·
                        </span>
                        <span>
                          {t('digest.generatedAt', {
                            time: formatDateTime(activeDigest.createdAt, locale),
                          })}
                        </span>
                        {activeDigest.pushedAt && (
                          <Badge variant="success" className="h-5 px-1.5 py-0 font-mono text-[11px]">
                            <Bell className="size-3" />
                            {t('digest.pushedAt', {
                              time: formatRelativeDate(activeDigest.pushedAt, locale),
                            })}
                          </Badge>
                        )}
                      </div>
                    </div>

                    {/* Quick Copy Actions (especially useful on mobile & tablet) */}
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => void handleCopyDigestMarkdown()}
                        disabled={!activeDigest.summaryMarkdown}
                        title={t('digest.copyMarkdownTitle')}
                        className={cn(
                          'h-8 gap-1.5 px-2.5 md:h-7',
                          copiedAction === 'md' &&
                            'border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-700 hover:bg-emerald-500/[0.12] hover:text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-400',
                        )}
                      >
                        {copiedAction === 'md' ? (
                          <Check className="size-3.5" />
                        ) : (
                          <Copy className="size-3.5 text-muted-foreground" />
                        )}
                        <span>
                          {copiedAction === 'md' ? t('common.copied') : t('digest.copyMarkdown')}
                        </span>
                      </Button>

                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => void handleCopyDigestLink()}
                        title={t('digest.copyLinkTitle')}
                        className={cn(
                          'h-8 gap-1.5 px-2.5 md:h-7',
                          copiedAction === 'link' &&
                            'border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-700 hover:bg-emerald-500/[0.12] hover:text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-400',
                        )}
                      >
                        {copiedAction === 'link' ? (
                          <Check className="size-3.5" />
                        ) : (
                          <Link2 className="size-3.5 text-muted-foreground" />
                        )}
                        <span>
                          {copiedAction === 'link' ? t('common.copied') : t('digest.copyLink')}
                        </span>
                      </Button>
                    </div>
                  </div>

                  <Separator className="my-5" />

                  {/* Rendered Summary Markdown (stripped of duplicate leading H1) */}
                  <div className="fathom-prose max-w-full overflow-x-auto text-foreground [&>*:first-child]:mt-0">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {renderedMarkdown || t('digest.noSummary')}
                    </ReactMarkdown>
                  </div>

                  {/* In-App Deep Read Cards from digest.topItems */}
                  {deepReadItems.length > 0 && (
                    <div id="digest-deep-read" className="mt-7">
                      <Separator className="mb-5" />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <BookOpen className="size-4 text-foreground" aria-hidden="true" />
                          <h3 className="text-sm font-semibold tracking-tight text-foreground">
                            {t('digest.deepReadHeading')}
                          </h3>
                          <Badge
                            variant="secondary"
                            className="h-5 px-1.5 py-0 font-mono text-[11px] tabular-nums"
                          >
                            {deepReadItems.length}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">{t('digest.deepReadSub')}</p>
                      </div>

                      <ul className="mt-3.5 divide-y divide-border/75 overflow-hidden rounded-xl border border-border/80 bg-muted/20">
                        {deepReadItems.map((top) => {
                          const displayTitle = getDigestTopItemTitle(top, locale);
                          const shortSource = formatShortSourceName(top.sourceName, locale);
                          const externalUrl = top.canonicalUrl || top.url;

                          return (
                            <li
                              key={`${activeDigest.id}-${top.itemId}`}
                              onClick={() => {
                                if (window.getSelection()?.toString()) return;
                                navigate(`/items/${top.itemId}`, { state: itemLinkState });
                              }}
                              className="group cursor-pointer transition-colors hover:bg-accent/45"
                            >
                              <div className="flex flex-col gap-2.5 px-3.5 py-3 sm:flex-row sm:items-start sm:gap-3 sm:px-4">
                                <div className="flex min-w-0 flex-1 items-start gap-3">
                                  <DigestScorePill
                                    score={top.score}
                                    title={t('badge.scoreTitle', { score: Math.round(top.score) })}
                                  />

                                  <div className="min-w-0 flex-1">
                                    <Link
                                      to={`/items/${top.itemId}`}
                                      state={itemLinkState}
                                      onClick={(e) => e.stopPropagation()}
                                      className="fathom-link block text-sm font-semibold leading-snug text-foreground group-hover:text-emerald-700 dark:group-hover:text-emerald-400"
                                    >
                                      {displayTitle}
                                    </Link>

                                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted-foreground">
                                      {shortSource && (
                                        <span
                                          className="truncate font-medium text-foreground/80"
                                          title={top.sourceName || undefined}
                                        >
                                          {shortSource}
                                        </span>
                                      )}
                                      {top.packCode && (
                                        <>
                                          {shortSource && (
                                            <span className="opacity-45" aria-hidden="true">
                                              ·
                                            </span>
                                          )}
                                          <span>{getPackShortLabel(top.packCode, locale)}</span>
                                        </>
                                      )}
                                      {top.verdict && (
                                        <VerdictBadge verdict={top.verdict} />
                                      )}
                                    </div>

                                    {top.oneLiner && (
                                      <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                                        {top.oneLiner}
                                      </p>
                                    )}
                                  </div>
                                </div>

                                <div className="flex shrink-0 items-center justify-end gap-1 pl-10 sm:pl-0 sm:pt-0.5">
                                  <Link
                                    to={`/items/${top.itemId}`}
                                    state={itemLinkState}
                                    onClick={(e) => e.stopPropagation()}
                                    className="inline-flex h-7 items-center rounded-md border border-border/70 bg-background px-2.5 text-xs font-medium text-foreground shadow-2xs transition-colors hover:border-foreground/30 hover:bg-accent"
                                  >
                                    {t('digest.deepReadCue')}
                                  </Link>
                                  {externalUrl && (
                                    <a
                                      href={externalUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      onClick={(e) => e.stopPropagation()}
                                      className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                                      title={t('digest.openOriginalTitle')}
                                      aria-label={`${t('digest.openOriginalTitle')}: ${displayTitle}`}
                                    >
                                      <ExternalLink className="size-3.5" />
                                    </a>
                                  )}
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </Card>
              )}
            </>
          )}
        </section>

        {/* Right Column: Role-Aware — Admin Notifications Panel OR Visitor Digest Actions Toolbox */}
        <aside className="space-y-4">
          {!isAdmin ? (
            <Card className="gap-3 py-5 shadow-xs lg:sticky lg:top-16" data-testid="digest-visitor-toolbox">
              <CardHeader className="block px-5">
                <div className="flex items-center gap-2">
                  <Sparkles className="size-4 text-foreground" aria-hidden="true" />
                  <CardTitle className="text-sm font-semibold tracking-tight text-foreground">
                    {t('digest.toolboxTitle')}
                  </CardTitle>
                </div>
                <CardDescription className="mt-1.5 text-xs leading-relaxed">
                  {t('digest.toolboxDesc')}
                </CardDescription>
              </CardHeader>

              <CardContent className="space-y-2.5 px-5">
                <button
                  type="button"
                  onClick={() => void handleCopyDigestMarkdown()}
                  disabled={!activeDigest?.summaryMarkdown}
                  className={cn(
                    'flex w-full items-start gap-3 rounded-lg border border-border bg-muted/30 p-3 text-left transition-colors hover:border-foreground/25 hover:bg-muted/55 disabled:pointer-events-none disabled:opacity-50',
                    copiedAction === 'md' &&
                      'border-emerald-500/35 bg-emerald-500/[0.08] dark:border-emerald-400/35 dark:bg-emerald-400/10',
                  )}
                >
                  <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-background text-foreground">
                    {copiedAction === 'md' ? (
                      <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-foreground">
                      {copiedAction === 'md' ? t('common.copied') : t('digest.toolboxCopyMd')}
                    </div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                      {t('digest.toolboxCopyMdHint')}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => void handleCopyDigestLink()}
                  className={cn(
                    'flex w-full items-start gap-3 rounded-lg border border-border bg-muted/30 p-3 text-left transition-colors hover:border-foreground/25 hover:bg-muted/55',
                    copiedAction === 'link' &&
                      'border-emerald-500/35 bg-emerald-500/[0.08] dark:border-emerald-400/35 dark:bg-emerald-400/10',
                  )}
                >
                  <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-background text-foreground">
                    {copiedAction === 'link' ? (
                      <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Link2 className="size-3.5" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-foreground">
                      {copiedAction === 'link' ? t('common.copied') : t('digest.toolboxCopyLink')}
                    </div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                      {t('digest.toolboxCopyLinkHint')}
                    </p>
                  </div>
                </button>

                <div className="rounded-lg border border-border bg-muted/30 p-3">
                  <button
                    type="button"
                    onClick={() => void handleCopyDigestRss()}
                    className="flex w-full items-start gap-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  >
                    <span
                      className={cn(
                        'mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-background text-foreground',
                        copiedAction === 'rss' &&
                          'border-emerald-500/35 text-emerald-600 dark:border-emerald-400/35 dark:text-emerald-400',
                      )}
                    >
                      {copiedAction === 'rss' ? (
                        <Check className="size-3.5" />
                      ) : (
                        <Rss className="size-3.5" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-foreground">
                        {copiedAction === 'rss' ? t('rss.curatedCopied') : t('digest.toolboxCopyRss')}
                      </div>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                        {t('digest.toolboxCopyRssHint')}
                      </p>
                    </div>
                  </button>
                  <div className="mt-2.5 border-t border-border/70 pt-2 pl-10">
                    <Link
                      to="/sources"
                      className="inline-flex items-center gap-1 text-[11.5px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <span>{t('digest.toolboxCustomRss')}</span>
                      <ArrowRight className="size-3" />
                    </Link>
                  </div>
                </div>

                <Separator className="my-1" />

                <Link
                  to="/weekly"
                  className="group flex items-center gap-3 rounded-lg border border-border bg-background p-3 transition-colors hover:border-foreground/30 hover:bg-accent/50"
                >
                  <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-muted/50 text-foreground">
                    <Trophy className="size-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-foreground">
                      {t('digest.toolboxWeekly')}
                    </div>
                    <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                      {t('digest.toolboxWeeklyHint')}
                    </p>
                  </div>
                  <ArrowRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
                </Link>
              </CardContent>
            </Card>
          ) : (
          <Card className="gap-3 py-5 shadow-xs">
            <CardHeader className="block px-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Bell className="size-4 text-foreground" />
                  <CardTitle className="text-sm font-semibold tracking-tight text-foreground">
                    {t('digest.webhookTitle')}
                  </CardTitle>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => setAddWebhookOpen((v) => !v)}
                >
                  {addWebhookOpen ? (
                    <>
                      <X className="size-3.5" />
                      <span>{t('common.close')}</span>
                    </>
                  ) : (
                    <>
                      <Plus className="size-3.5" />
                      <span>{t('common.add')}</span>
                    </>
                  )}
                </Button>
              </div>
              <CardDescription className="mt-1.5 text-xs leading-relaxed">
                {t('digest.webhookDesc')}
              </CardDescription>
            </CardHeader>

            <CardContent className="px-5">
                <div className="space-y-3">
                  {/* Add Notification Channel Form */}
                  {addWebhookOpen && (
                    <form
                      onSubmit={handleAddWebhook}
                      className="space-y-3 rounded-md border border-border bg-muted/40 p-3.5"
                    >
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-foreground">
                          {t('digest.webhookNameLabel')}
                        </label>
                        <Input
                          type="text"
                          required
                          value={whName}
                          onChange={(e) => setWhName(e.target.value)}
                          placeholder={t('digest.webhookNamePlaceholder')}
                          className="h-8 bg-background text-xs"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-foreground">
                          {t('digest.webhookProviderLabel')}
                        </label>
                        <select
                          value={whProvider}
                          onChange={(e) => setWhProvider(e.target.value as WebhookProvider)}
                          className={SELECT_CLASS}
                        >
                          <option value="feishu" className="bg-popover text-popover-foreground">
                            {t('digest.provider.feishu')}
                          </option>
                          <option value="slack" className="bg-popover text-popover-foreground">
                            {t('digest.provider.slack')}
                          </option>
                          <option value="discord" className="bg-popover text-popover-foreground">
                            {t('digest.provider.discord')}
                          </option>
                          <option value="generic" className="bg-popover text-popover-foreground">
                            {t('digest.provider.genericOption')}
                          </option>
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-foreground">
                          {t('digest.webhookUrlLabel')}
                        </label>
                        <Input
                          type="url"
                          required
                          value={whUrl}
                          onChange={(e) => setWhUrl(e.target.value)}
                          placeholder={PROVIDER_PLACEHOLDERS[whProvider]}
                          className="h-8 bg-background font-mono text-[11px]"
                        />
                      </div>

                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground hover:text-foreground">
                        <Switch checked={whEnabled} onCheckedChange={setWhEnabled} />
                        <span>{t('digest.webhookEnabledLabel')}</span>
                      </label>

                      {saveWebhookMutation.error && (
                        <p role="alert" className="text-xs text-destructive">
                          {saveWebhookMutation.error instanceof Error
                            ? saveWebhookMutation.error.message
                            : t('digest.webhookSaveFailed')}
                        </p>
                      )}

                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          onClick={() => setAddWebhookOpen(false)}
                        >
                          {t('common.cancel')}
                        </Button>
                        <Button
                          type="submit"
                          variant="default"
                          size="xs"
                          disabled={saveWebhookMutation.isPending}
                          className="px-3"
                        >
                          {saveWebhookMutation.isPending
                            ? t('common.saving')
                            : t('digest.webhookSaveBtn')}
                        </Button>
                      </div>
                    </form>
                  )}

                  {/* Configured Webhooks List */}
                  {webhooksLoading ? (
                    <Skeleton className="h-24 w-full rounded-md" />
                  ) : webhooks.length === 0 ? (
                    <div className="rounded-md border border-dashed border-border bg-muted/25 p-4 text-center text-xs leading-relaxed text-muted-foreground">
                      {t('digest.webhookEmptyBefore')}
                      <strong className="text-foreground">{t('common.add')}</strong>
                      {t('digest.webhookEmptyAfter')}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {webhooks.map((wh: WebhookItem) => {
                        const testRes = testResults[wh.id];
                        const isTesting = testingId === wh.id;

                        return (
                          <div
                            key={wh.id}
                            className="rounded-md border border-border bg-muted/30 p-3.5 text-xs"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Badge
                                    variant="secondary"
                                    className="h-5 border-border/60 px-1.5 py-0 text-[11px]"
                                  >
                                    {getProviderLabel(wh.provider)}
                                  </Badge>
                                  <span className="truncate font-semibold text-foreground">
                                    {wh.name}
                                  </span>
                                </div>
                                <p
                                  className="mt-1 truncate font-mono text-[11px] text-muted-foreground"
                                  title={wh.webhookUrl}
                                >
                                  {wh.webhookUrl}
                                </p>
                              </div>

                              {/* Enable/Disable Switch */}
                              <Switch
                                checked={wh.enabled}
                                onCheckedChange={(checked) =>
                                  saveWebhookMutation.mutate({
                                    id: wh.id,
                                    name: wh.name,
                                    provider: wh.provider,
                                    webhookUrl: wh.webhookUrl,
                                    enabled: checked,
                                  })
                                }
                                title={
                                  wh.enabled
                                    ? t('digest.webhookDisableTitle')
                                    : t('digest.webhookEnableTitle')
                                }
                                aria-label={wh.name}
                              />
                            </div>

                            {/* Last Push Metadata */}
                            {(wh.lastPushedAt || wh.lastError) && (
                              <div className="mt-2.5 border-t border-border pt-2 text-[11px]">
                                {wh.lastError ? (
                                  <p className="flex items-start gap-1 text-destructive">
                                    <AlertCircle className="mt-0.5 size-3 shrink-0" />
                                    <span className="break-words">{wh.lastError}</span>
                                  </p>
                                ) : (
                                  <p className="font-mono tabular-nums text-muted-foreground">
                                    {t('digest.lastPush', {
                                      time: wh.lastPushedAt
                                        ? formatRelativeDate(wh.lastPushedAt, locale) ||
                                          formatDateTime(wh.lastPushedAt, locale)
                                        : t('common.never'),
                                    })}
                                    {wh.lastStatus ? ` (${wh.lastStatus})` : ''}
                                  </p>
                                )}
                              </div>
                            )}

                            {/* Inline Test Push Feedback */}
                            {testRes && (
                              <div
                                role="status"
                                className={cn(
                                  'mt-2 flex items-start gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px]',
                                  testRes.ok
                                    ? 'border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-400'
                                    : 'border-destructive/30 bg-destructive/10 text-destructive',
                                )}
                              >
                                {testRes.ok ? (
                                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
                                ) : (
                                  <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                                )}
                                <span className="break-words">
                                  {testRes.statusCode > 0 ? `[${testRes.statusCode}] ` : ''}
                                  {testRes.message ||
                                    (testRes.ok ? t('digest.testPushOk') : t('digest.testPushFail'))}
                                </span>
                              </div>
                            )}

                            {/* Action Buttons */}
                            <div className="mt-3 flex items-center justify-between gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                onClick={() => testWebhookMutation.mutate(wh.id)}
                                disabled={isTesting}
                                className="bg-background"
                              >
                                {isTesting ? (
                                  <>
                                    <Loader2 className="size-3 animate-spin" />
                                    <span>{t('digest.sendingTest')}</span>
                                  </>
                                ) : (
                                  <>
                                    <Send className="size-3" />
                                    <span>{t('digest.sendTest')}</span>
                                  </>
                                )}
                              </Button>

                              <Button
                                type="button"
                                variant="outline"
                                size="icon-sm"
                                onClick={() => deleteWebhookMutation.mutate(wh.id)}
                                disabled={deleteWebhookMutation.isPending}
                                className="size-7 bg-background text-muted-foreground hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                                title={t('digest.deleteWebhookTitle')}
                                aria-label={t('digest.deleteWebhookAria', { name: wh.name })}
                              >
                                <Trash2 className="size-3.5" />
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
            </CardContent>
          </Card>
          )}
        </aside>
      </div>
    </div>
  );
}
