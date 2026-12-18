import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowUp,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Copy,
  ExternalLink,
  FileCode2,
  Flame,
  Languages,
  Lightbulb,
  Link2,
  Loader2,
  LogIn,
  Maximize2,
  Send,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  StickyNote,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { copyTextToClipboard, formatMarkdownCitation } from '../lib/clipboard';
import { useI18n } from '../lib/i18n';
import { buildItemLinkState } from '../lib/navigation';
import { formatDateTime } from '../lib/packs';
import { useReadState } from '../lib/readState';
import {
  buildTranslateUrl,
  cleanMarkdownExcerpt,
  formatCompactNumber,
  formatShortSourceName,
  getExplicitHighlightsForLang,
  getExplicitSummaryForLang,
  getLocalizedHighlights,
  getLocalizedSummary,
  getLocalizedTitle,
  getSecondaryTitle,
  hasCjkText,
  isPredominantlyLatin,
} from '../lib/signals';
import { cn } from '../lib/utils';
import type { ItemCard } from '../types';
import { VerdictBadge } from './Badges';
import { FathomMascot } from './FathomMascot';
import { ResonanceBoostPill, ResonanceRelatedList } from './ResonancePanel';
import { SourceAvatar } from './SourceAvatar';

const SharePosterDialog = lazy(() =>
  import('./SharePosterDialog').then((m) => ({ default: m.SharePosterDialog })),
);
import {
  Button,
  buttonVariants,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Kbd,
  KbdGroup,
  Separator,
  Skeleton,
  Tabs,
  TabsList,
  TabsTrigger,
} from './ui';

interface QuickQaMessage {
  id: string;
  question: string;
  answer: string;
  modelName: string;
}

export function SplitPreviewPane({
  item,
  prefetchEnabled = true,
  onToggleBookmark,
  onToggleRead,
  activeTag,
  onTagClick,
}: {
  item: ItemCard | null;
  prefetchEnabled?: boolean;
  onToggleBookmark: (item: ItemCard) => void;
  onToggleRead: (item: ItemCard) => void;
  activeTag?: string;
  onTagClick?: (tag: string) => void;
}) {
  const { isAuthenticated, isAdmin, requireAdmin, openLoginModal } = useAuth();
  const { locale, t } = useI18n();
  const location = useLocation();
  const itemLinkState = buildItemLinkState(location.pathname, location.search);
  const { isItemRead, markItemRead } = useReadState();
  const [contentTab, setContentTab] = useState<'reader' | 'skill'>('reader');
  const [summaryLang, setSummaryLang] = useState<'zh' | 'en' | 'both'>(
    locale === 'zh-CN' ? 'zh' : 'en',
  );
  const [excerptExpanded, setExcerptExpanded] = useState(false);
  const [question, setQuestion] = useState('');
  const [qaMessages, setQaMessages] = useState<QuickQaMessage[]>([]);
  const [qaError, setQaError] = useState<string | null>(null);
  const [copiedKind, setCopiedKind] = useState<'link' | 'md' | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const qaEndRef = useRef<HTMLDivElement | null>(null);

  // Sync AI scorecard language micro-toggle whenever global UI language switches
  useEffect(() => {
    setSummaryLang(locale === 'zh-CN' ? 'zh' : 'en');
    setExcerptExpanded(false);
  }, [locale]);

  const askPresets = [
    {
      id: 'takeaways',
      label: t('detail.presetTakeawaysLabel'),
      prompt: t('detail.presetTakeawaysPrompt'),
    },
    {
      id: 'architecture',
      label: t('detail.presetArchitectureLabel'),
      prompt: t('detail.presetArchitecturePrompt'),
    },
    {
      id: 'adoption',
      label: t('detail.presetAdoptionLabel'),
      prompt: t('detail.presetAdoptionPrompt'),
    },
  ];

  // Reset local tab, excerpt collapse, Q&A & copy feedback state when switching selected item
  useEffect(() => {
    setContentTab('reader');
    setExcerptExpanded(false);
    setQuestion('');
    setQaMessages([]);
    setQaError(null);
    setCopiedKind(null);
    setShareOpen(false);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [item?.id]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Uses the same query key ['item', String(id)] as ItemDetailPage for instant warm navigation
  const { data: detail, isFetching: detailLoading } = useQuery({
    queryKey: ['item', item ? String(item.id) : ''],
    queryFn: () => api.getItem(item!.id),
    enabled: prefetchEnabled && Boolean(item?.id),
    staleTime: 3 * 60 * 1000,
  });

  const askMutation = useMutation({
    mutationFn: (q: string) => api.askItem(item!.id, q),
    onSuccess: (res, asked) => {
      setQaError(null);
      setQaMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-${prev.length}`,
          question: asked,
          answer: res.answer,
          modelName: res.modelName,
        },
      ]);
      setQuestion('');
      window.setTimeout(() => {
        qaEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 50);
    },
    onError: (err) => {
      setQaError(err instanceof ApiError ? err.message : t('detail.askErrorFallback'));
    },
  });

  if (!item) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-background px-8 text-center">
        <div className="flex max-w-xs flex-col items-center">
          <FathomMascot variant="radar" size="lg" />
          <p className="mt-4 text-sm font-semibold tracking-tight text-foreground">
            {t('preview.emptyTitle')}
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            {t('preview.emptyDesc')}
          </p>
          <div className="mt-4 inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <KbdGroup>
              <Kbd>j</Kbd>
              <span className="text-muted-foreground/70">/</span>
              <Kbd>k</Kbd>
            </KbdGroup>
            <span>{t('feed.keyHintNavigate')}</span>
          </div>
        </div>
      </div>
    );
  }

  const active = detail ?? item;
  const itemRead = isItemRead(active);
  const effectiveRelatedSignals =
    active.relatedSignals && active.relatedSignals.length > 0
      ? active.relatedSignals
      : (item.relatedSignals ?? []);
  const effectiveResonanceCount = active.resonanceCount ?? item.resonanceCount ?? 1;
  const effectiveResonanceBoost = active.resonanceBoost ?? item.resonanceBoost ?? 0;
  const security = active.analysis?.securityReport;
  const analysisScore =
    typeof active.analysis?.score === 'number'
      ? Math.max(0, Math.min(100, Math.round(active.analysis.score)))
      : 0;
  const scoreBarTone =
    analysisScore >= 75
      ? 'bg-emerald-500 dark:bg-emerald-400'
      : analysisScore >= 55
        ? 'bg-amber-500 dark:bg-amber-400'
        : 'bg-muted-foreground/50';
  const scoreTextTone =
    analysisScore >= 75
      ? 'text-emerald-700 dark:text-emerald-400'
      : analysisScore >= 55
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-muted-foreground';
  const skillMdContent =
    typeof active.metadata?.skill_md_content === 'string' ? active.metadata.skill_md_content : '';
  const skillMdPath =
    typeof active.metadata?.skill_md_path === 'string' ? active.metadata.skill_md_path : 'SKILL.md';
  const stars = typeof active.metadata?.stars === 'number' ? active.metadata.stars : null;
  const hnPoints = typeof active.metadata?.hn_points === 'number' ? active.metadata.hn_points : null;
  const hfUpvotes = typeof active.metadata?.upvotes === 'number' ? active.metadata.upvotes : null;
  const arxivUrl = typeof active.metadata?.arxivUrl === 'string' ? active.metadata.arxivUrl : null;
  const arxivId = typeof active.metadata?.arxivId === 'string' ? active.metadata.arxivId : null;

  const riskLevel = (security?.risk_level || 'low').toLowerCase();
  const riskDotTone =
    riskLevel === 'high'
      ? 'bg-destructive'
      : riskLevel === 'medium'
        ? 'bg-amber-500 dark:bg-amber-400'
        : 'bg-emerald-500 dark:bg-emerald-400';
  const riskLabel =
    riskLevel === 'high'
      ? t('badge.risk.high')
      : riskLevel === 'medium'
        ? t('badge.risk.medium')
        : t('badge.risk.low');

  const hasSecurityAlert =
    Boolean(security) &&
    (security!.risk_level === 'high' ||
      security!.risk_level === 'medium' ||
      security!.findings.length > 0);

  const primaryTitle = getLocalizedTitle(active, locale);
  const secondaryTitle = getSecondaryTitle(active, locale);
  const localizedSourceName = formatShortSourceName(active.sourceName, locale);
  const translateUrl = buildTranslateUrl(active.canonicalUrl, locale);

  const zhSummary = getExplicitSummaryForLang(active, 'zh', 500);
  const enSummary = getExplicitSummaryForLang(active, 'en', 500);
  const zhHighlights = getExplicitHighlightsForLang(active, 'zh', 3);
  const enHighlights = getExplicitHighlightsForLang(active, 'en', 3);

  const singleSummary =
    summaryLang === 'en'
      ? getLocalizedSummary(active, 'en', 500)
      : getLocalizedSummary(active, 'zh-CN', 500);
  const singleHighlights =
    summaryLang === 'en'
      ? getLocalizedHighlights(active, 'en', 3)
      : getLocalizedHighlights(active, 'zh-CN', 3);

  const bothPrimarySummary = zhSummary || getLocalizedSummary(active, 'zh-CN', 500);
  const bothSecondarySummary =
    enSummary && enSummary.trim() !== bothPrimarySummary.trim() ? enSummary : null;
  const bothPrimaryHighlights = zhHighlights.length > 0 ? zhHighlights : getLocalizedHighlights(active, 'zh-CN', 3);
  const bothSecondaryHighlights =
    enHighlights.length > 0 &&
    enHighlights.join('|') !== bothPrimaryHighlights.join('|')
      ? enHighlights
      : [];

  const hasAnyHighlights =
    summaryLang === 'both'
      ? bothPrimaryHighlights.length > 0 || bothSecondaryHighlights.length > 0
      : singleHighlights.length > 0;

  const excerptContext = {
    repoFullName:
      typeof active.metadata?.repo_full_name === 'string'
        ? active.metadata.repo_full_name
        : null,
    defaultBranch:
      typeof active.metadata?.default_branch === 'string'
        ? active.metadata.default_branch
        : null,
    canonicalUrl: active.canonicalUrl,
  };
  const rawBodyText = cleanMarkdownExcerpt(
    detail?.rawContent || detail?.rawSummary || active.rawSummary || '',
    excerptContext
  );
  const isShortOrSimpleExcerpt =
    rawBodyText.length > 0 &&
    rawBodyText.length < 320 &&
    !/^#{1,6}\s|```|\n\s*[-*+]\s|\n\n/m.test(rawBodyText);

  const hasChineseAiSummary = Boolean(
    zhSummary || hasCjkText(active.analysis?.summaryZh || active.analysis?.oneLiner),
  );
  const shouldCollapseExcerptByDefault =
    locale === 'zh-CN' &&
    hasChineseAiSummary &&
    rawBodyText.length > 0 &&
    isPredominantlyLatin(rawBodyText);
  const showExcerptContent = !shouldCollapseExcerptByDefault || excerptExpanded;

  const handleCopy = async (kind: 'link' | 'md') => {
    const text = kind === 'link' ? active.canonicalUrl : formatMarkdownCitation(active);
    const ok = await copyTextToClipboard(text);
    if (!ok) return;
    setCopiedKind(kind);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedKind(null);
      copyTimerRef.current = null;
    }, 1500);
  };

  const submitQuestion = (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (!trimmed || askMutation.isPending) return;
    requireAdmin(() => {
      setQaError(null);
      askMutation.mutate(trimmed);
    });
  };

  const handleAskSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitQuestion(question);
  };

  return (
    <div className="flex h-full flex-col bg-background">
      {/* Sticky shadcn Mail Reader Toolbar (h-12) */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-background/95 px-4 backdrop-blur">
        <div className="flex min-w-0 items-center gap-1">
          <Button
            type="button"
            variant={itemRead ? 'secondary' : 'ghost'}
            size="xs"
            onClick={() => onToggleRead(item)}
            className={cn(
              'h-7 gap-1.5 px-2',
              !itemRead && 'text-muted-foreground hover:text-foreground',
            )}
            title={itemRead ? t('feed.markUnreadTitle') : t('feed.markReadTitle')}
          >
            {itemRead ? (
              <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Circle className="size-3.5" />
            )}
            <span>{itemRead ? t('feed.read') : t('feed.unread')}</span>
          </Button>

          {isAuthenticated && (
            <Button
              type="button"
              variant={item.note.isBookmarked ? 'default' : 'ghost'}
              size="xs"
              onClick={() => onToggleBookmark(item)}
              className={cn(
                'h-7 gap-1.5 px-2',
                !item.note.isBookmarked && 'text-muted-foreground hover:text-foreground',
              )}
              title={
                item.note.isBookmarked
                  ? t('feed.removeBookmarkTitle')
                  : t('feed.bookmarkToLibraryTitle')
              }
            >
              <Bookmark
                className={cn('size-3.5', item.note.isBookmarked && 'fill-current')}
              />
              <span>{item.note.isBookmarked ? t('feed.saved') : t('feed.save')}</span>
            </Button>
          )}

          <Separator orientation="vertical" className="mx-1 h-4" />

          <a
            href={active.canonicalUrl}
            target="_blank"
            rel="noreferrer"
            onClick={() => markItemRead(active.id, true)}
            className={cn(
              buttonVariants({ variant: 'ghost', size: 'xs' }),
              'h-7 px-2 text-muted-foreground hover:text-foreground',
            )}
            title={t('feed.openCanonicalTitle')}
          >
            <span>{t('detail.originalLink')}</span>
            <ExternalLink className="size-3" />
          </a>

          <a
            href={translateUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => markItemRead(active.id, true)}
            className={cn(
              buttonVariants({ variant: 'ghost', size: 'xs' }),
              'h-7 gap-1 px-2 text-muted-foreground hover:text-foreground',
            )}
            title={t('detail.translateOriginalTitle')}
          >
            <Languages className="size-3" />
            <span>{t('detail.translateOriginal')}</span>
          </a>

          <Separator orientation="vertical" className="mx-0.5 h-4" />

          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => void handleCopy('link')}
            className={cn(
              'h-7 px-2',
              copiedKind === 'link'
                ? 'bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 hover:text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-400'
                : 'text-muted-foreground hover:text-foreground',
            )}
            title={t('detail.copyLinkTitle')}
          >
            {copiedKind === 'link' ? (
              <Check className="size-3" />
            ) : (
              <Link2 className="size-3" />
            )}
            <span className="hidden 2xl:inline">
              {copiedKind === 'link' ? t('common.copied') : t('detail.copyLink')}
            </span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => void handleCopy('md')}
            className={cn(
              'h-7 px-2',
              copiedKind === 'md'
                ? 'bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 hover:text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-400'
                : 'text-muted-foreground hover:text-foreground',
            )}
            title={t('detail.copyMarkdownTitle')}
          >
            {copiedKind === 'md' ? (
              <Check className="size-3" />
            ) : (
              <Copy className="size-3" />
            )}
            <span className="hidden 2xl:inline">
              {copiedKind === 'md' ? t('common.copied') : t('detail.copyMarkdown')}
            </span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => setShareOpen(true)}
            className="h-7 px-2 text-muted-foreground hover:text-foreground"
            title={t('share.cardButtonTitle')}
          >
            <Share2 className="size-3" />
            <span className="hidden 2xl:inline">{t('weekly.shareCard')}</span>
          </Button>
        </div>

        <Link
          to={`/items/${item.id}`}
          state={itemLinkState}
          className={cn(buttonVariants({ variant: 'default', size: 'xs' }), 'h-7 shrink-0 gap-1.5 px-3')}
        >
          <Maximize2 className="size-3" />
          <span>{t('preview.fullReaderBtn')}</span>
        </Link>
      </div>

      {/* Scrollable Preview Body — Comfortable Folo-like Reading Measure */}
      <div className="fathom-scroll min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl space-y-6 px-6 py-6 sm:px-8">
          {/* Calm Article Header: Localized Title + Secondary Original Title + Single Quiet Inline Metadata Line */}
          <header className="space-y-2.5">
            <div className="space-y-1">
              <h2 className="text-xl font-semibold leading-snug tracking-tight text-foreground">
                <Link
                  to={`/items/${item.id}`}
                  state={itemLinkState}
                  className="text-foreground transition-colors hover:text-emerald-700 hover:underline hover:underline-offset-4 dark:hover:text-emerald-400"
                >
                  {primaryTitle}
                </Link>
              </h2>
              {secondaryTitle && (
                <p className="line-clamp-2 break-words text-xs leading-relaxed text-muted-foreground/80">
                  {secondaryTitle}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground/85" title={active.sourceName}>
                <SourceAvatar item={active} className="size-4 text-[8.5px]" />
                <span>{localizedSourceName || active.sourceName}</span>
              </span>
              {active.author && active.author !== active.sourceName && (
                <>
                  <span className="opacity-45" aria-hidden="true">
                    ·
                  </span>
                  <span>{active.author}</span>
                </>
              )}
              <span className="opacity-45" aria-hidden="true">
                ·
              </span>
              <time dateTime={active.publishedAt} className="font-mono text-[11.5px] tabular-nums">
                {formatDateTime(active.publishedAt, locale)}
              </time>
              {stars !== null && stars > 0 && (
                <>
                  <span className="opacity-45" aria-hidden="true">
                    ·
                  </span>
                  <span
                    className="inline-flex items-center gap-1 font-mono text-[11.5px] tabular-nums"
                    title={t('detail.stars', { count: stars.toLocaleString() })}
                  >
                    <Star className="size-3" aria-hidden="true" />
                    <span>{formatCompactNumber(stars)}</span>
                  </span>
                </>
              )}
              {hnPoints !== null && hnPoints > 0 && (
                <>
                  <span className="opacity-45" aria-hidden="true">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11.5px] tabular-nums">
                    <Flame className="size-3" aria-hidden="true" />
                    {t('feed.hnPoints', { points: hnPoints })}
                  </span>
                </>
              )}
              {hfUpvotes !== null && hfUpvotes > 0 && (
                <>
                  <span className="opacity-45" aria-hidden="true">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11.5px] tabular-nums">
                    <ArrowUp className="size-3" aria-hidden="true" />
                    {t('feed.hfUpvotes', { count: hfUpvotes })}
                  </span>
                </>
              )}
              {arxivUrl && arxivId && (
                <>
                  <span className="opacity-45" aria-hidden="true">
                    ·
                  </span>
                  <a
                    href={arxivUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="fathom-link font-mono text-[11.5px] text-muted-foreground hover:text-foreground"
                  >
                    arXiv:{arxivId}
                  </a>
                </>
              )}
              {security && (
                <>
                  <span className="opacity-45" aria-hidden="true">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={cn('size-1.5 shrink-0 rounded-full', riskDotTone)}
                      aria-hidden="true"
                    />
                    <span>{riskLabel}</span>
                  </span>
                </>
              )}
              {security?.has_skill_md && (
                <>
                  <span className="opacity-45" aria-hidden="true">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                    <ShieldCheck className="size-3 shrink-0" aria-hidden="true" />
                    <span>{t('badge.risk.skillVerified')}</span>
                  </span>
                </>
              )}
            </div>
          </header>

          {/* Refined AI Verification Scorecard (AI 验货卡) */}
          {active.analysis && (
            <Card className="gap-0 overflow-hidden border-border/75 bg-muted/25 py-0 shadow-none">
              <CardHeader className="block space-y-3 p-5 pb-4">
                {/* Clean Header: AI 验货 + Verdict on left, 中|EN|双语 + 86 / 100 on right */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CardTitle className="text-xs font-semibold tracking-tight text-foreground">
                      {t('preview.aiCardTitleShort')}
                    </CardTitle>
                    <VerdictBadge verdict={active.analysis.verdict} />
                  </div>
                  <div className="flex items-center gap-2.5">
                    <div
                      className="inline-flex h-6 items-center rounded-md border border-border/80 bg-background/70 p-0.5 text-[11px]"
                      role="group"
                      aria-label={t('bilingual.toggleAria')}
                    >
                      {(['zh', 'en', 'both'] as const).map((mode) => {
                        const isActive = summaryLang === mode;
                        const label =
                          mode === 'zh'
                            ? t('bilingual.zh')
                            : mode === 'en'
                              ? t('bilingual.en')
                              : t('bilingual.both');
                        return (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => setSummaryLang(mode)}
                            aria-pressed={isActive}
                            className={cn(
                              'inline-flex h-full items-center rounded-[4px] px-1.5 font-medium leading-none transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                              isActive
                                ? 'bg-foreground text-background shadow-2xs'
                                : 'text-muted-foreground hover:text-foreground',
                            )}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex items-center gap-2">
                      <ResonanceBoostPill
                        resonanceBoost={effectiveResonanceBoost}
                        resonanceCount={effectiveResonanceCount}
                      />
                      <div
                        className="inline-flex items-baseline gap-1 font-mono tabular-nums"
                        title={t('badge.scoreTitle', { score: analysisScore })}
                      >
                        <span className={cn('text-sm font-semibold leading-none', scoreTextTone)}>
                          {analysisScore}
                        </span>
                        <span className="text-[11px] text-muted-foreground">/ 100</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Slim 0–100 Score Progress Bar */}
                <div
                  className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                  aria-valuenow={analysisScore}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={t('badge.scoreTitle', { score: analysisScore })}
                >
                  <div
                    className={cn('h-full rounded-full transition-all duration-300', scoreBarTone)}
                    style={{ width: `${analysisScore}%` }}
                  />
                </div>

                {/* Spacious Bilingual Summary */}
                {summaryLang === 'both' ? (
                  <div className="space-y-2">
                    {bothPrimarySummary && (
                      <p className="text-sm leading-relaxed text-foreground/90">
                        {bothPrimarySummary}
                      </p>
                    )}
                    {bothSecondarySummary && (
                      <p className="border-l-2 border-border pl-3 text-[13px] leading-relaxed text-muted-foreground">
                        {bothSecondarySummary}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-sm leading-relaxed text-foreground/90">{singleSummary}</p>
                )}
              </CardHeader>

              {(Boolean(active.analysis.fitScenarios) || hasAnyHighlights || (hasSecurityAlert && security)) && (
                <CardContent className="space-y-3.5 px-5 pb-5 pt-0">
                  {active.analysis.fitScenarios && (
                    <div
                      data-testid="preview-use-case-callout"
                      className="rounded-xl border border-emerald-200/80 border-l-4 border-l-emerald-500 bg-emerald-50/60 p-3.5 sm:p-4 dark:border-emerald-800/50 dark:border-l-emerald-400 dark:bg-emerald-950/25"
                    >
                      <div className="flex items-center gap-1.5 text-xs font-semibold tracking-tight text-emerald-800 dark:text-emerald-300">
                        <Lightbulb
                          className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                          aria-hidden="true"
                        />
                        <span>{t('detail.fitScenariosProminent')}</span>
                      </div>
                      <p className="mt-1.5 text-sm font-medium leading-relaxed text-foreground">
                        {active.analysis.fitScenarios}
                      </p>
                    </div>
                  )}

                  {hasAnyHighlights && (
                    <>
                      <Separator className="bg-border/70" />
                      <div className="space-y-2">
                        <div className="text-[11px] font-medium text-muted-foreground">
                          {t('detail.keyHighlights')}
                        </div>
                        {summaryLang === 'both' ? (
                          <div className="space-y-2.5">
                            {bothPrimaryHighlights.length > 0 && (
                              <ul className="space-y-1.5 text-[13px] leading-relaxed text-foreground/85">
                                {bothPrimaryHighlights.map((h, i) => (
                                  <li key={`zh-${i}`} className="flex items-start gap-2.5">
                                    <span
                                      className="mt-2 size-1.5 shrink-0 rounded-full bg-muted-foreground/60"
                                      aria-hidden="true"
                                    />
                                    <span>{h}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                            {bothSecondaryHighlights.length > 0 && (
                              <ul className="space-y-1.5 border-l-2 border-border pl-3 text-[12.5px] leading-relaxed text-muted-foreground">
                                {bothSecondaryHighlights.map((h, i) => (
                                  <li key={`en-${i}`} className="flex items-start gap-2">
                                    <span
                                      className="mt-2 size-1 shrink-0 rounded-full bg-muted-foreground/50"
                                      aria-hidden="true"
                                    />
                                    <span>{h}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        ) : (
                          <ul className="space-y-2 text-[13px] leading-relaxed text-foreground/85">
                            {singleHighlights.map((h, i) => (
                              <li key={i} className="flex items-start gap-2.5">
                                <span
                                  className="mt-2 size-1.5 shrink-0 rounded-full bg-muted-foreground/60"
                                  aria-hidden="true"
                                />
                                <span>{h}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </>
                  )}

                  {/* Skill Security Warning Box (shown only when findings or medium/high risk) */}
                  {hasSecurityAlert && security && (
                    <div
                      role="status"
                      className={cn(
                        'flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs',
                        security.risk_level === 'high'
                          ? 'border-destructive/30 bg-destructive/10 text-destructive'
                          : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:border-amber-400/30 dark:text-amber-400',
                      )}
                    >
                      <span className="flex items-center gap-1.5 font-medium">
                        <ShieldAlert className="size-3.5 shrink-0" />
                        <span>
                          {security.findings.length > 0
                            ? t('preview.securityFindingsCount', {
                                count: security.findings.length,
                              })
                            : riskLabel}
                        </span>
                      </span>
                      <Link
                        to={`/items/${item.id}`}
                        state={itemLinkState}
                        className="fathom-link shrink-0 text-[11px] font-medium"
                      >
                        {t('preview.fullReaderBtn')}
                      </Link>
                    </div>
                  )}
                </CardContent>
              )}
            </Card>
          )}

          {/* Multi-Source Resonance & Related Coverage */}
          {effectiveRelatedSignals.length > 0 && (
            <ResonanceRelatedList
              item={{
                resonanceCount: effectiveResonanceCount,
                resonanceBoost: effectiveResonanceBoost,
                relatedSignals: effectiveRelatedSignals,
              }}
              variant="panel"
            />
          )}

          {/* Optional Reader vs SKILL.md Toggle */}
          {skillMdContent && (
            <div className="border-b border-border/70 pb-3">
              <Tabs
                value={contentTab}
                onValueChange={(next) => setContentTab(next === 'skill' ? 'skill' : 'reader')}
              >
                <TabsList className="h-8">
                  <TabsTrigger value="reader" className="px-2.5 text-xs">
                    {t('detail.tabReader')}
                  </TabsTrigger>
                  <TabsTrigger value="skill" className="px-2.5 font-mono text-xs">
                    <FileCode2 className="size-3" />
                    <span>{skillMdPath}</span>
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
          )}

          {/* Softly Separated Source Excerpt / Full Article Preview */}
          <section className="min-w-0 max-w-full space-y-3">
            {contentTab === 'skill' && skillMdContent ? (
              <pre className="max-w-full overflow-x-auto rounded-lg border border-border bg-[#161616] p-4 font-mono text-xs leading-relaxed text-neutral-200">
                {skillMdContent}
              </pre>
            ) : (
              <>
                {!skillMdContent && <Separator className="bg-border/70" />}
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11px] font-medium text-muted-foreground/80">
                    {t('preview.sourceExcerpt')}
                  </div>
                  {shouldCollapseExcerptByDefault && (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => setExcerptExpanded((v) => !v)}
                      aria-expanded={excerptExpanded}
                      className="h-6 gap-1 rounded-full px-2.5 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                    >
                      <span>
                        {excerptExpanded
                          ? t('preview.collapseOriginalExcerpt')
                          : t('preview.expandOriginalExcerpt')}
                      </span>
                      {excerptExpanded ? (
                        <ChevronUp className="size-3" />
                      ) : (
                        <ChevronDown className="size-3" />
                      )}
                    </Button>
                  )}
                </div>

                {showExcerptContent && (detail ? (
                  isShortOrSimpleExcerpt ? (
                    <p className="text-sm leading-7 text-muted-foreground">{rawBodyText}</p>
                  ) : (
                    <div className="fathom-prose max-w-full overflow-x-auto text-sm leading-7 text-muted-foreground">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          pre: ({ children, ...props }) => (
                            <pre className="max-w-full overflow-x-auto" {...props}>
                              {children}
                            </pre>
                          ),
                          table: ({ children, ...props }) => (
                            <div className="my-4 max-w-full overflow-x-auto">
                              <table {...props}>{children}</table>
                            </div>
                          ),
                          img: ({ ...props }) => (
                            <img
                              className="h-auto max-w-full rounded-lg"
                              loading="lazy"
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                              }}
                              {...props}
                            />
                          ),
                        }}
                      >
                        {rawBodyText || t('detail.noContentSnapshot')}
                      </ReactMarkdown>
                    </div>
                  )
                ) : (
                  <div className="space-y-3">
                    {active.rawSummary && (
                      <p className="text-sm leading-7 text-muted-foreground">
                        {cleanMarkdownExcerpt(active.rawSummary, excerptContext)}
                      </p>
                    )}
                    {detailLoading && (
                      <div className="space-y-2.5 pt-1">
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          <Loader2 className="size-3.5 animate-spin" />
                          <span>{t('preview.loadingContent')}</span>
                        </div>
                        <div className="space-y-2">
                          <Skeleton className="h-3.5 w-full" />
                          <Skeleton className="h-3.5 w-11/12" />
                          <Skeleton className="h-3.5 w-4/5" />
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </>
            )}
          </section>

          {/* Inline Q&A Responses */}
          {qaMessages.length > 0 && (
            <section className="space-y-3 pt-1">
              <Separator />
              {qaMessages.map((msg) => (
                <div key={msg.id} className="space-y-2">
                  <div className="rounded-lg bg-muted px-3 py-2 text-xs font-medium text-foreground">
                    <span className="mr-2 font-mono text-[11px] text-muted-foreground">
                      {t('detail.qaYou')}
                    </span>
                    {msg.question}
                  </div>
                  <Card className="gap-0 bg-muted/35 p-3 shadow-xs">
                    <div className="fathom-prose-compact max-w-full overflow-x-auto text-foreground">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.answer}</ReactMarkdown>
                    </div>
                    <div className="mt-1.5 font-mono text-[10px] text-muted-foreground">
                      {msg.modelName}
                    </div>
                  </Card>
                </div>
              ))}
              <div ref={qaEndRef} />
            </section>
          )}

          {/* Quiet Muted Tags Row at Bottom of Reading Body (above AI Q&A Bar) */}
          {active.analysis?.tags && active.analysis.tags.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 border-t border-border/60 pt-4">
              {active.analysis.tags.map((tag) => {
                const isActive =
                  Boolean(activeTag) && activeTag!.toLowerCase() === tag.toLowerCase();
                const tagClasses = cn(
                  'rounded-md px-1.5 py-0.5 font-mono text-[11px] leading-none transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                  isActive
                    ? 'bg-primary text-primary-foreground font-medium'
                    : 'text-muted-foreground/80 hover:bg-muted hover:text-foreground',
                );

                if (onTagClick) {
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => onTagClick(tag)}
                      aria-pressed={isActive}
                      title={
                        isActive
                          ? t('feed.clearTagTitle', { tag })
                          : t('feed.filterByTagTitle', { tag })
                      }
                      className={tagClasses}
                    >
                      #{tag}
                    </button>
                  );
                }
                return (
                  <Link
                    key={tag}
                    to={`/?tag=${encodeURIComponent(tag)}`}
                    title={t('feed.filterByTagTitle', { tag })}
                    className={tagClasses}
                  >
                    #{tag}
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Role-Aware Anchored Footer: Admin AI Q&A | User Personal Reading Bar | Visitor Sign-in Prompt */}
      <div className="shrink-0 border-t border-border bg-sidebar/70 px-5 py-2.5">
        {isAdmin ? (
          <div className="space-y-2">
            {qaError && (
              <p
                role="alert"
                className="rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
              >
                {qaError}
              </p>
            )}

            {/* One-Click Quick AI Deep-Reading Presets */}
            <div className="fathom-scroll flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {askPresets.map((preset) => (
                <Button
                  key={preset.id}
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => submitQuestion(preset.prompt)}
                  disabled={askMutation.isPending}
                  title={preset.prompt}
                  className="h-6 shrink-0 rounded-full bg-background px-2.5 text-[11px] font-medium"
                >
                  <Sparkles className="size-2.5 shrink-0 text-muted-foreground" />
                  <span>{preset.label}</span>
                </Button>
              ))}
            </div>

            <form onSubmit={handleAskSubmit} className="flex items-center gap-2">
              <Sparkles className="size-3.5 shrink-0 text-muted-foreground" />
              <Input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                disabled={askMutation.isPending}
                placeholder={t('preview.quickAskPlaceholder')}
                className="h-8 min-w-0 flex-1 bg-background text-xs"
              />
              <Button
                type="submit"
                variant="default"
                size="icon-sm"
                disabled={askMutation.isPending || !question.trim()}
                title={t('detail.askSendAria')}
                aria-label={t('detail.askSendAria')}
              >
                {askMutation.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Send className="size-3.5" />
                )}
              </Button>
            </form>
          </div>
        ) : isAuthenticated ? (
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant={item.note.isBookmarked ? 'default' : 'outline'}
                size="xs"
                onClick={() => onToggleBookmark(item)}
                className="h-7 gap-1.5 px-2.5"
                title={
                  item.note.isBookmarked
                    ? t('feed.removeBookmarkTitle')
                    : t('feed.bookmarkToLibraryTitle')
                }
              >
                <Bookmark
                  className={cn('size-3.5', item.note.isBookmarked && 'fill-current')}
                />
                <span>{item.note.isBookmarked ? t('feed.saved') : t('feed.save')}</span>
              </Button>

              <Button
                type="button"
                variant={itemRead ? 'secondary' : 'outline'}
                size="xs"
                onClick={() => onToggleRead(item)}
                className="h-7 gap-1.5 px-2.5"
                title={itemRead ? t('feed.markUnreadTitle') : t('feed.markReadTitle')}
              >
                {itemRead ? (
                  <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Circle className="size-3.5 text-muted-foreground" />
                )}
                <span>{itemRead ? t('feed.read') : t('detail.markRead')}</span>
              </Button>
            </div>

            <Link
              to={`/items/${item.id}`}
              state={itemLinkState}
              className={cn(
                buttonVariants({ variant: 'outline', size: 'xs' }),
                'h-7 shrink-0 gap-1.5 px-2.5',
              )}
            >
              <StickyNote className="size-3.5 text-muted-foreground" />
              <span>{t('preview.personalNotesBtn')}</span>
            </Link>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
            <span className="flex min-w-0 items-center gap-2">
              <Sparkles className="size-3.5 shrink-0 text-muted-foreground/80" aria-hidden="true" />
              <span className="truncate">{t('preview.visitorFooterHint')}</span>
            </span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={openLoginModal}
              className="h-7 shrink-0 gap-1 px-2.5 bg-background text-foreground hover:bg-accent"
            >
              <LogIn className="size-3" />
              <span>{t('nav.signIn')}</span>
            </Button>
          </div>
        )}
      </div>

      {shareOpen && (
        <Suspense fallback={null}>
          <SharePosterDialog
            open={shareOpen}
            onOpenChange={setShareOpen}
            mode="item"
            item={active}
          />
        </Suspense>
      )}
    </div>
  );
}
