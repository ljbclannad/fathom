import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowUp,
  Calendar,
  Check,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Link2,
  Share2,
  Sparkles,
  Star,
  Trophy,
} from 'lucide-react';
import { api } from '../lib/api';
import { copyTextToClipboard } from '../lib/clipboard';
import { useI18n } from '../lib/i18n';
import {
  formatCompactRelativeDate,
  getPackLabel,
  STARTER_PACKS,
} from '../lib/packs';
import { useReadState } from '../lib/readState';
import { buildItemLinkState } from '../lib/navigation';
import { usePageMeta } from '../lib/usePageMeta';
import {
  buildWeeklyMarkdown,
  formatReadableDateRange,
} from '../lib/sharePoster';
import {
  formatCompactNumber,
  formatShortSourceName,
  getLocalizedHighlights,
  getLocalizedSummary,
  getLocalizedTitle,
  getSecondaryTitle,
  getSemanticCategory,
} from '../lib/signals';
import { cn } from '../lib/utils';
import type { ItemCard } from '../types';
import { FathomMascot } from '../components/FathomMascot';
import {
  hasResonanceData,
  ResonanceBadgeChip,
  ResonanceRelatedList,
} from '../components/ResonancePanel';
import { SourceAvatar } from '../components/SourceAvatar';

const SharePosterDialog = lazy(() =>
  import('../components/SharePosterDialog').then((m) => ({ default: m.SharePosterDialog })),
);
import {
  Badge,
  Button,
  buttonVariants,
  Card,
  Skeleton,
} from '../components/ui';

const PUBLIC_WEEKLY_URL = 'https://radar.manbangbang.com/weekly';

export function WeeklyTopPage() {
  const { locale, t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialPack = searchParams.get('pack') || 'all';
  const [selectedPack, setSelectedPack] = useState<string>(initialPack);

  const [weeklyPosterOpen, setWeeklyPosterOpen] = useState(false);
  const [shareItem, setShareItem] = useState<ItemCard | null>(null);
  const [copiedKind, setCopiedKind] = useState<'md' | 'link' | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const paramPack = searchParams.get('pack') || 'all';
    if (paramPack !== selectedPack) {
      setSelectedPack(paramPack);
    }
  }, [searchParams, selectedPack]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleSelectPack = (packCode: string) => {
    setSelectedPack(packCode);
    const next = new URLSearchParams(searchParams);
    if (packCode === 'all') {
      next.delete('pack');
    } else {
      next.set('pack', packCode);
    }
    setSearchParams(next, { replace: true });
  };

  const {
    data: weekly,
    isLoading,
    error,
  } = useQuery({
    queryKey: ['weekly-top', selectedPack],
    queryFn: () =>
      api.fetchWeeklyTop({
        days: 7,
        limit: 10,
        pack: selectedPack === 'all' ? null : selectedPack,
      }),
    staleTime: 3 * 60 * 1000,
    retry: 1,
  });

  const packCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of weekly?.packBreakdown ?? []) {
      map.set(entry.packCode, entry.count);
    }
    return map;
  }, [weekly?.packBreakdown]);

  const flashCopied = (kind: 'md' | 'link') => {
    setCopiedKind(kind);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedKind(null);
      copyTimerRef.current = null;
    }, 1500);
  };

  const handleCopyMarkdown = async () => {
    if (!weekly) return;
    const md = buildWeeklyMarkdown(weekly, locale);
    const ok = await copyTextToClipboard(md);
    if (ok) flashCopied('md');
  };

  const handleCopyLink = async () => {
    const url =
      selectedPack !== 'all'
        ? `${PUBLIC_WEEKLY_URL}?pack=${encodeURIComponent(selectedPack)}`
        : PUBLIC_WEEKLY_URL;
    const ok = await copyTextToClipboard(url);
    if (ok) flashCopied('link');
  };

  const dateRangeLabel = weekly
    ? formatReadableDateRange(weekly.weekStart, weekly.weekEnd, locale)
    : '';

  usePageMeta({
    title:
      locale === 'zh-CN'
        ? dateRangeLabel
          ? `本周必读 Top 10（${dateRangeLabel}）— Fathom AI 工程与开发者信号雷达`
          : '本周必读 Top 10 — Fathom AI 工程与开发者信号雷达'
        : dateRangeLabel
          ? `Weekly Top 10 (${dateRangeLabel}) — Fathom`
          : 'Weekly Top 10 AI & Dev Signals — Fathom',
    description:
      locale === 'zh-CN'
        ? '过去 7 天精选 AI 工程、Agent、MCP 与开发者高分必读 Top 10 信号汇总。'
        : 'Top 10 highest-signal AI engineering, Agent, MCP, and developer picks from the past 7 days.',
    canonicalPath: '/weekly',
  });

  return (
    <div className="space-y-5">
      {/* Editorial Summary Banner + One-Click Share Actions */}
      <Card className="gap-4 p-4 shadow-xs sm:p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-700 ring-1 ring-emerald-500/20 dark:bg-emerald-400/15 dark:text-emerald-300 dark:ring-emerald-400/25">
                <Trophy className="size-4" />
              </span>
              <h2 className="text-lg font-bold tracking-tight text-foreground sm:text-xl">
                {t('weekly.title')}
              </h2>
              {dateRangeLabel && (
                <Badge
                  variant="secondary"
                  className="h-5 gap-1 rounded-full border-emerald-500/25 bg-emerald-500/[0.08] px-2 font-mono text-[11px] font-medium text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/10 dark:text-emerald-300"
                >
                  <Calendar className="size-3" />
                  <span>{dateRangeLabel}</span>
                </Badge>
              )}
              <Badge
                variant="outline"
                className="hidden h-5 rounded-full px-2 text-[11px] text-muted-foreground sm:inline-flex"
              >
                {t('weekly.dedupBadge')}
              </Badge>
            </div>

            <p className="text-xs leading-relaxed text-muted-foreground sm:text-[13px]">
              {weekly
                ? t('weekly.statsLine', {
                    total: weekly.totalSignals,
                    mustRead: weekly.mustReadCount,
                  })
                : t('weekly.subtitle')}
            </p>
          </div>

          {/* 3 Prominent One-Click Share Actions */}
          <div className="flex flex-wrap items-center gap-2 md:shrink-0">
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={() => setWeeklyPosterOpen(true)}
              disabled={!weekly || weekly.items.length === 0}
              className="h-9 gap-1.5 px-3 md:h-8"
              data-testid="weekly-generate-poster-btn"
            >
              <ImageIcon className="size-3.5" />
              <span>{t('weekly.generatePoster')}</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleCopyMarkdown()}
              disabled={!weekly || weekly.items.length === 0}
              className={cn(
                'h-9 gap-1.5 px-3 md:h-8',
                copiedKind === 'md' &&
                  'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 hover:text-emerald-700 dark:text-emerald-400',
              )}
            >
              {copiedKind === 'md' ? (
                <Check className="size-3.5" />
              ) : (
                <Copy className="size-3.5 text-muted-foreground" />
              )}
              <span>
                {copiedKind === 'md' ? t('common.copied') : t('weekly.copyMarkdown')}
              </span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleCopyLink()}
              className={cn(
                'h-9 gap-1.5 px-3 md:h-8',
                copiedKind === 'link' &&
                  'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 hover:text-emerald-700 dark:text-emerald-400',
              )}
            >
              {copiedKind === 'link' ? (
                <Check className="size-3.5" />
              ) : (
                <Link2 className="size-3.5 text-muted-foreground" />
              )}
              <span>
                {copiedKind === 'link' ? t('common.copied') : t('weekly.copyLink')}
              </span>
            </Button>
          </div>
        </div>

        {/* Compact Pack Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-border/80 pt-3">
          <button
            type="button"
            onClick={() => handleSelectPack('all')}
            aria-pressed={selectedPack === 'all'}
            className={cn(
              'inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
              selectedPack === 'all'
                ? 'border-foreground bg-foreground text-background'
                : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            <span>{t('weekly.allPacks')}</span>
            {weekly && (
              <span
                className={cn(
                  'font-mono text-[11px] tabular-nums',
                  selectedPack === 'all' ? 'opacity-80' : 'text-muted-foreground/80',
                )}
              >
                {weekly.totalSignals}
              </span>
            )}
          </button>

          {STARTER_PACKS.map((pack) => {
            const active = selectedPack === pack.code;
            const count = packCountMap.get(pack.code);
            return (
              <button
                key={pack.code}
                type="button"
                onClick={() => handleSelectPack(pack.code)}
                aria-pressed={active}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                  active
                    ? 'border-foreground bg-foreground text-background'
                    : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <span>{getPackLabel(pack.code, locale)}</span>
                {typeof count === 'number' && count > 0 && (
                  <span
                    className={cn(
                      'font-mono text-[11px] tabular-nums',
                      active ? 'opacity-80' : 'text-muted-foreground/80',
                    )}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </Card>

      {/* Error State */}
      {error && (
        <Card className="flex-row items-center gap-3 border-destructive/30 bg-destructive/5 p-4 text-xs text-destructive shadow-xs">
          <AlertCircle className="size-4 shrink-0" />
          <span>{t('weekly.loadError')}</span>
        </Card>
      )}

      {/* Loading Skeleton */}
      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, idx) => (
            <Card key={idx} className="gap-3 p-4 shadow-xs sm:p-5">
              <div className="flex items-start gap-3.5">
                <Skeleton className="size-9 shrink-0 rounded-lg" />
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <Skeleton className="size-5 rounded-full" />
                    <Skeleton className="h-4 w-28" />
                    <Skeleton className="h-4 w-16 rounded-full" />
                    <Skeleton className="ml-auto h-5 w-11 rounded-md" />
                  </div>
                  <Skeleton className="h-5 w-4/5" />
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-2/3" />
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : !weekly || weekly.items.length === 0 ? (
        /* Empty State */
        <Card className="items-center gap-3 px-6 py-12 text-center shadow-xs">
          <FathomMascot variant="radar" size="md" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">{t('weekly.emptyTitle')}</p>
            <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
              {t('weekly.emptyDesc')}
            </p>
          </div>
          <div className="pt-1">
            <Link
              to="/"
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'gap-1.5')}
            >
              <Sparkles className="size-3.5" />
              <span>{t('weekly.browseAll')}</span>
            </Link>
          </div>
        </Card>
      ) : (
        /* Ranked Top 10 Editorial Cards */
        <ol className="space-y-3" aria-label={t('weekly.title')}>
          {weekly.items.map((item, idx) => (
            <WeeklyRankCard
              key={item.id}
              item={item}
              rank={idx + 1}
              onShareCard={() => setShareItem(item)}
            />
          ))}
        </ol>
      )}

      {/* Weekly Poster Modal */}
      {weekly && weeklyPosterOpen && (
        <Suspense fallback={null}>
          <SharePosterDialog
            open={weeklyPosterOpen}
            onOpenChange={setWeeklyPosterOpen}
            mode="weekly"
            weekly={weekly}
          />
        </Suspense>
      )}

      {/* Single-Item Share Card Modal */}
      {shareItem && (
        <Suspense fallback={null}>
          <SharePosterDialog
            open={Boolean(shareItem)}
            onOpenChange={(nextOpen) => {
              if (!nextOpen) setShareItem(null);
            }}
            mode="item"
            item={shareItem}
          />
        </Suspense>
      )}
    </div>
  );
}

function WeeklyRankCard({
  item,
  rank,
  onShareCard,
}: {
  item: ItemCard;
  rank: number;
  onShareCard: () => void;
}) {
  const { locale, t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const itemLinkState = useMemo(
    () => buildItemLinkState(location.pathname, location.search),
    [location.pathname, location.search],
  );
  const { isItemRead, markItemRead } = useReadState();
  const [relatedExpanded, setRelatedExpanded] = useState(false);
  const rankStr = String(rank).padStart(2, '0');
  const isTop3 = rank <= 3;
  const isRead = isItemRead(item);
  const showResonance = hasResonanceData(item);

  const primaryTitle = getLocalizedTitle(item, locale);
  const secondaryTitle = getSecondaryTitle(item, locale);
  const shortSource = formatShortSourceName(item.sourceName, locale);
  const category = getSemanticCategory(item, locale);
  const summary = getLocalizedSummary(item, locale, 260);
  const highlights = getLocalizedHighlights(item, locale, 3);
  const relativeDate = formatCompactRelativeDate(item.publishedAt || item.fetchedAt, locale);

  const score =
    typeof item.analysis?.score === 'number'
      ? Math.max(0, Math.min(100, Math.round(item.analysis.score)))
      : 0;
  const scoreClass =
    score >= 75
      ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/12 dark:text-emerald-300'
      : score >= 55
        ? 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:border-amber-400/25 dark:bg-amber-400/12 dark:text-amber-300'
        : 'border-border bg-muted text-muted-foreground';

  const stars = typeof item.metadata?.stars === 'number' ? item.metadata.stars : null;
  const hnPoints = typeof item.metadata?.hn_points === 'number' ? item.metadata.hn_points : null;
  const hfUpvotes = typeof item.metadata?.upvotes === 'number' ? item.metadata.upvotes : null;

  return (
    <li>
      <Card
        data-item-id={item.id}
        data-read={isRead ? 'true' : 'false'}
        onClick={() => {
          if (window.getSelection()?.toString()) return;
          markItemRead(item.id, true);
          navigate(`/items/${item.id}`, { state: itemLinkState });
        }}
        className={cn(
          'group cursor-pointer gap-0 p-4 shadow-xs transition-[opacity,background-color,border-color] duration-200 hover:border-foreground/25 sm:p-5',
          isRead && 'opacity-55 hover:opacity-95 bg-muted/20 dark:bg-zinc-900/40',
        )}
      >
        <div className="flex items-start gap-3 sm:gap-4">
          {/* Editorial Rank Badge */}
          <div
            className={cn(
              'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border font-mono text-sm font-bold tabular-nums sm:size-10 sm:text-base',
              isTop3
                ? 'border-emerald-500/30 bg-emerald-500 text-white shadow-xs dark:border-emerald-400/30 dark:bg-emerald-500 dark:text-white'
                : 'border-border bg-muted/70 text-muted-foreground',
            )}
            aria-label={`#${rank}`}
          >
            {rankStr}
          </div>

          {/* Main Content Column */}
          <div className="min-w-0 flex-1 space-y-2.5">
            {/* Top Meta Row: SourceAvatar + Source + Category Pill + Date + Quiet Read Check + Score */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
                <SourceAvatar item={item} />
                <span
                  className="max-w-[170px] truncate text-xs font-medium text-muted-foreground sm:max-w-none"
                  title={item.sourceName}
                >
                  {shortSource}
                </span>
                <span
                  className={cn(
                    'inline-flex h-5 items-center rounded-full px-2 text-[11px] font-medium leading-none',
                    category.className,
                  )}
                >
                  {category.label}
                </span>
                {relativeDate && (
                  <span className="text-[11px] text-muted-foreground/80">{relativeDate}</span>
                )}
                {isRead && (
                  <Check
                    className="size-3 shrink-0 text-muted-foreground/60"
                    aria-label={t('feed.read')}
                  />
                )}
              </div>

              <span
                className={cn(
                  'inline-flex h-6 shrink-0 items-center rounded-md border px-2 font-mono text-xs font-semibold tabular-nums',
                  scoreClass,
                )}
                title={t('badge.scoreTitle', { score })}
              >
                {score}
              </span>
            </div>

            {/* Localized Headline + Subtle Original Secondary Title */}
            <div className="space-y-0.5">
              <Link
                to={`/items/${item.id}`}
                state={itemLinkState}
                onClick={(e) => {
                  e.stopPropagation();
                  markItemRead(item.id, true);
                }}
                className={cn(
                  'block text-[15px] leading-snug tracking-tight transition-colors hover:text-emerald-700 hover:underline hover:underline-offset-2 group-hover:text-emerald-700 dark:hover:text-emerald-400 dark:group-hover:text-emerald-400 sm:text-base',
                  isRead ? 'font-medium text-muted-foreground' : 'font-semibold text-foreground',
                )}
              >
                {primaryTitle}
              </Link>
              {secondaryTitle && (
                <p className="line-clamp-1 text-xs text-muted-foreground/85">{secondaryTitle}</p>
              )}
            </div>

            {/* Relaxed 2-3 Line Summary */}
            {summary && (
              <p className="line-clamp-3 text-[13px] leading-relaxed text-muted-foreground">
                {summary}
              </p>
            )}

            {/* Subtle Top 2-3 Highlights */}
            {highlights.length > 0 && (
              <ul className="space-y-1 rounded-md border border-border/60 bg-muted/35 px-3 py-2">
                {highlights.map((hl, i) => (
                  <li
                    key={i}
                    className="flex items-start gap-2 text-xs leading-relaxed text-foreground/85"
                  >
                    <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-emerald-500/80 dark:bg-emerald-400/80" />
                    <span className="min-w-0 flex-1">{hl}</span>
                  </li>
                ))}
              </ul>
            )}

            {/* Bottom Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex min-w-0 flex-wrap items-center gap-2.5 text-xs text-muted-foreground">
                {showResonance && (
                  <ResonanceBadgeChip
                    item={item}
                    expanded={relatedExpanded}
                    onToggle={() => setRelatedExpanded((v) => !v)}
                  />
                )}
                {stars !== null && stars > 0 && (
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                    <Star className="size-3.5 fill-amber-400/80 text-amber-500" />
                    <span>{formatCompactNumber(stars)}</span>
                  </span>
                )}
                {hnPoints !== null && hnPoints > 0 && (
                  <span className="inline-flex items-center gap-0.5 font-mono tabular-nums">
                    <ArrowUp className="size-3.5 text-orange-500" />
                    <span>{t('feed.hnPoints', { points: hnPoints })}</span>
                  </span>
                )}
                {hfUpvotes !== null && hfUpvotes > 0 && (
                  <span className="inline-flex items-center gap-0.5 font-mono tabular-nums">
                    <ArrowUp className="size-3.5 text-violet-500" />
                    <span>{t('feed.hfUpvotes', { count: hfUpvotes })}</span>
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1">
                <a
                  href={item.canonicalUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => {
                    e.stopPropagation();
                    markItemRead(item.id, true);
                  }}
                  className={cn(
                    buttonVariants({ variant: 'ghost', size: 'xs' }),
                    'h-7 gap-1 px-2 text-muted-foreground hover:text-foreground',
                  )}
                >
                  <span>{t('weekly.openOriginal')}</span>
                  <ExternalLink className="size-3" />
                </a>

                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={(e) => {
                    e.stopPropagation();
                    onShareCard();
                  }}
                  className="h-7 gap-1 px-2 text-muted-foreground hover:text-foreground"
                  title={t('share.cardButtonTitle')}
                >
                  <Share2 className="size-3" />
                  <span>{t('weekly.shareCard')}</span>
                </Button>

                <Link
                  to={`/items/${item.id}`}
                  state={itemLinkState}
                  onClick={(e) => {
                    e.stopPropagation();
                    markItemRead(item.id, true);
                  }}
                  className={cn(
                    buttonVariants({ variant: 'secondary', size: 'xs' }),
                    'h-7 px-2.5 font-medium',
                  )}
                >
                  {t('weekly.details')}
                </Link>
              </div>
            </div>

            {relatedExpanded && (item.relatedSignals?.length ?? 0) > 0 && (
              <ResonanceRelatedList item={item} variant="inline" className="mt-2" />
            )}
          </div>
        </div>
      </Card>
    </li>
  );
}
