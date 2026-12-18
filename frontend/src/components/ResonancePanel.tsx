import { Link, useLocation } from 'react-router-dom';
import { ArrowUpRight, ChevronDown, MessageSquare, Radio } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { buildItemLinkState } from '../lib/navigation';
import { formatCompactRelativeDate, formatDateTime, formatShortDate } from '../lib/packs';
import { formatShortSourceName } from '../lib/signals';
import { cn } from '../lib/utils';
import type { ItemCard, RelatedSignal } from '../types';
import { SourceAvatar } from './SourceAvatar';

export function hasResonanceData(item: Pick<ItemCard, 'resonanceCount' | 'relatedSignals'>): boolean {
  const resonanceCount = item.resonanceCount ?? 1;
  const relatedCount = item.relatedSignals?.length ?? 0;
  return resonanceCount >= 2 || relatedCount > 0;
}

export function ResonanceBoostPill({
  resonanceBoost,
  resonanceCount,
  className,
}: {
  resonanceBoost?: number;
  resonanceCount?: number;
  className?: string;
}) {
  const { t } = useI18n();
  const boost = resonanceBoost ?? 0;
  if (boost <= 0) return null;

  const count = resonanceCount ?? 1;
  const tooltip =
    count >= 2
      ? t('resonance.boostTooltip', { boost, count })
      : t('resonance.boostTooltipSimple', { boost });

  return (
    <span
      title={tooltip}
      className={cn(
        'inline-flex h-5 shrink-0 items-center gap-1 rounded-full border border-emerald-500/20 bg-emerald-500/[0.08] px-1.5 font-mono text-[10.5px] font-medium leading-none tabular-nums text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/12 dark:text-emerald-300',
        className,
      )}
    >
      <Radio className="size-2.5 shrink-0 opacity-85" aria-hidden="true" />
      <span>{t('resonance.boostShort', { boost })}</span>
    </span>
  );
}

export function ResonanceBadgeChip({
  item,
  expanded = false,
  onToggle,
  compact = false,
  className,
}: {
  item: Pick<ItemCard, 'resonanceCount' | 'resonanceBoost' | 'relatedSignals'>;
  expanded?: boolean;
  onToggle?: () => void;
  compact?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const resonanceCount = item.resonanceCount ?? 1;
  const resonanceBoost = item.resonanceBoost ?? 0;
  const relatedCount = item.relatedSignals?.length ?? 0;

  if (resonanceCount < 2 && relatedCount === 0) {
    return null;
  }

  const isMultiSource = resonanceCount >= 2;
  const sourcesLabel = isMultiSource
    ? t('resonance.sourcesCount', { count: resonanceCount })
    : null;
  const relatedLabel =
    relatedCount > 0
      ? compact
        ? t('resonance.relatedCountCompact', { count: relatedCount })
        : t('resonance.relatedCount', { count: relatedCount })
      : null;

  const label =
    sourcesLabel && relatedLabel
      ? `${sourcesLabel} · ${relatedLabel}`
      : sourcesLabel || relatedLabel || '';

  const tooltip =
    isMultiSource && resonanceBoost > 0
      ? t('resonance.boostTooltip', { boost: resonanceBoost, count: resonanceCount })
      : label;

  const interactive = Boolean(onToggle && relatedCount > 0);
  const baseClass = cn(
    'inline-flex min-w-0 max-w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] leading-none transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
    isMultiSource
      ? expanded
        ? 'bg-emerald-500/12 font-medium text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300'
        : 'bg-emerald-500/[0.07] font-medium text-emerald-700/90 hover:bg-emerald-500/14 hover:text-emerald-800 dark:bg-emerald-400/10 dark:text-emerald-300/90 dark:hover:bg-emerald-400/18 dark:hover:text-emerald-200'
      : expanded
        ? 'bg-muted font-medium text-foreground'
        : 'text-muted-foreground hover:bg-muted/75 hover:text-foreground',
    className,
  );

  const icon = isMultiSource ? (
    <Radio className="size-3 shrink-0 opacity-85" aria-hidden="true" />
  ) : (
    <MessageSquare className="size-3 shrink-0 opacity-75" aria-hidden="true" />
  );

  if (!interactive) {
    return (
      <span title={tooltip} className={baseClass}>
        {icon}
        <span className="truncate tabular-nums">{label}</span>
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggle?.();
      }}
      aria-expanded={expanded}
      aria-label={expanded ? t('resonance.collapseAria') : t('resonance.expandAria')}
      title={tooltip}
      className={cn(baseClass, 'cursor-pointer')}
    >
      {icon}
      <span className="truncate tabular-nums">{label}</span>
      <ChevronDown
        className={cn('size-3 shrink-0 opacity-75 transition-transform', expanded && 'rotate-180')}
        aria-hidden="true"
      />
    </button>
  );
}

function getRelatedSignalTitle(sig: RelatedSignal, locale: 'zh-CN' | 'en'): string {
  if (locale === 'zh-CN') {
    const zh = (sig.titleZh || '').trim();
    if (zh) return zh;
  }
  return sig.title;
}

function RelatedScorePill({ score }: { score: number }) {
  const rounded = Math.max(0, Math.min(100, Math.round(score)));
  const tone =
    rounded >= 75
      ? 'bg-emerald-500/10 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300'
      : rounded >= 55
        ? 'bg-amber-500/10 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300'
        : 'bg-muted text-muted-foreground';

  return (
    <span
      className={cn(
        'inline-flex h-4 min-w-[22px] shrink-0 items-center justify-center rounded px-1 font-mono text-[10px] font-semibold leading-none tabular-nums',
        tone,
      )}
    >
      {rounded}
    </span>
  );
}

export function ResonanceRelatedList({
  item,
  variant = 'panel',
  className,
}: {
  item: Pick<ItemCard, 'resonanceCount' | 'resonanceBoost' | 'relatedSignals'>;
  variant?: 'panel' | 'inline';
  className?: string;
}) {
  const { locale, t } = useI18n();
  const location = useLocation();
  const itemLinkState = buildItemLinkState(location.pathname, location.search);
  const relatedSignals = item.relatedSignals ?? [];
  if (relatedSignals.length === 0) return null;

  const resonanceCount = item.resonanceCount ?? 1;
  const resonanceBoost = item.resonanceBoost ?? 0;
  const isMultiSource = resonanceCount >= 2;
  const isInline = variant === 'inline';

  const headingPrimary = isMultiSource ? t('resonance.title') : t('resonance.relatedHeading');
  const headingCount = t('resonance.relatedCount', { count: relatedSignals.length });

  return (
    <section
      aria-label={`${headingPrimary} · ${headingCount}`}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        'overflow-hidden border border-border/75',
        isInline
          ? 'rounded-lg bg-muted/25'
          : 'rounded-xl bg-card/80 shadow-xs dark:bg-muted/20',
        className,
      )}
    >
      {/* Clean Editorial Header */}
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-2 border-b border-border/65 bg-muted/35',
          isInline ? 'px-3 py-2' : 'px-4 py-2.5',
        )}
      >
        <div className="flex min-w-0 items-center gap-1.5 text-xs font-semibold tracking-tight text-foreground">
          {isMultiSource ? (
            <Radio
              className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
              aria-hidden="true"
            />
          ) : (
            <MessageSquare
              className="size-3.5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          )}
          <span className="truncate">
            {headingPrimary}
            <span className="mx-1.5 font-normal text-muted-foreground/60" aria-hidden="true">
              ·
            </span>
            <span className="font-medium text-muted-foreground">{headingCount}</span>
          </span>
        </div>

        {resonanceBoost > 0 && (
          <span
            title={t('resonance.boostTooltip', { boost: resonanceBoost, count: resonanceCount })}
            className="inline-flex h-5 shrink-0 items-center rounded-full border border-emerald-500/20 bg-emerald-500/[0.08] px-2 font-mono text-[10.5px] font-medium leading-none tabular-nums text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/12 dark:text-emerald-300"
          >
            {t('resonance.boostPill', { boost: resonanceBoost })}
          </span>
        )}
      </div>

      {/* Related Signal Rows */}
      <ul className="divide-y divide-border/60">
        {relatedSignals.map((sig) => {
          const shortSource = formatShortSourceName(sig.sourceName, locale) || sig.sourceName;
          const displayTitle = getRelatedSignalTitle(sig, locale);
          const relTime = sig.publishedAt
            ? formatCompactRelativeDate(sig.publishedAt, locale) ||
              formatShortDate(sig.publishedAt, locale)
            : '';

          return (
            <li
              key={sig.id}
              className={cn(
                'flex items-center gap-2 transition-colors hover:bg-accent/45',
                isInline ? 'px-3 py-2' : 'px-4 py-2.5',
              )}
            >
              <SourceAvatar item={sig} size="sm" />

              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="max-w-[110px] shrink-0 truncate text-[11px] font-medium text-muted-foreground sm:max-w-[140px]"
                    title={sig.sourceName}
                  >
                    {shortSource}
                  </span>
                  <span className="shrink-0 text-[10px] text-muted-foreground/45" aria-hidden="true">
                    ·
                  </span>
                  <Link
                    to={`/items/${sig.id}`}
                    state={itemLinkState}
                    onClick={(e) => e.stopPropagation()}
                    className="fathom-link min-w-0 flex-1 truncate text-xs font-medium text-foreground"
                    title={displayTitle}
                  >
                    {displayTitle}
                  </Link>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {typeof sig.score === 'number' && sig.score > 0 && (
                  <RelatedScorePill score={sig.score} />
                )}
                {relTime && sig.publishedAt && (
                  <time
                    dateTime={sig.publishedAt}
                    title={formatDateTime(sig.publishedAt, locale)}
                    className="hidden font-mono text-[10.5px] tabular-nums text-muted-foreground/80 sm:inline"
                  >
                    {relTime}
                  </time>
                )}
                <a
                  href={sig.canonicalUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  title={t('resonance.openSource')}
                  aria-label={`${t('resonance.openSource')}: ${displayTitle}`}
                  className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/80 transition-colors hover:bg-muted hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  <ArrowUpRight className="size-3.5" />
                </a>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
