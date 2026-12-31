import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  ExternalLink,
  Gift,
  LayoutGrid,
  Lightbulb,
  Link2,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Table2,
  Wifi,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { copyTextToClipboard } from '../lib/clipboard';
import { useI18n, type Locale, type TranslationKey } from '../lib/i18n';
import { buildItemLinkState, type ItemNavigationState } from '../lib/navigation';
import { usePageMeta } from '../lib/usePageMeta';
import { cn } from '../lib/utils';
import type {
  ConsumerModelCard,
  ModelCategoryCode,
  ModelPlatform,
  ModelPricingTier,
  ModelsRefreshRunSummary,
} from '../types';
import { FathomMascot } from '../components/FathomMascot';
import { ModelVendorLogo } from '../components/ModelVendorLogo';
import {
  Badge,
  Button,
  buttonVariants,
  Card,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Skeleton,
} from '../components/ui';

const PUBLIC_MODELS_URL = 'https://radar.manbangbang.com/models';

function hasValidRelatedItemId(id: number | null | undefined): id is number {
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
}

type ScenarioSelection = 'all' | 'new' | ModelCategoryCode;
type ModelsViewMode = 'cards' | 'table';

const SCENARIO_OPTIONS: ReadonlyArray<{
  id: ScenarioSelection;
  labelKey: TranslationKey;
}> = [
  { id: 'all', labelKey: 'models.category.all' },
  { id: 'new', labelKey: 'models.category.new' },
  { id: 'chat', labelKey: 'models.category.chat' },
  { id: 'coding', labelKey: 'models.category.coding' },
  { id: 'image_video', labelKey: 'models.category.image_video' },
  { id: 'voice_realtime', labelKey: 'models.category.voice_realtime' },
  { id: 'computer_use', labelKey: 'models.category.computer_use' },
];

const EN_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function formatReleasedMonth(releasedAt: string, locale: Locale): string {
  const match = /^(\d{4})-(\d{2})$/.exec(releasedAt.trim());
  if (!match) return releasedAt;
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  if (monthIdx < 0 || monthIdx > 11) return releasedAt;
  if (locale === 'zh-CN') {
    return `${year}年${monthIdx + 1}月`;
  }
  return `${EN_MONTHS[monthIdx]} ${year}`;
}

function getPlatformLabelKey(platform: ModelPlatform): TranslationKey | null {
  if (platform === 'web') return 'models.platform.web';
  if (platform === 'mobile') return 'models.platform.mobile';
  if (platform === 'desktop') return 'models.platform.desktop';
  if (platform === 'api') return 'models.platform.api';
  return null;
}

function getPricingBadgeMeta(
  tier: ModelPricingTier,
): { labelKey: TranslationKey; className: string } {
  if (tier === 'free') {
    return {
      labelKey: 'models.badge.free',
      className:
        'border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/12 dark:text-emerald-300',
    };
  }
  if (tier === 'freemium') {
    return {
      labelKey: 'models.badge.freemium',
      className:
        'border-border/80 bg-muted/70 text-muted-foreground dark:border-zinc-700/70 dark:bg-zinc-800/70 dark:text-zinc-300',
    };
  }
  if (tier === 'preview') {
    return {
      labelKey: 'models.badge.preview',
      className:
        'border-violet-500/25 bg-violet-500/[0.08] text-violet-700 dark:border-violet-400/25 dark:bg-violet-400/12 dark:text-violet-300',
    };
  }
  return {
    labelKey: 'models.badge.paid',
    className:
      'border-border/80 bg-muted/70 text-muted-foreground dark:border-zinc-700/70 dark:bg-zinc-800/70 dark:text-zinc-300',
  };
}

function buildFriendlyPitch(
  model: ConsumerModelCard,
  locale: Locale,
  t: (key: TranslationKey) => string,
): string {
  const isZh = locale === 'zh-CN';
  const tagline = isZh ? model.taglineZh : model.taglineEn;
  const what = isZh ? model.whatItDoesZh : model.whatItDoesEn;
  const how = isZh ? model.howToUseZh : model.howToUseEn;
  const price = isZh ? model.priceSummaryZh : model.priceSummaryEn;
  const accessLabel =
    model.accessType === 'direct_cn'
      ? t('models.badge.directCn')
      : t('models.badge.overseas');

  if (isZh) {
    return [
      `【${model.name}】${tagline}`,
      `• ${t('models.pitch.what')}：${what}`,
      `• ${t('models.pitch.how')}：${accessLabel}｜${how}`,
      `• ${t('models.pitch.price')}：${price}（${t('models.pitch.more')}：${PUBLIC_MODELS_URL}）`,
    ].join('\n');
  }

  return [
    `${model.name} — ${tagline}`,
    `• ${t('models.pitch.what')}: ${what}`,
    `• ${t('models.pitch.how')}: ${accessLabel} · ${how}`,
    `• ${t('models.pitch.price')}: ${price} (${t('models.pitch.more')}: ${PUBLIC_MODELS_URL})`,
  ].join('\n');
}

export function ModelsGuidePage() {
  const { locale, t } = useI18n();
  const { isAdmin, requireAdmin } = useAuth();
  const queryClient = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const itemLinkState = useMemo(
    () => buildItemLinkState(location.pathname, location.search),
    [location.pathname, location.search],
  );
  const [viewMode, setViewMode] = useState<ModelsViewMode>('table');
  const [selectedModel, setSelectedModel] = useState<ConsumerModelCard | null>(null);
  const [scenario, setScenario] = useState<ScenarioSelection>('all');
  const [directCnOnly, setDirectCnOnly] = useState(false);
  const [freeOnly, setFreeOnly] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  const [shareCopied, setShareCopied] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const shareTimerRef = useRef<number | null>(null);
  const pitchTimerRef = useRef<number | null>(null);

  const [baseStats, setBaseStats] = useState<{ total: number; newCount: number } | null>(null);
  const [refreshFeedback, setRefreshFeedback] = useState<
    | { kind: 'summary'; summary: ModelsRefreshRunSummary }
    | { kind: 'error'; message: string }
    | null
  >(null);

  useEffect(() => {
    if (!isAdmin) {
      setRefreshFeedback(null);
    }
  }, [isAdmin]);

  const refreshMutation = useMutation({
    mutationFn: () => api.refreshModels(),
    retry: false,
    onMutate: () => {
      setRefreshFeedback(null);
    },
    onSuccess: (summary) => {
      setRefreshFeedback({ kind: 'summary', summary });
      if (summary.status === 'ok') {
        if (summary.insertedCount > 0 || summary.updatedCount > 0) {
          setBaseStats(null);
        }
        void queryClient.invalidateQueries({ queryKey: ['models-catalog'] });
        void queryClient.invalidateQueries({ queryKey: ['models'] });
      }
    },
    onError: (err) => {
      const message = err instanceof Error && err.message ? err.message : '';
      setRefreshFeedback({ kind: 'error', message });
    },
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim().slice(0, 80));
    }, 180);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    return () => {
      if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
      if (pitchTimerRef.current !== null) window.clearTimeout(pitchTimerRef.current);
    };
  }, []);

  const queryParams = useMemo(
    () => ({
      category:
        scenario !== 'all' && scenario !== 'new' ? (scenario as ModelCategoryCode) : ('all' as const),
      newOnly: scenario === 'new',
      access: directCnOnly ? ('direct_cn' as const) : ('all' as const),
      freeOnly,
      q: debouncedQuery || undefined,
    }),
    [scenario, directCnOnly, freeOnly, debouncedQuery],
  );

  const isUnfiltered =
    scenario === 'all' && !directCnOnly && !freeOnly && debouncedQuery.length === 0;

  const { data, isLoading, isFetching, isPlaceholderData, error, refetch } = useQuery({
    queryKey: [
      'models-catalog',
      queryParams.category,
      queryParams.newOnly,
      queryParams.access,
      queryParams.freeOnly,
      queryParams.q ?? '',
    ],
    queryFn: () => api.fetchModels(queryParams),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    placeholderData: keepPreviousData,
    retry: 1,
  });

  useEffect(() => {
    if (data && isUnfiltered && !isPlaceholderData) {
      setBaseStats({ total: data.total, newCount: data.newCount });
    }
  }, [data, isUnfiltered, isPlaceholderData]);

  const categoryCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of data?.categories ?? []) {
      map.set(entry.code, entry.count);
    }
    return map;
  }, [data?.categories]);

  const hasActiveFilters =
    scenario !== 'all' || directCnOnly || freeOnly || searchInput.trim().length > 0;

  const handleResetFilters = () => {
    setScenario('all');
    setDirectCnOnly(false);
    setFreeOnly(false);
    setSearchInput('');
    setDebouncedQuery('');
  };

  const handleCopyShareLink = async () => {
    const ok = await copyTextToClipboard(PUBLIC_MODELS_URL);
    if (!ok) return;
    setShareCopied(true);
    if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
    shareTimerRef.current = window.setTimeout(() => {
      setShareCopied(false);
      shareTimerRef.current = null;
    }, 1800);
  };

  const handleCopyPitch = async (model: ConsumerModelCard) => {
    const text = buildFriendlyPitch(model, locale, t);
    const ok = await copyTextToClipboard(text);
    if (!ok) return;
    setCopiedSlug(model.slug);
    if (pitchTimerRef.current !== null) window.clearTimeout(pitchTimerRef.current);
    pitchTimerRef.current = window.setTimeout(() => {
      setCopiedSlug(null);
      pitchTimerRef.current = null;
    }, 1800);
  };

  const handleOpenModelDetail = (model: ConsumerModelCard) => {
    if (hasValidRelatedItemId(model.relatedItemId)) {
      navigate(`/items/${model.relatedItemId}`, { state: itemLinkState });
      return;
    }
    setSelectedModel(model);
  };

  usePageMeta({
    title:
      locale === 'zh-CN'
        ? '新模型速览 — 大白话看懂 AI 新模型能做什么、怎么用、多少钱 — Fathom'
        : 'New AI Models Guide — What They Do, How to Use & Pricing — Fathom',
    description:
      locale === 'zh-CN'
        ? '不讲晦涩术语，用大白话看懂最近值得关注的 AI 新模型：能做什么、怎么用、花多少钱、国内能否直连、有没有免费版。'
        : 'Plain-language guide to noteworthy new and everyday AI models: what they do, how to use them, pricing, and direct access.',
    canonicalPath: '/models',
  });

  const models = data?.models ?? [];
  const totalShown = data?.total ?? models.length;

  return (
    <div className="space-y-5">
      {/* Calm Hero + View Switcher + Filter Controls */}
      <Card className="gap-4 rounded-2xl p-4 shadow-xs sm:p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-700 ring-1 ring-emerald-500/20 dark:bg-emerald-400/15 dark:text-emerald-300 dark:ring-emerald-400/25">
                <Compass className="size-4" />
              </span>
              <h2 className="text-lg font-bold tracking-tight text-foreground sm:text-xl">
                {t('models.title')}
              </h2>
              {data?.updatedAt && (
                <Badge
                  variant="secondary"
                  className="h-5 gap-1 rounded-full border-border/70 bg-muted/80 px-2.5 text-[11px] font-medium text-muted-foreground"
                >
                  <Calendar className="size-3" />
                  <span>{t('models.updatedAt', { date: data.updatedAt })}</span>
                </Badge>
              )}
              {isAdmin && (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() =>
                    requireAdmin(() => {
                      if (!refreshMutation.isPending) {
                        refreshMutation.mutate();
                      }
                    })
                  }
                  disabled={refreshMutation.isPending}
                  title={t('models.refreshNowTitle')}
                  className="h-7 gap-1 rounded-full px-2.5 text-[11px] font-medium md:h-6"
                  data-testid="models-admin-refresh"
                >
                  <RefreshCw
                    className={cn('size-3', refreshMutation.isPending && 'animate-spin')}
                  />
                  <span>
                    {refreshMutation.isPending ? t('models.refreshing') : t('models.refreshNow')}
                  </span>
                </Button>
              )}
            </div>

            <p className="max-w-2xl text-[13px] leading-relaxed text-muted-foreground sm:text-sm">
              {t('models.subtitle')}
            </p>
          </div>

          {/* Right Controls: View Toggle + Copy Share Link */}
          <div className="flex flex-wrap items-center gap-2 md:shrink-0">
            <div
              className="inline-flex h-9 items-center rounded-lg border border-border bg-muted p-0.5 md:h-8"
              role="group"
              aria-label={t('models.viewModeAria')}
            >
              <button
                type="button"
                onClick={() => setViewMode('table')}
                aria-pressed={viewMode === 'table'}
                data-testid="models-view-table"
                className={cn(
                  'inline-flex h-full items-center gap-1.5 rounded-[6px] border border-transparent px-2.5 text-xs font-medium transition-[color,box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                  viewMode === 'table'
                    ? 'bg-background text-foreground shadow-xs dark:border-input dark:bg-input/30'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Table2 className="size-3.5" />
                <span>{t('models.viewTable')}</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                aria-pressed={viewMode === 'cards'}
                data-testid="models-view-cards"
                className={cn(
                  'inline-flex h-full items-center gap-1.5 rounded-[6px] border border-transparent px-2.5 text-xs font-medium transition-[color,box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                  viewMode === 'cards'
                    ? 'bg-background text-foreground shadow-xs dark:border-input dark:bg-input/30'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <LayoutGrid className="size-3.5" />
                <span>{t('models.viewCards')}</span>
              </button>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleCopyShareLink()}
              className={cn(
                'h-9 gap-1.5 px-3 md:h-8',
                shareCopied &&
                  'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 hover:text-emerald-700 dark:text-emerald-400',
              )}
              data-testid="models-copy-share-link"
            >
              {shareCopied ? (
                <Check className="size-3.5" />
              ) : (
                <Link2 className="size-3.5 text-muted-foreground" />
              )}
              <span>{shareCopied ? t('common.copied') : t('models.copyShareLink')}</span>
            </Button>
          </div>
        </div>

        {/* Simple Everyday Filter Bar */}
        <div className="space-y-3 border-t border-border/80 pt-3.5">
          {/* Search + Result Count Row */}
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                maxLength={80}
                placeholder={t('models.searchPlaceholder')}
                aria-label={t('models.searchAria')}
                className="h-9 rounded-lg pl-9 pr-8 text-[13px]"
                data-testid="models-search-input"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setDebouncedQuery('');
                  }}
                  aria-label={t('models.clearSearchAria')}
                  className="absolute right-2 top-1/2 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span
                className={cn(
                  'font-medium tabular-nums transition-opacity',
                  isFetching && !isLoading && 'opacity-65',
                )}
                data-testid="models-result-count"
              >
                {t('models.resultCount', { count: totalShown })}
              </span>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-foreground/80 transition-colors hover:bg-muted hover:text-foreground"
                  data-testid="models-reset-inline"
                >
                  <RotateCcw className="size-3" />
                  <span>{t('models.resetFilters')}</span>
                </button>
              )}
            </div>
          </div>

          {/* Scenario Pills + Practical Combinable Toggles */}
          <div className="flex flex-wrap items-center gap-1.5">
            {SCENARIO_OPTIONS.map((opt) => {
              const active = scenario === opt.id;
              let pillCount: number | undefined;
              if (opt.id === 'all') {
                pillCount = baseStats?.total ?? (isUnfiltered ? data?.total : undefined);
              } else if (opt.id === 'new') {
                pillCount = baseStats?.newCount ?? data?.newCount;
              } else {
                pillCount = categoryCountMap.get(opt.id);
              }

              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setScenario(opt.id)}
                  aria-pressed={active}
                  data-testid={`models-scenario-${opt.id}`}
                  className={cn(
                    'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                    active
                      ? 'border-foreground bg-foreground text-background'
                      : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  {opt.id === 'new' && (
                    <Sparkles
                      className={cn(
                        'size-3',
                        active ? 'text-background' : 'text-blue-600 dark:text-blue-400',
                      )}
                    />
                  )}
                  <span>{t(opt.labelKey)}</span>
                  {typeof pillCount === 'number' && pillCount > 0 && (
                    <span
                      className={cn(
                        'font-mono text-[11px] tabular-nums',
                        active ? 'opacity-80' : 'text-muted-foreground/80',
                      )}
                    >
                      {pillCount}
                    </span>
                  )}
                </button>
              );
            })}

            <span
              className="mx-1 hidden h-4 w-px bg-border sm:inline-block"
              aria-hidden="true"
            />

            {/* Toggle 1: Direct Access in China */}
            <button
              type="button"
              onClick={() => setDirectCnOnly((v) => !v)}
              aria-pressed={directCnOnly}
              data-testid="models-toggle-direct-cn"
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                directCnOnly
                  ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:border-emerald-400/40 dark:bg-emerald-400/15 dark:text-emerald-300'
                  : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              {directCnOnly ? (
                <CheckCircle2 className="size-3.5" />
              ) : (
                <Wifi className="size-3.5" />
              )}
              <span>{t('models.filter.directCn')}</span>
            </button>

            {/* Toggle 2: Has Free Tier */}
            <button
              type="button"
              onClick={() => setFreeOnly((v) => !v)}
              aria-pressed={freeOnly}
              data-testid="models-toggle-free-only"
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                freeOnly
                  ? 'border-blue-500/40 bg-blue-500/12 text-blue-700 dark:border-blue-400/40 dark:bg-blue-400/15 dark:text-blue-300'
                  : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              {freeOnly ? (
                <CheckCircle2 className="size-3.5" />
              ) : (
                <Gift className="size-3.5" />
              )}
              <span>{t('models.filter.freeOnly')}</span>
            </button>
          </div>
        </div>
      </Card>

      {/* Admin Refresh Feedback Banner */}
      {isAdmin && refreshFeedback && (() => {
        let tone: 'success' | 'warning' | 'error' = 'success';
        let message = '';

        if (refreshFeedback.kind === 'error') {
          tone = 'error';
          const reason = refreshFeedback.message || t('models.refreshErrorFallback');
          message = t('models.refreshFailed', { reason });
        } else {
          const { summary } = refreshFeedback;
          const fallbackReason =
            summary.errorMessage ||
            summary.errors.filter(Boolean).join('; ') ||
            t('models.refreshErrorFallback');
          if (summary.status === 'ok') {
            tone = 'success';
            message =
              summary.insertedCount > 0 || summary.updatedCount > 0
                ? t('models.refreshDoneChanges', {
                    inserted: summary.insertedCount,
                    updated: summary.updatedCount,
                  })
                : t('models.refreshDoneUpToDate');
          } else if (summary.status === 'skipped') {
            tone = 'warning';
            message = t('models.refreshSkipped', { reason: fallbackReason });
          } else {
            tone = 'error';
            message = t('models.refreshFailed', { reason: fallbackReason });
          }
        }

        return (
          <div
            role={tone === 'error' ? 'alert' : 'status'}
            data-testid="models-refresh-feedback"
            className={cn(
              'flex flex-row items-start justify-between gap-3 rounded-2xl border px-4 py-3 text-xs shadow-xs sm:items-center',
              tone === 'success' &&
                'border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-300',
              tone === 'warning' &&
                'border-amber-500/30 bg-amber-500/[0.08] text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-300',
              tone === 'error' &&
                'border-destructive/30 bg-destructive/5 text-destructive',
            )}
          >
            <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
              {tone === 'success' ? (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 sm:mt-0" />
              ) : (
                <AlertCircle className="mt-0.5 size-4 shrink-0 sm:mt-0" />
              )}
              <span className="min-w-0 break-words font-medium leading-relaxed">{message}</span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setRefreshFeedback(null)}
              className="h-6 shrink-0 px-2 text-current opacity-80 hover:bg-background/50 hover:opacity-100"
            >
              {t('common.dismiss')}
            </Button>
          </div>
        );
      })()}

      {/* Error State */}
      {error && (
        <Card className="flex-row items-center justify-between gap-3 rounded-2xl border-destructive/30 bg-destructive/5 p-4 text-xs text-destructive shadow-xs">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="size-4 shrink-0" />
            <span>{t('models.loadError')}</span>
          </div>
          <Button type="button" variant="outline" size="xs" onClick={() => void refetch()}>
            {t('models.retry')}
          </Button>
        </Card>
      )}

      {/* Main Content Area: Skeleton / Empty / Cards / Comparison Table */}
      {isLoading && !data ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {Array.from({ length: 6 }).map((_, idx) => (
            <Card key={idx} className="gap-4 rounded-2xl p-5 shadow-xs">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <Skeleton className="size-10 rounded-xl" />
                  <div className="space-y-1.5">
                    <Skeleton className="h-4 w-36" />
                    <Skeleton className="h-3 w-24" />
                  </div>
                </div>
                <div className="flex gap-1.5">
                  <Skeleton className="h-5 w-14 rounded-full" />
                  <Skeleton className="h-5 w-16 rounded-full" />
                </div>
              </div>
              <Skeleton className="h-4 w-5/6" />
              <div className="space-y-2">
                <Skeleton className="h-3.5 w-full" />
                <Skeleton className="h-3.5 w-11/12" />
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <Skeleton className="h-24 rounded-xl" />
                <Skeleton className="h-24 rounded-xl" />
              </div>
            </Card>
          ))}
        </div>
      ) : models.length === 0 ? (
        <Card className="items-center gap-3 rounded-2xl px-6 py-12 text-center shadow-xs">
          <FathomMascot variant="radar" size="md" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">{t('models.emptyTitle')}</p>
            <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
              {t('models.emptyDesc')}
            </p>
          </div>
          <div className="pt-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleResetFilters}
              className="gap-1.5"
              data-testid="models-reset-empty"
            >
              <RotateCcw className="size-3.5" />
              <span>{t('models.resetFilters')}</span>
            </Button>
          </div>
        </Card>
      ) : viewMode === 'cards' ? (
        <section
          className="grid grid-cols-1 gap-4 lg:grid-cols-2"
          aria-label={t('models.title')}
          data-testid="models-card-grid"
        >
          {models.map((model) => (
            <ModelConsumerCard
              key={model.slug}
              model={model}
              locale={locale}
              itemLinkState={itemLinkState}
              copied={copiedSlug === model.slug}
              onCopyPitch={() => void handleCopyPitch(model)}
              onOpenDetail={() => handleOpenModelDetail(model)}
            />
          ))}
        </section>
      ) : (
        <ModelsComparisonTable
          models={models}
          locale={locale}
          itemLinkState={itemLinkState}
          onOpenDetail={handleOpenModelDetail}
        />
      )}

      {/* Friendly Disclaimer Footer */}
      <footer className="px-1 pb-2 pt-1 text-center text-xs leading-relaxed text-muted-foreground">
        {t('models.disclaimer')}
      </footer>

      {/* In-page Consumer Model Detail Dialog (for models without a linked technical deep-dive item) */}
      {selectedModel && (
        <ModelDetailDialog
          model={selectedModel}
          locale={locale}
          copied={copiedSlug === selectedModel.slug}
          onCopyPitch={() => void handleCopyPitch(selectedModel)}
          onClose={() => setSelectedModel(null)}
        />
      )}
    </div>
  );
}

function ModelConsumerCard({
  model,
  locale,
  itemLinkState,
  copied,
  onCopyPitch,
  onOpenDetail,
}: {
  model: ConsumerModelCard;
  locale: Locale;
  itemLinkState: ItemNavigationState;
  copied: boolean;
  onCopyPitch: () => void;
  onOpenDetail: () => void;
}) {
  const { t } = useI18n();
  const isZh = locale === 'zh-CN';
  const tagline = isZh ? model.taglineZh : model.taglineEn;
  const whatItDoes = isZh ? model.whatItDoesZh : model.whatItDoesEn;
  const highlights = isZh ? model.highlightsZh : model.highlightsEn;
  const howToUse = isZh ? model.howToUseZh : model.howToUseEn;
  const priceSummary = isZh ? model.priceSummaryZh : model.priceSummaryEn;
  const priceDetail = isZh ? model.priceDetailZh : model.priceDetailEn;
  const bestFor = isZh ? model.bestForZh : model.bestForEn;
  const releasedLabel = formatReleasedMonth(model.releasedAt, locale);
  const pricingBadge = getPricingBadgeMeta(model.pricingTier);

  return (
    <article
      data-model-slug={model.slug}
      tabIndex={0}
      onClick={() => {
        if (window.getSelection()?.toString()) return;
        onOpenDetail();
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpenDetail();
        }
      }}
      className="group flex h-full cursor-pointer flex-col rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-xs transition-[border-color,box-shadow] duration-200 hover:border-foreground/25 hover:shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      {/* Header Row: Vendor Emblem + Clickable Name + Meta + Compact Status Pills */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <ModelVendorLogo
            slug={model.slug}
            vendor={model.vendor}
            fallbackBadge={model.vendorBadge}
            size="md"
          />
          <div className="min-w-0">
            <h3 className="truncate text-base font-semibold leading-snug tracking-tight text-foreground transition-colors group-hover:text-emerald-700 group-hover:underline group-hover:underline-offset-2 dark:group-hover:text-emerald-400">
              {model.name}
            </h3>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {model.vendor} · {releasedLabel}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {model.isNew && (
            <span className="inline-flex h-5 items-center rounded-full border border-blue-500/25 bg-blue-500/[0.08] px-2 text-[11px] font-medium leading-none text-blue-700 dark:border-blue-400/25 dark:bg-blue-400/12 dark:text-blue-300">
              {t('models.badge.new')}
            </span>
          )}
          <span
            className={cn(
              'inline-flex h-5 items-center rounded-full border px-2 text-[11px] font-medium leading-none',
              model.accessType === 'direct_cn'
                ? 'border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/12 dark:text-emerald-300'
                : 'border-amber-500/25 bg-amber-500/[0.08] text-amber-700 dark:border-amber-400/25 dark:bg-amber-400/12 dark:text-amber-300',
            )}
          >
            {model.accessType === 'direct_cn'
              ? t('models.badge.directCn')
              : t('models.badge.overseas')}
          </span>
          <span
            className={cn(
              'inline-flex h-5 items-center rounded-full border px-2 text-[11px] font-medium leading-none',
              pricingBadge.className,
            )}
          >
            {t(pricingBadge.labelKey)}
          </span>
        </div>
      </div>

      {/* 1-Line Plain-Language Hook */}
      <p className="mt-3.5 text-sm font-medium leading-relaxed text-foreground">{tagline}</p>

      {/* Structured Plain-Language Sections */}
      <div className="mt-4 flex-1 space-y-3.5">
        {/* Section 1: Prominent Use Case / Best For Callout */}
        <div className="rounded-xl border border-emerald-200/75 border-l-[3px] border-l-emerald-500 bg-emerald-50/55 px-3.5 py-2.5 dark:border-emerald-800/45 dark:border-l-emerald-400 dark:bg-emerald-950/20">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
            <Lightbulb className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <span>{t('models.section.bestForTitle')}</span>
          </div>
          <p className="mt-1 text-[13px] font-medium leading-relaxed text-foreground">{bestFor}</p>
        </div>

        {/* Section 2: What it does + 3 Highlights */}
        <div className="space-y-2">
          <div className="text-[11px] font-semibold tracking-wide text-muted-foreground">
            {t('models.section.whatItDoes')}
          </div>
          <p className="text-[13px] leading-relaxed text-muted-foreground">{whatItDoes}</p>
          {highlights.length > 0 && (
            <ul className="space-y-1.5 pt-0.5">
              {highlights.slice(0, 3).map((point, index) => (
                <li
                  key={index}
                  className="flex items-start gap-2 text-xs leading-relaxed text-foreground/90"
                >
                  <span className="mt-[6px] size-1.5 shrink-0 rounded-full bg-emerald-500/80 dark:bg-emerald-400/80" />
                  <span className="min-w-0 flex-1">{point}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Section 3: Balanced 2-Column Mini-Grid (How to Use + Pricing) */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="flex flex-col justify-between rounded-xl border border-border/60 bg-muted/35 p-3 dark:bg-zinc-900/50">
            <div className="space-y-1">
              <div className="text-[11px] font-semibold text-muted-foreground">
                {t('models.section.howToUse')}
              </div>
              <p className="text-xs leading-relaxed text-foreground/85">{howToUse}</p>
            </div>
            {model.platforms.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1">
                {model.platforms.map((platform) => {
                  const key = getPlatformLabelKey(platform);
                  return (
                    <span
                      key={platform}
                      className="inline-flex h-5 items-center rounded-md border border-border/70 bg-background/80 px-1.5 text-[11px] font-medium text-muted-foreground dark:bg-zinc-800/80"
                    >
                      {key ? t(key) : platform}
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-border/60 bg-muted/35 p-3 dark:bg-zinc-900/50">
            <div className="text-[11px] font-semibold text-muted-foreground">
              {t('models.section.pricing')}
            </div>
            <p className="mt-1 text-xs font-semibold leading-snug text-foreground">
              {priceSummary}
            </p>
            <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
              {priceDetail}
            </p>
          </div>
        </div>
      </div>

      {/* Footer Action Bar */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={model.officialUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className={cn(
              buttonVariants({ variant: 'default', size: 'sm' }),
              'h-8 gap-1.5 px-3 text-xs',
            )}
          >
            <span>{t('models.action.openOfficial')}</span>
            <ExternalLink className="size-3.5" />
          </a>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              onCopyPitch();
            }}
            className={cn(
              'h-8 gap-1.5 px-3 text-xs',
              copied &&
                'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 hover:text-emerald-700 dark:text-emerald-400',
            )}
          >
            {copied ? (
              <Check className="size-3.5" />
            ) : (
              <Copy className="size-3.5 text-muted-foreground" />
            )}
            <span>{copied ? t('common.copied') : t('models.action.copyPitch')}</span>
          </Button>
        </div>

        {hasValidRelatedItemId(model.relatedItemId) ? (
          <Link
            to={`/items/${model.relatedItemId}`}
            state={itemLinkState}
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <span>{t('models.action.deepDive')}</span>
            <ArrowRight className="size-3.5" />
          </Link>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenDetail();
            }}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <span>{t('models.action.viewDetails')}</span>
            <ArrowRight className="size-3.5" />
          </button>
        )}
      </div>
    </article>
  );
}

function ModelsComparisonTable({
  models,
  locale,
  itemLinkState,
  onOpenDetail,
}: {
  models: ConsumerModelCard[];
  locale: Locale;
  itemLinkState: ItemNavigationState;
  onOpenDetail: (model: ConsumerModelCard) => void;
}) {
  const { t } = useI18n();
  const isZh = locale === 'zh-CN';

  return (
    <Card className="overflow-hidden rounded-2xl p-0 shadow-xs" data-testid="models-comparison-table">
      {/* Mobile (< md): Clean Stacked Compact List Rows with 0px Horizontal Overflow */}
      <div className="divide-y divide-border/70 md:hidden" data-testid="models-mobile-list">
        {models.map((model) => {
          const tagline = isZh ? model.taglineZh : model.taglineEn;
          const bestFor = isZh ? model.bestForZh : model.bestForEn;
          const priceSummary = isZh ? model.priceSummaryZh : model.priceSummaryEn;
          const pricingBadge = getPricingBadgeMeta(model.pricingTier);

          return (
            <div
              key={model.slug}
              data-model-slug={model.slug}
              role="button"
              tabIndex={0}
              onClick={() => {
                if (window.getSelection()?.toString()) return;
                onOpenDetail(model);
              }}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onOpenDetail(model);
                }
              }}
              className="group cursor-pointer space-y-2.5 px-3.5 py-3.5 transition-colors hover:bg-muted/45 active:bg-muted/60 outline-none focus-visible:bg-muted/50"
            >
              {/* Row 1: Logo + Name + Vendor/Date + Compact Access Pill */}
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-2.5">
                  <ModelVendorLogo
                    slug={model.slug}
                    vendor={model.vendor}
                    fallbackBadge={model.vendorBadge}
                    size="sm"
                    className="mt-0.5"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[14px] font-semibold leading-snug text-foreground transition-colors group-hover:text-emerald-700 group-hover:underline group-hover:underline-offset-2 dark:group-hover:text-emerald-400">
                        {model.name}
                      </span>
                      {model.isNew && (
                        <span className="inline-flex h-4 items-center rounded-full border border-blue-500/25 bg-blue-500/[0.08] px-1.5 text-[10px] font-semibold leading-none text-blue-700 dark:border-blue-400/25 dark:bg-blue-400/12 dark:text-blue-300">
                          {t('models.badge.newShort')}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      {model.vendor} · {formatReleasedMonth(model.releasedAt, locale)}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                  <span
                    className={cn(
                      'inline-flex h-5 items-center rounded-full border px-2 text-[10px] font-medium leading-none',
                      model.accessType === 'direct_cn'
                        ? 'border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/12 dark:text-emerald-300'
                        : 'border-amber-500/25 bg-amber-500/[0.08] text-amber-700 dark:border-amber-400/25 dark:bg-amber-400/12 dark:text-amber-300',
                    )}
                  >
                    {model.accessType === 'direct_cn'
                      ? t('models.badge.directCn')
                      : t('models.badge.overseas')}
                  </span>
                </div>
              </div>

              {/* Row 2: Plain-language Hook & Use Case */}
              <div className="space-y-1">
                <p className="text-[13px] font-medium leading-snug text-foreground">{tagline}</p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  <span className="font-medium text-emerald-700 dark:text-emerald-400">
                    {t('models.section.bestForLabel')}
                  </span>
                  {bestFor}
                </p>
              </div>

              {/* Row 3: Pricing + Quick Entry */}
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className={cn(
                      'inline-flex h-5 shrink-0 items-center rounded-full border px-2 text-[10px] font-medium leading-none',
                      pricingBadge.className,
                    )}
                  >
                    {t(pricingBadge.labelKey)}
                  </span>
                  <span className="truncate text-[11px] font-medium text-muted-foreground">
                    {priceSummary}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <a
                    href={model.officialUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className={cn(
                      buttonVariants({ variant: 'outline', size: 'xs' }),
                      'h-7 gap-1 px-2 text-[11px]',
                    )}
                  >
                    <span>{t('models.action.openOfficialShort')}</span>
                    <ExternalLink className="size-3" />
                  </a>
                  <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-muted-foreground group-hover:text-foreground">
                    <span>
                      {hasValidRelatedItemId(model.relatedItemId)
                        ? t('models.action.deepDive')
                        : t('models.action.viewDetails')}
                    </span>
                    <ArrowRight className="size-3" />
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop / Tablet (md+): Full Interactive Comparison Table */}
      <div className="fathom-scroll hidden w-full overflow-x-auto md:block">
        <table className="w-full min-w-[740px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-border bg-muted/45 text-[11px] font-semibold text-muted-foreground">
              <th className="px-4 py-3 font-semibold">{t('models.table.model')}</th>
              <th className="px-4 py-3 font-semibold">{t('models.table.bestAt')}</th>
              <th className="px-4 py-3 font-semibold">{t('models.table.accessAndPlatforms')}</th>
              <th className="px-4 py-3 font-semibold">{t('models.table.pricing')}</th>
              <th className="px-4 py-3 text-right font-semibold">{t('models.table.entry')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {models.map((model) => {
              const tagline = isZh ? model.taglineZh : model.taglineEn;
              const bestFor = isZh ? model.bestForZh : model.bestForEn;
              const priceSummary = isZh ? model.priceSummaryZh : model.priceSummaryEn;
              const pricingBadge = getPricingBadgeMeta(model.pricingTier);

              return (
                <tr
                  key={model.slug}
                  data-model-slug={model.slug}
                  tabIndex={0}
                  onClick={() => {
                    if (window.getSelection()?.toString()) return;
                    onOpenDetail(model);
                  }}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpenDetail(model);
                    }
                  }}
                  className="group cursor-pointer align-top transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
                >
                  {/* Column 1: Model */}
                  <td className="w-[210px] px-4 py-3.5">
                    <div className="flex items-start gap-2.5">
                      <ModelVendorLogo
                        slug={model.slug}
                        vendor={model.vendor}
                        fallbackBadge={model.vendorBadge}
                        size="sm"
                        className="mt-0.5"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-foreground transition-colors group-hover:text-emerald-700 group-hover:underline group-hover:underline-offset-2 dark:group-hover:text-emerald-400">
                            {model.name}
                          </span>
                          {model.isNew && (
                            <span className="inline-flex h-4 items-center rounded-full border border-blue-500/25 bg-blue-500/[0.08] px-1.5 text-[10px] font-semibold leading-none text-blue-700 dark:border-blue-400/25 dark:bg-blue-400/12 dark:text-blue-300">
                              {t('models.badge.newShort')}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {model.vendor} · {formatReleasedMonth(model.releasedAt, locale)}
                        </div>
                      </div>
                    </div>
                  </td>

                  {/* Column 2: Best At */}
                  <td className="max-w-[280px] px-4 py-3.5">
                    <p className="font-medium leading-relaxed text-foreground">{tagline}</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                      <span className="font-medium text-emerald-700 dark:text-emerald-400">
                        {t('models.section.bestForLabel')}
                      </span>
                      {bestFor}
                    </p>
                  </td>

                  {/* Column 3: Access & Platforms */}
                  <td className="w-[170px] px-4 py-3.5">
                    <span
                      className={cn(
                        'inline-flex h-5 items-center rounded-full border px-2 text-[11px] font-medium leading-none',
                        model.accessType === 'direct_cn'
                          ? 'border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/12 dark:text-emerald-300'
                          : 'border-amber-500/25 bg-amber-500/[0.08] text-amber-700 dark:border-amber-400/25 dark:bg-amber-400/12 dark:text-amber-300',
                      )}
                    >
                      {model.accessType === 'direct_cn'
                        ? t('models.badge.directCn')
                        : t('models.badge.overseas')}
                    </span>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {model.platforms.map((platform) => {
                        const key = getPlatformLabelKey(platform);
                        return (
                          <span
                            key={platform}
                            className="inline-flex h-5 items-center rounded-md border border-border/70 bg-muted/40 px-1.5 text-[10px] font-medium text-muted-foreground"
                          >
                            {key ? t(key) : platform}
                          </span>
                        );
                      })}
                    </div>
                  </td>

                  {/* Column 4: Pricing */}
                  <td className="w-[175px] px-4 py-3.5">
                    <p className="font-medium leading-snug text-foreground">{priceSummary}</p>
                    <span
                      className={cn(
                        'mt-1.5 inline-flex h-5 items-center rounded-full border px-2 text-[10px] font-medium leading-none',
                        pricingBadge.className,
                      )}
                    >
                      {t(pricingBadge.labelKey)}
                    </span>
                  </td>

                  {/* Column 5: Entry */}
                  <td className="w-[115px] px-4 py-3.5 text-right">
                    <div className="flex flex-col items-end gap-1.5">
                      <a
                        href={model.officialUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className={cn(
                          buttonVariants({ variant: 'outline', size: 'xs' }),
                          'h-7 gap-1 px-2.5 text-xs',
                        )}
                      >
                        <span>{t('models.action.openOfficialShort')}</span>
                        <ExternalLink className="size-3" />
                      </a>
                      {hasValidRelatedItemId(model.relatedItemId) ? (
                        <Link
                          to={`/items/${model.relatedItemId}`}
                          state={itemLinkState}
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                        >
                          <span>{t('models.action.deepDive')}</span>
                          <ArrowRight className="size-3" />
                        </Link>
                      ) : (
                        <span className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground transition-colors group-hover:text-foreground">
                          <span>{t('models.action.viewDetails')}</span>
                          <ArrowRight className="size-3" />
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function ModelDetailDialog({
  model,
  locale,
  copied,
  onCopyPitch,
  onClose,
}: {
  model: ConsumerModelCard;
  locale: Locale;
  copied: boolean;
  onCopyPitch: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const isZh = locale === 'zh-CN';
  const tagline = isZh ? model.taglineZh : model.taglineEn;
  const whatItDoes = isZh ? model.whatItDoesZh : model.whatItDoesEn;
  const highlights = isZh ? model.highlightsZh : model.highlightsEn;
  const howToUse = isZh ? model.howToUseZh : model.howToUseEn;
  const priceSummary = isZh ? model.priceSummaryZh : model.priceSummaryEn;
  const priceDetail = isZh ? model.priceDetailZh : model.priceDetailEn;
  const bestFor = isZh ? model.bestForZh : model.bestForEn;
  const releasedLabel = formatReleasedMonth(model.releasedAt, locale);
  const pricingBadge = getPricingBadgeMeta(model.pricingTier);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="fathom-scroll max-h-[85vh] max-w-xl gap-4 overflow-y-auto rounded-2xl p-5 sm:p-6"
        closeLabel={t('models.dialog.closeLabel')}
        data-testid="model-detail-dialog"
      >
        <DialogHeader className="space-y-3 pr-7 text-left">
          <div className="flex items-start gap-3">
            <ModelVendorLogo
              slug={model.slug}
              vendor={model.vendor}
              fallbackBadge={model.vendorBadge}
              size="md"
            />
            <div className="min-w-0 flex-1">
              <DialogTitle className="text-lg font-bold leading-snug tracking-tight text-foreground">
                {model.name}
              </DialogTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {model.vendor} · {releasedLabel}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {model.isNew && (
                  <span className="inline-flex h-5 items-center rounded-full border border-blue-500/25 bg-blue-500/[0.08] px-2 text-[11px] font-medium leading-none text-blue-700 dark:border-blue-400/25 dark:bg-blue-400/12 dark:text-blue-300">
                    {t('models.badge.new')}
                  </span>
                )}
                <span
                  className={cn(
                    'inline-flex h-5 items-center rounded-full border px-2 text-[11px] font-medium leading-none',
                    model.accessType === 'direct_cn'
                      ? 'border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/12 dark:text-emerald-300'
                      : 'border-amber-500/25 bg-amber-500/[0.08] text-amber-700 dark:border-amber-400/25 dark:bg-amber-400/12 dark:text-amber-300',
                  )}
                >
                  {model.accessType === 'direct_cn'
                    ? t('models.badge.directCn')
                    : t('models.badge.overseas')}
                </span>
                <span
                  className={cn(
                    'inline-flex h-5 items-center rounded-full border px-2 text-[11px] font-medium leading-none',
                    pricingBadge.className,
                  )}
                >
                  {t(pricingBadge.labelKey)}
                </span>
              </div>
            </div>
          </div>

          <DialogDescription className="text-sm font-medium leading-relaxed text-foreground">
            {tagline}
          </DialogDescription>
        </DialogHeader>

        {/* Flagship Prominent "What You Can Use It For" Callout */}
        <div
          data-testid="model-dialog-use-case"
          className="rounded-xl border border-emerald-200/80 border-l-4 border-l-emerald-500 bg-emerald-50/60 p-4 sm:p-5 dark:border-emerald-800/50 dark:border-l-emerald-400 dark:bg-emerald-950/25"
        >
          <div className="flex items-center gap-2 text-xs font-semibold tracking-tight text-emerald-800 dark:text-emerald-300">
            <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300">
              <Lightbulb className="size-3.5" aria-hidden="true" />
            </span>
            <span>{t('models.section.bestForTitle')}</span>
          </div>
          <p className="mt-2.5 text-[15px] font-medium leading-relaxed text-foreground sm:text-base">
            {bestFor}
          </p>
          <p className="mt-2 text-sm leading-relaxed text-foreground/85">{whatItDoes}</p>
        </div>

        {/* Highlights */}
        {highlights.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-semibold text-muted-foreground">
              {t('models.section.highlights')}
            </div>
            <ul className="space-y-1.5">
              {highlights.map((point, index) => (
                <li
                  key={index}
                  className="flex items-start gap-2.5 text-[13px] leading-relaxed text-foreground/90"
                >
                  <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-emerald-500/80 dark:bg-emerald-400/80" />
                  <span className="min-w-0 flex-1">{point}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* How to Use + Pricing */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col justify-between rounded-xl border border-border/70 bg-muted/35 p-3.5 dark:bg-zinc-900/55">
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-muted-foreground">
                {t('models.section.howToUse')}
              </div>
              <p className="text-[13px] leading-relaxed text-foreground/90">{howToUse}</p>
            </div>
            {model.platforms.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1">
                {model.platforms.map((platform) => {
                  const key = getPlatformLabelKey(platform);
                  return (
                    <span
                      key={platform}
                      className="inline-flex h-5 items-center rounded-md border border-border/70 bg-background/85 px-2 text-[11px] font-medium text-muted-foreground dark:bg-zinc-800/85"
                    >
                      {key ? t(key) : platform}
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-border/70 bg-muted/35 p-3.5 dark:bg-zinc-900/55">
            <div className="text-xs font-semibold text-muted-foreground">
              {t('models.section.pricing')}
            </div>
            <p className="mt-1.5 text-sm font-semibold leading-snug text-foreground">
              {priceSummary}
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{priceDetail}</p>
          </div>
        </div>

        <DialogFooter className="border-t border-border/70 pt-3.5 sm:justify-between">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onCopyPitch}
            className={cn(
              'gap-1.5',
              copied &&
                'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 hover:text-emerald-700 dark:text-emerald-400',
            )}
          >
            {copied ? (
              <Check className="size-3.5" />
            ) : (
              <Copy className="size-3.5 text-muted-foreground" />
            )}
            <span>{copied ? t('common.copied') : t('models.action.copyPitch')}</span>
          </Button>

          <a
            href={model.officialUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(buttonVariants({ variant: 'default', size: 'sm' }), 'gap-1.5')}
          >
            <span>{t('models.action.openOfficial')}</span>
            <ExternalLink className="size-3.5" />
          </a>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default ModelsGuidePage;
