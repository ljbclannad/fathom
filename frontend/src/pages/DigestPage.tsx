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
  Newspaper,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Webhook,
  X,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatRelativeDate } from '../lib/packs';
import type { DigestItem, WebhookItem, WebhookProvider, WebhookTestResult } from '../types';
import { ScoreDial, VerdictBadge } from '../components/Badges';

const PROVIDER_META: Record<
  WebhookProvider,
  { label: string; badgeClass: string; placeholder: string }
> = {
  feishu: {
    label: 'Feishu',
    badgeClass:
      'border-sky-600/35 bg-sky-500/10 text-sky-800 dark:text-sky-300',
    placeholder: 'https://open.feishu.cn/open-apis/bot/v2/hook/...',
  },
  slack: {
    label: 'Slack',
    badgeClass:
      'border-purple-600/35 bg-purple-500/10 text-purple-800 dark:text-purple-300',
    placeholder: 'https://hooks.slack.com/services/...',
  },
  discord: {
    label: 'Discord',
    badgeClass:
      'border-indigo-600/35 bg-indigo-500/10 text-indigo-800 dark:text-indigo-300',
    placeholder: 'https://discord.com/api/webhooks/...',
  },
  generic: {
    label: 'Generic',
    badgeClass:
      'border-line bg-elevated text-muted',
    placeholder: 'https://example.com/webhooks/fathom',
  },
};

export function DigestPage() {
  const { isAdmin, requireAdmin, openLoginModal } = useAuth();
  const queryClient = useQueryClient();

  // Digest generation controls
  const [hours, setHours] = useState<number>(24);
  const [alsoPush, setAlsoPush] = useState<boolean>(false);
  const [selectedDigestId, setSelectedDigestId] = useState<number | null>(null);
  const [digestNotice, setDigestNotice] = useState<string | null>(null);

  // Webhook panel state
  const [addWebhookOpen, setAddWebhookOpen] = useState(false);
  const [whName, setWhName] = useState('');
  const [whProvider, setWhProvider] = useState<WebhookProvider>('feishu');
  const [whUrl, setWhUrl] = useState('');
  const [whEnabled, setWhEnabled] = useState(true);
  const [testResults, setTestResults] = useState<Record<number, WebhookTestResult>>({});
  const [testingId, setTestingId] = useState<number | null>(null);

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
          ? `Generated "${created.title}" and pushed to enabled webhooks.`
          : `Generated "${created.title}".`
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
          message: err instanceof Error ? err.message : 'Test push failed.',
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
          <h1 className="text-2xl font-bold tracking-tight">Daily Digest &amp; Push</h1>
          <p className="mt-0.5 text-sm text-muted">
            Editorial briefings synthesized from your highest-signal feeds, with optional webhook
            delivery to Feishu, Slack, Discord, or custom endpoints.
          </p>
        </div>

        {/* Admin Toolbar */}
        <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-line bg-surface p-2.5">
          <div
            className="inline-flex rounded-lg border border-line bg-canvas p-0.5 text-xs font-medium"
            role="group"
            aria-label="Digest lookback window"
          >
            <button
              type="button"
              onClick={() => setHours(24)}
              className={`rounded-md px-2.5 py-1 transition-colors ${
                hours === 24
                  ? 'bg-surface text-ink shadow-sm'
                  : 'text-muted hover:text-ink'
              }`}
            >
              24h
            </button>
            <button
              type="button"
              onClick={() => setHours(168)}
              className={`rounded-md px-2.5 py-1 transition-colors ${
                hours === 168
                  ? 'bg-surface text-ink shadow-sm'
                  : 'text-muted hover:text-ink'
              }`}
            >
              7d
            </button>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-1.5 px-1 text-xs text-muted hover:text-ink">
            <input
              type="checkbox"
              checked={alsoPush}
              onChange={(e) => setAlsoPush(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-line accent-teal-600"
            />
            <span>Also push to Webhooks</span>
          </label>

          <button
            type="button"
            onClick={() => requireAdmin(() => generateMutation.mutate())}
            disabled={generateMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-500 dark:text-slate-950"
          >
            {generateMutation.isPending ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Generating…
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                Generate Digest Now
              </>
            )}
          </button>
        </div>
      </div>

      {/* Generation Feedback */}
      {digestNotice && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-teal-600/35 bg-teal-500/10 px-4 py-2.5 text-xs text-teal-900 dark:text-teal-200">
          <span className="font-medium">{digestNotice}</span>
          <button
            type="button"
            onClick={() => setDigestNotice(null)}
            className="text-muted hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {generateMutation.error && (
        <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>
            {generateMutation.error instanceof Error
              ? generateMutation.error.message
              : 'Failed to generate digest.'}
          </span>
        </div>
      )}

      {/* Main Grid: Digest Viewer + Webhook Delivery Panel */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        {/* Left Column: Historical Digests & Editorial Viewer */}
        <section className="space-y-4">
          {digestsLoading ? (
            <div className="space-y-3">
              <div className="h-12 animate-pulse rounded-xl border border-line bg-surface" />
              <div className="h-80 animate-pulse rounded-xl border border-line bg-surface" />
            </div>
          ) : digestsError ? (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-700 dark:text-red-300">
              Failed to load daily digests. Check that the backend API is running.
            </div>
          ) : digests.length === 0 ? (
            <div className="rounded-xl border border-line bg-surface p-10 text-center">
              <Newspaper className="mx-auto h-7 w-7 text-muted" />
              <h2 className="mt-3 text-base font-semibold">No digests generated yet</h2>
              <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted">
                Generate your first AI briefing from the last 24 hours or 7 days of collected
                signals using the toolbar above.
              </p>
              <button
                type="button"
                onClick={() => requireAdmin(() => generateMutation.mutate())}
                disabled={generateMutation.isPending}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-500 dark:text-slate-950"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Generate first digest
              </button>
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
                        className={`flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                          active
                            ? 'border-teal-600/50 bg-teal-500/10 text-teal-900 dark:text-teal-200'
                            : 'border-line bg-surface text-muted hover:text-ink'
                        }`}
                      >
                        <Calendar className="h-3.5 w-3.5 shrink-0 opacity-75" />
                        <div>
                          <div className="font-mono font-medium">{digest.digestDate}</div>
                          <div className="text-[10px] opacity-80">
                            {digest.itemCount} items · {digest.mustReadCount} must-read
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Active Editorial Digest Card */}
              {activeDigest && (
                <article className="rounded-xl border border-line bg-surface p-5 sm:p-6">
                  <div className="border-b border-line pb-4">
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted">
                      <span className="inline-flex items-center gap-1 rounded border border-line bg-elevated px-2 py-0.5 text-ink">
                        <Calendar className="h-3 w-3" />
                        {activeDigest.digestDate}
                      </span>
                      <span>{activeDigest.itemCount} signals reviewed</span>
                      <span>·</span>
                      <span className="text-teal-800 dark:text-teal-300">
                        {activeDigest.mustReadCount} must-read
                      </span>
                      {activeDigest.pushedAt && (
                        <>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                            <Bell className="h-3 w-3" />
                            Pushed {formatRelativeDate(activeDigest.pushedAt)}
                          </span>
                        </>
                      )}
                    </div>

                    <h2 className="mt-2.5 text-xl font-bold tracking-tight text-ink">
                      {activeDigest.title}
                    </h2>
                    <p className="mt-1 text-xs text-muted">
                      Generated {new Date(activeDigest.createdAt).toLocaleString()}
                    </p>
                  </div>

                  {/* Rendered Summary Markdown */}
                  <div className="fathom-prose mt-5 text-ink">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {activeDigest.summaryMarkdown || '_No summary markdown captured._'}
                    </ReactMarkdown>
                  </div>

                  {/* Top Signals Cards */}
                  {activeDigest.topItems && activeDigest.topItems.length > 0 && (
                    <div className="mt-6 border-t border-line pt-5">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                        Top signals in this digest
                      </h3>
                      <div className="mt-3 space-y-2.5">
                        {activeDigest.topItems.map((top) => (
                          <div
                            key={`${activeDigest.id}-${top.itemId}`}
                            className="flex items-start gap-3.5 rounded-xl border border-line bg-canvas p-3.5 transition-colors hover:border-teal-600/40"
                          >
                            <ScoreDial score={top.score} />
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <VerdictBadge verdict={top.verdict} />
                                {top.canonicalUrl && (
                                  <a
                                    href={top.canonicalUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-ink"
                                    title="Open original link"
                                  >
                                    <span>Source</span>
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                )}
                              </div>
                              <Link
                                to={`/items/${top.itemId}`}
                                className="block text-sm font-semibold leading-snug text-ink hover:text-teal-700 dark:hover:text-teal-300"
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

        {/* Right Column: Webhook Delivery Panel */}
        <aside className="space-y-4">
          <div className="rounded-xl border border-line bg-surface p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Webhook className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <h2 className="text-sm font-semibold">Webhook Delivery</h2>
              </div>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setAddWebhookOpen((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-md border border-line bg-canvas px-2.5 py-1 text-xs font-medium text-ink hover:bg-elevated"
                >
                  {addWebhookOpen ? (
                    <>
                      <X className="h-3.5 w-3.5" />
                      Close
                    </>
                  ) : (
                    <>
                      <Plus className="h-3.5 w-3.5" />
                      Add
                    </>
                  )}
                </button>
              )}
            </div>

            <p className="mt-1.5 text-xs leading-relaxed text-muted">
              Automatically push daily digests to Feishu, Slack, Discord, or custom JSON webhooks.
            </p>

            {!isAdmin ? (
              <div className="mt-4 rounded-lg border border-line bg-elevated/50 p-3.5 text-xs">
                <div className="flex items-start gap-2.5">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
                  <div className="space-y-2">
                    <p className="leading-relaxed text-muted">
                      Sign in as Admin to configure webhook destinations and send test pushes.
                    </p>
                    <button
                      type="button"
                      onClick={openLoginModal}
                      className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 dark:bg-teal-500 dark:text-slate-950"
                    >
                      Sign in as Admin
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                {/* Add Webhook Form */}
                {addWebhookOpen && (
                  <form
                    onSubmit={handleAddWebhook}
                    className="space-y-3 rounded-lg border border-teal-600/35 bg-canvas p-3.5"
                  >
                    <div>
                      <label className="block text-[11px] font-medium text-muted">
                        Webhook name
                      </label>
                      <input
                        type="text"
                        required
                        value={whName}
                        onChange={(e) => setWhName(e.target.value)}
                        placeholder="e.g. Feishu Engineering Bot"
                        className="mt-1 w-full rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs text-ink outline-none focus:border-teal-600"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-muted">Provider</label>
                      <select
                        value={whProvider}
                        onChange={(e) => setWhProvider(e.target.value as WebhookProvider)}
                        className="mt-1 w-full rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs text-ink outline-none focus:border-teal-600"
                      >
                        <option value="feishu">Feishu</option>
                        <option value="slack">Slack</option>
                        <option value="discord">Discord</option>
                        <option value="generic">Generic JSON</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-muted">
                        Webhook URL
                      </label>
                      <input
                        type="url"
                        required
                        value={whUrl}
                        onChange={(e) => setWhUrl(e.target.value)}
                        placeholder={PROVIDER_META[whProvider].placeholder}
                        className="mt-1 w-full rounded-md border border-line bg-surface px-2.5 py-1.5 font-mono text-[11px] text-ink outline-none focus:border-teal-600"
                      />
                    </div>

                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted">
                      <input
                        type="checkbox"
                        checked={whEnabled}
                        onChange={(e) => setWhEnabled(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-line accent-teal-600"
                      />
                      <span>Enabled for digest pushes</span>
                    </label>

                    {saveWebhookMutation.error && (
                      <p className="text-xs text-red-600 dark:text-red-400">
                        {saveWebhookMutation.error instanceof Error
                          ? saveWebhookMutation.error.message
                          : 'Failed to save webhook.'}
                      </p>
                    )}

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setAddWebhookOpen(false)}
                        className="rounded-md border border-line px-2.5 py-1 text-xs text-muted hover:text-ink"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={saveWebhookMutation.isPending}
                        className="rounded-md bg-teal-700 px-3 py-1 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-500 dark:text-slate-950"
                      >
                        {saveWebhookMutation.isPending ? 'Saving…' : 'Save webhook'}
                      </button>
                    </div>
                  </form>
                )}

                {/* Configured Webhooks List */}
                {webhooksLoading ? (
                  <div className="h-24 animate-pulse rounded-lg border border-line bg-canvas" />
                ) : webhooks.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-line bg-canvas p-4 text-center text-xs text-muted">
                    No webhooks configured yet. Click <strong>Add</strong> to connect Feishu, Slack,
                    Discord, or a custom endpoint.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {webhooks.map((wh: WebhookItem) => {
                      const meta = PROVIDER_META[wh.provider] ?? PROVIDER_META.generic;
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
                                <span
                                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${meta.badgeClass}`}
                                >
                                  {meta.label}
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
                              title={wh.enabled ? 'Disable webhook' : 'Enable webhook'}
                              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                                wh.enabled ? 'bg-teal-600' : 'bg-slate-300 dark:bg-slate-700'
                              }`}
                            >
                              <span
                                className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
                                  wh.enabled ? 'translate-x-4' : 'translate-x-0'
                                }`}
                              />
                            </button>
                          </div>

                          {/* Last Push Metadata */}
                          {(wh.lastPushedAt || wh.lastError) && (
                            <div className="mt-2 border-t border-line/70 pt-2 text-[11px]">
                              {wh.lastError ? (
                                <p className="flex items-start gap-1 text-red-700 dark:text-red-300">
                                  <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                                  <span className="break-words">{wh.lastError}</span>
                                </p>
                              ) : (
                                <p className="text-muted">
                                  Last push:{' '}
                                  {wh.lastPushedAt
                                    ? formatRelativeDate(wh.lastPushedAt) ||
                                      new Date(wh.lastPushedAt).toLocaleString()
                                    : 'Never'}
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
                                  ? 'border-emerald-600/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                                  : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
                              }`}
                            >
                              {testRes.ok ? (
                                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              ) : (
                                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              )}
                              <span className="break-words">
                                {testRes.statusCode > 0 ? `[${testRes.statusCode}] ` : ''}
                                {testRes.message || (testRes.ok ? 'Test push succeeded.' : 'Test push failed.')}
                              </span>
                            </div>
                          )}

                          {/* Action Buttons */}
                          <div className="mt-2.5 flex items-center justify-between gap-2 pt-0.5">
                            <button
                              type="button"
                              onClick={() => testWebhookMutation.mutate(wh.id)}
                              disabled={isTesting}
                              className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-elevated disabled:opacity-60"
                            >
                              {isTesting ? (
                                <>
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                  Sending…
                                </>
                              ) : (
                                <>
                                  <Send className="h-3 w-3" />
                                  Send Test Push
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => deleteWebhookMutation.mutate(wh.id)}
                              disabled={deleteWebhookMutation.isPending}
                              className="rounded-md border border-line bg-surface p-1 text-muted hover:text-red-600 disabled:opacity-50"
                              title="Delete webhook"
                              aria-label={`Delete ${wh.name}`}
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
