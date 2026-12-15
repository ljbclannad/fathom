import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertCircle,
  Bell,
  Calendar,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Lock,
  Plus,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { usePageMeta } from '../lib/usePageMeta';
import { formatDateTime, formatRelativeDate } from '../lib/packs';
import { cn } from '../lib/utils';
import type { DigestItem, WebhookItem, WebhookProvider, WebhookTestResult } from '../types';
import { ScoreDial, VerdictBadge } from '../components/Badges';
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

export function DigestPage() {
  const { isAuthenticated, isAdmin, requireAdmin, openLoginModal } = useAuth();
  const { locale, t } = useI18n();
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
            {t('digest.subtitle')}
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
                <div className="fathom-scroll flex items-center gap-2 overflow-x-auto pb-1">
                  {digests.map((digest) => {
                    const active = activeDigest?.id === digest.id;
                    return (
                      <Button
                        key={digest.id}
                        type="button"
                        variant={active ? 'default' : 'outline'}
                        onClick={() => setSelectedDigestId(digest.id)}
                        className={cn(
                          'h-auto shrink-0 items-center justify-start gap-2.5 px-3 py-2 text-left text-xs',
                          !active && 'bg-card text-muted-foreground hover:text-foreground',
                        )}
                      >
                        <Calendar className="size-3.5 shrink-0 opacity-75" />
                        <div>
                          <div className="font-mono font-semibold tabular-nums">
                            {digest.digestDate}
                          </div>
                          <div className="text-[11px] font-normal opacity-80">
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
              )}

              {/* Active Editorial Digest Card */}
              {activeDigest && (
                <Card className="min-w-0 gap-0 p-5 shadow-xs sm:p-6">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums text-muted-foreground">
                      <Badge variant="outline" className="bg-muted/40 font-mono text-foreground">
                        <Calendar className="size-3" />
                        {activeDigest.digestDate}
                      </Badge>
                      <span>{t('digest.signalsReviewed', { count: activeDigest.itemCount })}</span>
                      <Badge variant="success" className="h-5 px-1.5 py-0 font-mono text-[11px]">
                        {t('digest.mustReadCount', { count: activeDigest.mustReadCount })}
                      </Badge>
                      {activeDigest.pushedAt && (
                        <Badge variant="success" className="h-5 px-1.5 py-0 font-mono text-[11px]">
                          <Bell className="size-3" />
                          {t('digest.pushedAt', {
                            time: formatRelativeDate(activeDigest.pushedAt, locale),
                          })}
                        </Badge>
                      )}
                    </div>

                    <h2 className="mt-3 text-xl font-bold tracking-tight text-foreground">
                      {activeDigest.title}
                    </h2>
                    <p className="mt-1 font-mono text-xs tabular-nums text-muted-foreground">
                      {t('digest.generatedAt', {
                        time: formatDateTime(activeDigest.createdAt, locale),
                      })}
                    </p>
                  </div>

                  <Separator className="my-5" />

                  {/* Rendered Summary Markdown */}
                  <div className="fathom-prose max-w-full overflow-x-auto text-foreground">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {activeDigest.summaryMarkdown || t('digest.noSummary')}
                    </ReactMarkdown>
                  </div>

                  {/* Top Signals Cards */}
                  {activeDigest.topItems && activeDigest.topItems.length > 0 && (
                    <div className="mt-6">
                      <Separator className="mb-5" />
                      <h3 className="text-sm font-semibold tracking-tight text-foreground">
                        {t('digest.topSignalsHeading')}
                      </h3>
                      <div className="mt-3 space-y-2.5">
                        {activeDigest.topItems.map((top) => (
                          <Card
                            key={`${activeDigest.id}-${top.itemId}`}
                            className="flex-row items-start gap-3.5 bg-muted/35 p-3.5 shadow-none transition-colors hover:border-foreground/25"
                          >
                            <ScoreDial score={top.score} />
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <VerdictBadge verdict={top.verdict} />
                                {top.canonicalUrl && (
                                  <a
                                    href={top.canonicalUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
                                    title={t('digest.openOriginalTitle')}
                                  >
                                    <span>{t('digest.sourceLink')}</span>
                                    <ExternalLink className="size-3" />
                                  </a>
                                )}
                              </div>
                              <Link
                                to={`/items/${top.itemId}`}
                                className="fathom-link block text-sm font-semibold leading-snug text-foreground"
                              >
                                {top.title}
                              </Link>
                              {top.oneLiner && (
                                <p className="text-xs leading-relaxed text-muted-foreground">
                                  {top.oneLiner}
                                </p>
                              )}
                            </div>
                          </Card>
                        ))}
                      </div>
                    </div>
                  )}
                </Card>
              )}
            </>
          )}
        </section>

        {/* Right Column: Notifications / Webhook Delivery Panel */}
        <aside className="space-y-4">
          <Card className="gap-3 py-5 shadow-xs">
            <CardHeader className="block px-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Bell className="size-4 text-foreground" />
                  <CardTitle className="text-sm font-semibold tracking-tight text-foreground">
                    {t('digest.webhookTitle')}
                  </CardTitle>
                </div>

                {isAdmin && (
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
                )}
              </div>
              <CardDescription className="mt-1.5 text-xs leading-relaxed">
                {t('digest.webhookDesc')}
              </CardDescription>
            </CardHeader>

            <CardContent className="px-5">
              {!isAdmin ? (
                <div className="rounded-md border border-border bg-muted/45 p-3.5 text-xs">
                  <div className="flex items-start gap-2.5">
                    <Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <div className="space-y-2.5">
                      <p className="leading-relaxed text-muted-foreground">
                        {isAuthenticated
                          ? t('digest.webhookAdminOnlyHint')
                          : t('digest.webhookLoginHint')}
                      </p>
                      {!isAuthenticated && (
                        <Button
                          type="button"
                          variant="default"
                          size="xs"
                          onClick={openLoginModal}
                          className="px-3"
                        >
                          {t('nav.signIn')}
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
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
              )}
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}
