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
import { formatDateTime, formatRelativeDate } from '../lib/packs';
import type { DigestItem, WebhookItem, WebhookProvider, WebhookTestResult } from '../types';
import { ScoreDial, VerdictBadge } from '../components/Badges';
import { FathomMascot } from '../components/FathomMascot';

const PROVIDER_PLACEHOLDERS: Record<WebhookProvider, string> = {
  feishu: 'https://open.feishu.cn/open-apis/bot/v2/hook/...',
  slack: 'https://hooks.slack.com/services/...',
  discord: 'https://discord.com/api/webhooks/...',
  generic: 'https://example.com/webhooks/fathom',
};

export function DigestPage() {
  const { isAuthenticated, isAdmin, requireAdmin, openLoginModal } = useAuth();
  const { locale, t } = useI18n();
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

  const {
    data: webhooks = [],
    isLoading: webhooksLoading,
  } = useQuery({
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
          : t('digest.generatedOnly', { title: created.title })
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
          <h2 className="text-xl font-bold tracking-tight text-ink">{t('digest.title')}</h2>
          <p className="mt-1 max-w-[70ch] text-xs leading-relaxed text-muted sm:text-sm">
            {t('digest.subtitle')}
          </p>
        </div>

        {/* Admin Toolbar */}
        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2.5 rounded-card border border-line bg-rail p-2">
            <div
              className="inline-flex rounded-lg border border-line bg-canvas p-0.5 text-xs font-medium"
              role="group"
              aria-label={t('digest.windowAria')}
            >
              <button
                type="button"
                onClick={() => setHours(24)}
                className={`rounded-md px-2.5 py-1 transition-colors ${
                  hours === 24 ? 'bg-selected text-selected-ink' : 'text-muted hover:text-ink'
                }`}
              >
                {t('digest.window24h')}
              </button>
              <button
                type="button"
                onClick={() => setHours(168)}
                className={`rounded-md px-2.5 py-1 transition-colors ${
                  hours === 168 ? 'bg-selected text-selected-ink' : 'text-muted hover:text-ink'
                }`}
              >
                {t('digest.window7d')}
              </button>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-1.5 px-1 text-xs text-muted hover:text-ink">
              <input
                type="checkbox"
                checked={alsoPush}
                onChange={(e) => setAlsoPush(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-line accent-ink"
              />
              <span>{t('digest.alsoPush')}</span>
            </label>

            <button
              type="button"
              onClick={() => requireAdmin(() => generateMutation.mutate())}
              disabled={generateMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-selected px-3.5 py-1.5 text-xs font-medium text-selected-ink transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {generateMutation.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>{t('digest.generating')}</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{t('digest.generateNow')}</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Generation Feedback */}
      {digestNotice && (
        <div className="flex items-center justify-between gap-2 rounded-card border border-line bg-elevated px-4 py-2.5 text-xs text-ink">
          <span className="font-medium">{digestNotice}</span>
          <button
            type="button"
            onClick={() => setDigestNotice(null)}
            className="text-muted hover:text-ink"
            aria-label={t('common.dismiss')}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {generateMutation.error && (
        <div className="flex items-center gap-2 rounded-card border border-sem-red/30 bg-sem-red/[0.06] px-4 py-2.5 text-xs text-sem-red">
          <AlertCircle className="h-4 w-4 shrink-0" />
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
        <section className="space-y-4">
          {digestsLoading ? (
            <div className="space-y-3">
              <div className="h-12 animate-pulse rounded-card border border-line bg-surface" />
              <div className="h-80 animate-pulse rounded-card border border-line bg-surface" />
            </div>
          ) : digestsError ? (
            <div className="rounded-card border border-sem-red/30 bg-sem-red/[0.06] p-4 text-sm text-sem-red">
              {t('digest.loadError')}
            </div>
          ) : digests.length === 0 ? (
            <div className="rounded-card border border-line bg-surface p-10 text-center">
              <FathomMascot variant="reading" size="md" className="mx-auto" />
              <h2 className="mt-4 text-base font-bold tracking-tight text-ink">
                {t('digest.emptyTitle')}
              </h2>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-muted">
                {t('digest.emptyDesc')}
              </p>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => requireAdmin(() => generateMutation.mutate())}
                  disabled={generateMutation.isPending}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-selected px-4 py-2 text-xs font-medium text-selected-ink hover:opacity-90 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{t('digest.generateFirst')}</span>
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Historical Digest Selector */}
              {digests.length > 1 && (
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {digests.map((digest) => {
                    const active = activeDigest?.id === digest.id;
                    return (
                      <button
                        key={digest.id}
                        type="button"
                        onClick={() => setSelectedDigestId(digest.id)}
                        className={`flex shrink-0 items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                          active
                            ? 'border-selected bg-selected text-selected-ink'
                            : 'border-line bg-surface text-muted hover:bg-elevated hover:text-ink'
                        }`}
                      >
                        <Calendar className="h-3.5 w-3.5 shrink-0 opacity-75" />
                        <div>
                          <div className="font-mono font-semibold tabular-nums">
                            {digest.digestDate}
                          </div>
                          <div className="text-[11px] opacity-80">
                            {t('digest.historyMeta', {
                              items: digest.itemCount,
                              mustRead: digest.mustReadCount,
                            })}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Active Editorial Digest Card */}
              {activeDigest && (
                <article className="rounded-card border border-line bg-surface p-5 sm:p-6">
                  <div className="border-b border-line pb-4">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono text-xs tabular-nums text-muted">
                      <span className="inline-flex items-center gap-1 rounded border border-line bg-elevated px-2 py-0.5 text-ink">
                        <Calendar className="h-3 w-3" />
                        {activeDigest.digestDate}
                      </span>
                      <span>{t('digest.signalsReviewed', { count: activeDigest.itemCount })}</span>
                      <span className="text-sem-green">
                        {t('digest.mustReadCount', { count: activeDigest.mustReadCount })}
                      </span>
                      {activeDigest.pushedAt && (
                        <span className="inline-flex items-center gap-1 text-sem-green">
                          <Bell className="h-3 w-3" />
                          {t('digest.pushedAt', {
                            time: formatRelativeDate(activeDigest.pushedAt, locale),
                          })}
                        </span>
                      )}
                    </div>

                    <h2 className="mt-3 text-xl font-bold tracking-tight text-ink">
                      {activeDigest.title}
                    </h2>
                    <p className="mt-1 font-mono text-xs tabular-nums text-muted">
                      {t('digest.generatedAt', {
                        time: formatDateTime(activeDigest.createdAt, locale),
                      })}
                    </p>
                  </div>

                  {/* Rendered Summary Markdown */}
                  <div className="fathom-prose mt-5 text-ink">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {activeDigest.summaryMarkdown || t('digest.noSummary')}
                    </ReactMarkdown>
                  </div>

                  {/* Top Signals Cards */}
                  {activeDigest.topItems && activeDigest.topItems.length > 0 && (
                    <div className="mt-6 border-t border-line pt-5">
                      <h3 className="text-sm font-bold tracking-tight text-ink">
                        {t('digest.topSignalsHeading')}
                      </h3>
                      <div className="mt-3 space-y-2.5">
                        {activeDigest.topItems.map((top) => (
                          <div
                            key={`${activeDigest.id}-${top.itemId}`}
                            className="flex items-start gap-3.5 rounded-card border border-line bg-rail p-3.5 transition-colors hover:border-ink/25"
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
                                    className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink"
                                    title={t('digest.openOriginalTitle')}
                                  >
                                    <span>{t('digest.sourceLink')}</span>
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                )}
                              </div>
                              <Link
                                to={`/items/${top.itemId}`}
                                className="fathom-link block text-sm font-semibold leading-snug text-ink"
                              >
                                {top.title}
                              </Link>
                              {top.oneLiner && (
                                <p className="text-xs leading-relaxed text-muted">{top.oneLiner}</p>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </article>
              )}
            </>
          )}
        </section>

        {/* Right Column: Notifications / Webhook Delivery Panel */}
        <aside className="space-y-4">
          <div className="rounded-card border border-line bg-surface p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-ink" />
                <h2 className="text-sm font-bold tracking-tight text-ink">
                  {t('digest.webhookTitle')}
                </h2>
              </div>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setAddWebhookOpen((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-line bg-canvas px-2.5 py-1 text-xs font-medium text-ink hover:bg-elevated"
                >
                  {addWebhookOpen ? (
                    <>
                      <X className="h-3.5 w-3.5" />
                      <span>{t('common.close')}</span>
                    </>
                  ) : (
                    <>
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t('common.add')}</span>
                    </>
                  )}
                </button>
              )}
            </div>

            <p className="mt-1.5 text-xs leading-relaxed text-muted">{t('digest.webhookDesc')}</p>

            {!isAdmin ? (
              <div className="mt-4 rounded-lg border border-line bg-elevated p-3.5 text-xs">
                <div className="flex items-start gap-2.5">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
                  <div className="space-y-2.5">
                    <p className="leading-relaxed text-muted">
                      {isAuthenticated
                        ? t('digest.webhookAdminOnlyHint')
                        : t('digest.webhookLoginHint')}
                    </p>
                    {!isAuthenticated && (
                      <button
                        type="button"
                        onClick={openLoginModal}
                        className="inline-flex items-center rounded-lg bg-selected px-3 py-1.5 text-xs font-medium text-selected-ink hover:opacity-90"
                      >
                        {t('nav.signIn')}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                {/* Add Notification Channel Form */}
                {addWebhookOpen && (
                  <form
                    onSubmit={handleAddWebhook}
                    className="space-y-3 rounded-lg border border-line bg-elevated p-3.5"
                  >
                    <div>
                      <label className="block text-xs font-medium text-muted">
                        {t('digest.webhookNameLabel')}
                      </label>
                      <input
                        type="text"
                        required
                        value={whName}
                        onChange={(e) => setWhName(e.target.value)}
                        placeholder={t('digest.webhookNamePlaceholder')}
                        className="mt-1 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink outline-none focus:border-ink"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-muted">
                        {t('digest.webhookProviderLabel')}
                      </label>
                      <select
                        value={whProvider}
                        onChange={(e) => setWhProvider(e.target.value as WebhookProvider)}
                        className="mt-1 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink outline-none focus:border-ink"
                      >
                        <option value="feishu">{t('digest.provider.feishu')}</option>
                        <option value="slack">{t('digest.provider.slack')}</option>
                        <option value="discord">{t('digest.provider.discord')}</option>
                        <option value="generic">{t('digest.provider.genericOption')}</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-muted">
                        {t('digest.webhookUrlLabel')}
                      </label>
                      <input
                        type="url"
                        required
                        value={whUrl}
                        onChange={(e) => setWhUrl(e.target.value)}
                        placeholder={PROVIDER_PLACEHOLDERS[whProvider]}
                        className="mt-1 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-[11px] text-ink outline-none focus:border-ink"
                      />
                    </div>

                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted">
                      <input
                        type="checkbox"
                        checked={whEnabled}
                        onChange={(e) => setWhEnabled(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-line accent-ink"
                      />
                      <span>{t('digest.webhookEnabledLabel')}</span>
                    </label>

                    {saveWebhookMutation.error && (
                      <p className="text-xs text-sem-red">
                        {saveWebhookMutation.error instanceof Error
                          ? saveWebhookMutation.error.message
                          : t('digest.webhookSaveFailed')}
                      </p>
                    )}

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setAddWebhookOpen(false)}
                        className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs text-muted hover:text-ink"
                      >
                        {t('common.cancel')}
                      </button>
                      <button
                        type="submit"
                        disabled={saveWebhookMutation.isPending}
                        className="rounded-lg bg-selected px-3 py-1 text-xs font-medium text-selected-ink hover:opacity-90 disabled:opacity-50"
                      >
                        {saveWebhookMutation.isPending
                          ? t('common.saving')
                          : t('digest.webhookSaveBtn')}
                      </button>
                    </div>
                  </form>
                )}

                {/* Configured Webhooks List */}
                {webhooksLoading ? (
                  <div className="h-24 animate-pulse rounded-lg border border-line bg-canvas" />
                ) : webhooks.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-line bg-canvas p-4 text-center text-xs leading-relaxed text-muted">
                    {t('digest.webhookEmptyBefore')}
                    <strong className="text-ink">{t('common.add')}</strong>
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
                          className="rounded-lg border border-line bg-canvas p-3.5 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="rounded border border-line bg-elevated px-1.5 py-0.5 text-[11px] font-medium text-ink">
                                  {getProviderLabel(wh.provider)}
                                </span>
                                <span className="truncate font-semibold text-ink">{wh.name}</span>
                              </div>
                              <p
                                className="mt-1 truncate font-mono text-[11px] text-muted"
                                title={wh.webhookUrl}
                              >
                                {wh.webhookUrl}
                              </p>
                            </div>

                            {/* Enable/Disable Switch */}
                            <button
                              type="button"
                              role="switch"
                              aria-checked={wh.enabled}
                              onClick={() =>
                                saveWebhookMutation.mutate({
                                  id: wh.id,
                                  name: wh.name,
                                  provider: wh.provider,
                                  webhookUrl: wh.webhookUrl,
                                  enabled: !wh.enabled,
                                })
                              }
                              title={
                                wh.enabled
                                  ? t('digest.webhookDisableTitle')
                                  : t('digest.webhookEnableTitle')
                              }
                              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                                wh.enabled ? 'bg-selected' : 'bg-line'
                              }`}
                            >
                              <span
                                className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-surface transition ${
                                  wh.enabled ? 'translate-x-4' : 'translate-x-0'
                                }`}
                              />
                            </button>
                          </div>

                          {/* Last Push Metadata */}
                          {(wh.lastPushedAt || wh.lastError) && (
                            <div className="mt-2.5 border-t border-line pt-2 text-[11px]">
                              {wh.lastError ? (
                                <p className="flex items-start gap-1 text-sem-red">
                                  <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                                  <span className="break-words">{wh.lastError}</span>
                                </p>
                              ) : (
                                <p className="font-mono tabular-nums text-muted">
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
                              className={`mt-2 flex items-start gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] ${
                                testRes.ok
                                  ? 'border-sem-green/30 bg-sem-green/[0.06] text-sem-green'
                                  : 'border-sem-red/30 bg-sem-red/[0.06] text-sem-red'
                              }`}
                            >
                              {testRes.ok ? (
                                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              ) : (
                                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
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
                            <button
                              type="button"
                              onClick={() => testWebhookMutation.mutate(wh.id)}
                              disabled={isTesting}
                              className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-elevated disabled:opacity-50"
                            >
                              {isTesting ? (
                                <>
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                  <span>{t('digest.sendingTest')}</span>
                                </>
                              ) : (
                                <>
                                  <Send className="h-3 w-3" />
                                  <span>{t('digest.sendTest')}</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => deleteWebhookMutation.mutate(wh.id)}
                              disabled={deleteWebhookMutation.isPending}
                              className="rounded-lg border border-line bg-surface p-1.5 text-muted hover:bg-elevated hover:text-sem-red disabled:opacity-50"
                              title={t('digest.deleteWebhookTitle')}
                              aria-label={t('digest.deleteWebhookAria', { name: wh.name })}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
