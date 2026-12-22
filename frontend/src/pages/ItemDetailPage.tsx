import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowLeft,
  ArrowUp,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Code2,
  Copy,
  ExternalLink,
  FileCode2,
  GitFork,
  Languages,
  Lightbulb,
  Link2,
  Loader2,
  LogIn,
  MessageSquareText,
  RefreshCw,
  Save,
  Scale,
  Send,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { copyTextToClipboard, formatMarkdownCitation } from '../lib/clipboard';
import { useI18n } from '../lib/i18n';
import { formatDateTime } from '../lib/packs';
import { useReadState } from '../lib/readState';
import { resolveBackTarget } from '../lib/navigation';
import { truncateMetaDescription, usePageMeta } from '../lib/usePageMeta';
import {
  buildTranslateUrl,
  cleanMarkdownExcerpt,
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
import {
  ContentTypeBadge,
  ProvenanceBadge,
  ScoreDial,
  SecurityBadge,
  VerdictBadge,
} from '../components/Badges';
import { ResonanceBoostPill, ResonanceRelatedList } from '../components/ResonancePanel';

const SharePosterDialog = lazy(() =>
  import('../components/SharePosterDialog').then((m) => ({ default: m.SharePosterDialog })),
);
import {
  Badge,
  badgeVariants,
  Button,
  buttonVariants,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Separator,
  Skeleton,
  Tabs,
  TabsList,
  TabsTrigger,
  Textarea,
} from '../components/ui';

const AUTO_READ_STORAGE_KEY = 'fathom_auto_mark_read';

interface QaEntry {
  id: string;
  question: string;
  answer: string;
  modelName: string;
  askedAt: string;
}

export function ItemDetailPage() {
  const { id } = useParams<{ id: string }>();
  const normalizedId = id?.trim() ?? '';
  const hasValidItemId = /^[1-9]\d*$/.test(normalizedId);
  const location = useLocation();
  const backTarget = resolveBackTarget(location.state);
  const { isAuthenticated, isAdmin, requireAuth, requireAdmin, openLoginModal } = useAuth();
  const { locale, t } = useI18n();
  const { isItemRead, markItemRead } = useReadState();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<'reader' | 'skill'>('reader');
  const [summaryLang, setSummaryLang] = useState<'zh' | 'en' | 'both'>(
    locale === 'zh-CN' ? 'zh' : 'en',
  );
  const [excerptExpanded, setExcerptExpanded] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const [copiedKind, setCopiedKind] = useState<'link' | 'md' | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const [autoMarkRead, setAutoMarkRead] = useState<boolean>(() => {
    const saved = localStorage.getItem(AUTO_READ_STORAGE_KEY);
    return saved !== 'false';
  });

  // Session AI Q&A state
  const [question, setQuestion] = useState('');
  const [qaHistory, setQaHistory] = useState<QaEntry[]>([]);
  const [qaError, setQaError] = useState<string | null>(null);
  const autoMarkedIdRef = useRef<number | null>(null);
  const qaEndRef = useRef<HTMLDivElement | null>(null);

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

  const { data: item, isLoading, error } = useQuery({
    queryKey: ['item', normalizedId],
    queryFn: () => api.getItem(normalizedId),
    enabled: hasValidItemId,
  });

  const metaTitle = item
    ? (() => {
        const localizedTitle = getLocalizedTitle(item, locale) || item.title;
        const score = item.analysis?.score;
        const scorePrefix =
          typeof score === 'number' && Number.isFinite(score)
            ? locale === 'zh-CN'
              ? `[${Math.round(score)}分] `
              : `[${Math.round(score)}/100] `
            : '';
        return `${scorePrefix}${localizedTitle} — Fathom`;
      })()
    : locale === 'zh-CN'
      ? '信号详情 — Fathom'
      : 'Signal Detail — Fathom';

  const metaDescription = item
    ? truncateMetaDescription(
        getLocalizedSummary(item, locale) ||
          item.analysis?.oneLiner ||
          item.rawSummary ||
          item.title,
        150
      )
    : undefined;

  usePageMeta({
    title: metaTitle,
    description: metaDescription,
    canonicalPath: item ? `/items/${item.id}` : hasValidItemId ? `/items/${normalizedId}` : '/',
  });

  useEffect(() => {
    localStorage.setItem(AUTO_READ_STORAGE_KEY, String(autoMarkRead));
  }, [autoMarkRead]);

  // Sync AI scorecard language micro-toggle whenever global UI language switches
  useEffect(() => {
    setSummaryLang(locale === 'zh-CN' ? 'zh' : 'en');
    setExcerptExpanded(false);
  }, [locale]);

  // Reset per-item local state when switching articles
  useEffect(() => {
    setActiveTab('reader');
    setExcerptExpanded(false);
    setQuestion('');
    setQaHistory([]);
    setQaError(null);
    setCopiedKind(null);
    setShareOpen(false);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    autoMarkedIdRef.current = null;
  }, [id]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (item) {
      setNoteDraft(item.note.noteMarkdown || '');
    }
  }, [item]);

  const noteMutation = useMutation({
    mutationFn: (payload: { isBookmarked?: boolean; isRead?: boolean; noteMarkdown?: string }) =>
      api.updateNote(item!.id, payload),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: ['item', normalizedId] });
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['library'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
      if (variables.noteMarkdown !== undefined) {
        setSavedNotice(true);
        window.setTimeout(() => setSavedNotice(false), 2000);
      }
    },
  });

  // Auto-mark-as-read when opening an item directly (cloud sync if signed in, localStorage for visitors)
  const itemIsRead = item ? isItemRead(item) : false;
  useEffect(() => {
    if (!autoMarkRead || !item) return;
    if (itemIsRead) {
      autoMarkedIdRef.current = item.id;
      return;
    }
    if (autoMarkedIdRef.current === item.id) return;

    const timer = window.setTimeout(() => {
      autoMarkedIdRef.current = item.id;
      markItemRead(item.id, true);
    }, 300);

    return () => window.clearTimeout(timer);
  }, [autoMarkRead, item, itemIsRead, markItemRead]);

  const reanalyzeMutation = useMutation({
    mutationFn: () => api.reanalyzeItem(item!.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['item', normalizedId] });
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
    },
  });

  const askMutation = useMutation({
    mutationFn: (q: string) => api.askItem(item!.id, q),
    onSuccess: (res, askedQuestion) => {
      setQaError(null);
      setQaHistory((prev) => [
        ...prev,
        {
          id: `${Date.now()}-${prev.length}`,
          question: askedQuestion,
          answer: res.answer,
          modelName: res.modelName,
          askedAt: new Date().toLocaleTimeString(locale === 'zh-CN' ? 'zh-CN' : 'en-US', {
            hour: '2-digit',
            minute: '2-digit',
          }),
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

  const submitQuestion = (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (!trimmed || askMutation.isPending) return;
    requireAdmin(() => {
      setQaError(null);
      askMutation.mutate(trimmed);
    });
  };

  const handleCopy = async (kind: 'link' | 'md') => {
    if (!item) return;
    const text = kind === 'link' ? item.canonicalUrl : formatMarkdownCitation(item);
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

  const handleAskSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitQuestion(question);
  };

  if (isLoading) {
    return (
      <div className="space-y-5">
        <Card className="gap-0 px-4 py-3 shadow-xs">
          <div className="flex items-center justify-between gap-3">
            <Skeleton className="h-5 w-28" />
            <div className="flex items-center gap-2">
              <Skeleton className="h-8 w-20" />
              <Skeleton className="h-8 w-20" />
              <Skeleton className="h-8 w-24" />
            </div>
          </div>
        </Card>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_430px]">
          <Card className="gap-4 p-6 shadow-xs">
            <div className="flex gap-2">
              <Skeleton className="h-5 w-16" />
              <Skeleton className="h-5 w-20" />
              <Skeleton className="h-5 w-24" />
            </div>
            <Skeleton className="h-7 w-4/5" />
            <Skeleton className="h-4 w-1/2" />
            <Separator />
            <div className="space-y-2.5">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-11/12" />
              <Skeleton className="h-4 w-5/6" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-3/4" />
            </div>
          </Card>
          <div className="space-y-4">
            <Card className="gap-3 p-5 shadow-xs">
              <div className="flex items-center gap-3">
                <Skeleton className="size-11 rounded-lg" />
                <div className="space-y-1.5">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-3 w-24" />
                </div>
              </div>
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-5/6" />
            </Card>
            <Card className="gap-3 p-5 shadow-xs">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-24 w-full" />
            </Card>
          </div>
        </div>
      </div>
    );
  }

  if (error || !item) {
    return (
      <Card className="gap-3 p-8 shadow-xs">
        <p className="text-sm font-semibold text-foreground">{t('detail.notFound')}</p>
        <div>
          <Link
            to={backTarget.to}
            data-testid="detail-back-link"
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'gap-1.5')}
          >
            <ArrowLeft className="size-3.5" />
            <span>{t(backTarget.labelKey)}</span>
          </Link>
        </div>
      </Card>
    );
  }

  const skillMdContent =
    typeof item.metadata?.skill_md_content === 'string' ? item.metadata.skill_md_content : '';
  const skillMdPath =
    typeof item.metadata?.skill_md_path === 'string' ? item.metadata.skill_md_path : 'SKILL.md';
  const detectedFiles = Array.isArray(item.metadata?.detected_files)
    ? (item.metadata.detected_files as string[])
    : [];
  const stars = typeof item.metadata?.stars === 'number' ? item.metadata.stars : null;
  const forks = typeof item.metadata?.forks === 'number' ? item.metadata.forks : null;
  const language = typeof item.metadata?.language === 'string' ? item.metadata.language : '';
  const license = typeof item.metadata?.license === 'string' ? item.metadata.license : '';
  const hfUpvotes = typeof item.metadata?.upvotes === 'number' ? item.metadata.upvotes : null;
  const arxivId = typeof item.metadata?.arxivId === 'string' ? item.metadata.arxivId : '';
  const arxivUrl = typeof item.metadata?.arxivUrl === 'string' ? item.metadata.arxivUrl : '';
  const organization =
    typeof item.metadata?.organization === 'string' ? item.metadata.organization : '';
  const security = item.analysis?.securityReport;

  const primaryTitle = getLocalizedTitle(item, locale);
  const secondaryTitle = getSecondaryTitle(item, locale);
  const localizedSourceName = formatShortSourceName(item.sourceName, locale);
  const translateUrl = buildTranslateUrl(item.canonicalUrl, locale);

  const analysisScore =
    typeof item.analysis?.score === 'number'
      ? Math.max(0, Math.min(100, Math.round(item.analysis.score)))
      : 0;
  const scoreBarTone =
    analysisScore >= 75
      ? 'bg-emerald-500 dark:bg-emerald-400'
      : analysisScore >= 55
        ? 'bg-amber-500 dark:bg-amber-400'
        : 'bg-muted-foreground/50';

  const zhSummary = getExplicitSummaryForLang(item, 'zh', 600);
  const enSummary = getExplicitSummaryForLang(item, 'en', 600);
  const zhHighlights = getExplicitHighlightsForLang(item, 'zh', 3);
  const enHighlights = getExplicitHighlightsForLang(item, 'en', 3);

  const singleSummary =
    summaryLang === 'en'
      ? getLocalizedSummary(item, 'en', 600)
      : getLocalizedSummary(item, 'zh-CN', 600);
  const singleHighlights =
    summaryLang === 'en'
      ? getLocalizedHighlights(item, 'en', 3)
      : getLocalizedHighlights(item, 'zh-CN', 3);

  const bothPrimarySummary = zhSummary || getLocalizedSummary(item, 'zh-CN', 600);
  const bothSecondarySummary =
    enSummary && enSummary.trim() !== bothPrimarySummary.trim() ? enSummary : null;
  const bothPrimaryHighlights =
    zhHighlights.length > 0 ? zhHighlights : getLocalizedHighlights(item, 'zh-CN', 3);
  const bothSecondaryHighlights =
    enHighlights.length > 0 && enHighlights.join('|') !== bothPrimaryHighlights.join('|')
      ? enHighlights
      : [];

  const excerptContext = {
    repoFullName:
      typeof item.metadata?.repo_full_name === 'string' ? item.metadata.repo_full_name : null,
    defaultBranch:
      typeof item.metadata?.default_branch === 'string' ? item.metadata.default_branch : null,
    canonicalUrl: item.canonicalUrl,
  };
  const rawBodyText = cleanMarkdownExcerpt(
    item.rawContent || item.rawSummary || '',
    excerptContext
  );
  const hasChineseAiSummary = Boolean(
    zhSummary || hasCjkText(item.analysis?.summaryZh || item.analysis?.oneLiner),
  );
  const shouldCollapseExcerptByDefault =
    locale === 'zh-CN' &&
    hasChineseAiSummary &&
    rawBodyText.length > 0 &&
    isPredominantlyLatin(rawBodyText);
  const showExcerptContent = !shouldCollapseExcerptByDefault || excerptExpanded;

  return (
    <div className="space-y-5">
      {/* Reader Header Controls */}
      <Card className="flex-row flex-wrap items-center justify-between gap-3 px-4 py-3 shadow-xs">
        <Link
          to={backTarget.to}
          data-testid="detail-back-link"
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'sm' }),
            '-ml-2 min-h-[36px] gap-1.5 text-muted-foreground hover:text-foreground md:min-h-0',
          )}
        >
          <ArrowLeft className="size-4" />
          <span>{t(backTarget.labelKey)}</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          {isAuthenticated && (
            <Button
              type="button"
              variant={autoMarkRead ? 'secondary' : 'outline'}
              size="sm"
              onClick={() => setAutoMarkRead((v) => !v)}
              className={cn(
                'min-h-[36px] px-2.5 md:min-h-0',
                !autoMarkRead && 'text-muted-foreground hover:text-foreground',
              )}
              title={t('detail.autoReadTitle')}
            >
              {autoMarkRead ? t('detail.autoReadOn') : t('detail.autoReadOff')}
            </Button>
          )}

          <Button
            type="button"
            variant={itemIsRead ? 'secondary' : 'outline'}
            size="sm"
            onClick={() => {
              autoMarkedIdRef.current = item.id;
              markItemRead(item.id, !itemIsRead);
            }}
            className="min-h-[36px] md:min-h-0"
            title={itemIsRead ? t('feed.markUnreadTitle') : t('feed.markReadTitle')}
          >
            {itemIsRead ? (
              <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Circle className="size-3.5 text-muted-foreground" />
            )}
            <span>{itemIsRead ? t('detail.readMarkUnread') : t('detail.markRead')}</span>
          </Button>

          {isAuthenticated && (
            <Button
              type="button"
              variant={item.note.isBookmarked ? 'default' : 'outline'}
              size="sm"
              onClick={() =>
                requireAuth(() =>
                  noteMutation.mutate({ isBookmarked: !item.note.isBookmarked }),
                )
              }
              disabled={noteMutation.isPending}
              className="min-h-[36px] md:min-h-0"
            >
              <Bookmark
                className={cn('size-3.5', item.note.isBookmarked && 'fill-current')}
              />
              <span>{item.note.isBookmarked ? t('detail.bookmarked') : t('detail.bookmark')}</span>
            </Button>
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleCopy('link')}
            className={cn(
              'min-h-[36px] px-2.5 md:min-h-0',
              copiedKind === 'link'
                ? 'border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-700 hover:bg-emerald-500/[0.12] hover:text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-400'
                : 'text-foreground',
            )}
            title={t('detail.copyLinkTitle')}
          >
            {copiedKind === 'link' ? (
              <Check className="size-3.5" />
            ) : (
              <Link2 className="size-3.5 text-muted-foreground" />
            )}
            <span>{copiedKind === 'link' ? t('common.copied') : t('detail.copyLink')}</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleCopy('md')}
            className={cn(
              'min-h-[36px] px-2.5 md:min-h-0',
              copiedKind === 'md'
                ? 'border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-700 hover:bg-emerald-500/[0.12] hover:text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-400'
                : 'text-foreground',
            )}
            title={t('detail.copyMarkdownTitle')}
          >
            {copiedKind === 'md' ? (
              <Check className="size-3.5" />
            ) : (
              <Copy className="size-3.5 text-muted-foreground" />
            )}
            <span>{copiedKind === 'md' ? t('common.copied') : t('detail.copyMarkdown')}</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShareOpen(true)}
            className="min-h-[36px] gap-1.5 px-2.5 text-foreground md:min-h-0"
            title={t('share.cardButtonTitle')}
          >
            <Share2 className="size-3.5 text-muted-foreground" />
            <span>{t('weekly.shareCard')}</span>
          </Button>

          <a
            href={item.canonicalUrl}
            target="_blank"
            rel="noreferrer"
            onClick={() => markItemRead(item.id, true)}
            className={cn(
              buttonVariants({ variant: 'outline', size: 'sm' }),
              'min-h-[36px] md:min-h-0',
            )}
          >
            <span>{t('detail.originalLink')}</span>
            <ExternalLink className="size-3.5" />
          </a>

          <a
            href={translateUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => markItemRead(item.id, true)}
            className={cn(
              buttonVariants({ variant: 'outline', size: 'sm' }),
              'min-h-[36px] gap-1.5 md:min-h-0',
            )}
            title={t('detail.translateOriginalTitle')}
          >
            <Languages className="size-3.5 text-muted-foreground" />
            <span>{t('detail.translateOriginal')}</span>
          </a>
        </div>
      </Card>

      {/* Split Two-Column Reader & Intelligence Panel */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_430px]">
        {/* Left Column: Reader + GitHub Metrics + SKILL.md Inspector */}
        <section className="min-w-0 space-y-4">
          <Card className="min-w-0 gap-0 p-4 shadow-xs sm:p-7">
            <div className="flex flex-wrap items-center gap-1.5">
              <ContentTypeBadge type={item.contentType} />
              <ProvenanceBadge provenance={item.provenance} />
              <SecurityBadge
                riskLevel={security?.risk_level}
                hasSkillMd={security?.has_skill_md}
              />
            </div>

            <h1 className="mt-3.5 text-xl font-bold leading-snug tracking-tight text-foreground sm:text-2xl">
              {primaryTitle}
            </h1>
            {secondaryTitle && (
              <p className="mt-1 line-clamp-2 break-words text-xs leading-relaxed text-muted-foreground/80">
                {secondaryTitle}
              </p>
            )}

            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span>{t('detail.author', { author: item.author || t('common.unknown') })}</span>
              <span title={item.sourceName}>
                {t('detail.source', { source: localizedSourceName || item.sourceName })}
              </span>
              <time dateTime={item.publishedAt} className="font-mono tabular-nums">
                {formatDateTime(item.publishedAt, locale)}
              </time>
            </div>

            {/* GitHub & HF Papers Hard Metrics Strip */}
            {(stars !== null ||
              forks !== null ||
              language ||
              license ||
              hfUpvotes !== null ||
              arxivId ||
              organization ||
              detectedFiles.length > 0) && (
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-border bg-muted/40 px-3.5 py-2.5 font-mono text-xs tabular-nums">
                {stars !== null && (
                  <span className="inline-flex items-center gap-1 text-foreground">
                    <Star className="size-3.5 text-amber-600 dark:text-amber-400" />
                    {t('detail.stars', { count: stars.toLocaleString() })}
                  </span>
                )}
                {forks !== null && (
                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                    <GitFork className="size-3.5" />
                    {t('detail.forks', { count: forks.toLocaleString() })}
                  </span>
                )}
                {hfUpvotes !== null && hfUpvotes > 0 && (
                  <span className="inline-flex items-center gap-1 text-foreground">
                    <ArrowUp className="size-3.5" />
                    {t('feed.hfUpvotes', { count: hfUpvotes })}
                  </span>
                )}
                {organization && <span className="text-muted-foreground">{organization}</span>}
                {arxivId && arxivUrl && (
                  <a
                    href={arxivUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="fathom-link text-foreground"
                  >
                    arXiv:{arxivId}
                  </a>
                )}
                {language && (
                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                    <Code2 className="size-3.5" />
                    {language}
                  </span>
                )}
                {license && (
                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                    <Scale className="size-3.5" />
                    {license}
                  </span>
                )}
                {detectedFiles.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {detectedFiles.map((file) => (
                      <Badge
                        key={file}
                        variant="outline"
                        className="h-5 bg-background px-1.5 py-0 font-mono text-[11px] font-normal text-foreground"
                      >
                        {file}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Multi-Source Resonance & Related Coverage (placed in left main column above excerpt to balance desktop layout) */}
            {((item.resonanceCount ?? 1) > 1 || (item.relatedSignals?.length ?? 0) > 0) && (
              <ResonanceRelatedList item={item} variant="panel" className="mt-5" />
            )}

            {/* Reader vs SKILL.md Inspector Tabs */}
            {skillMdContent && (
              <div className="mt-5 border-b border-border pb-3">
                <Tabs
                  value={activeTab}
                  onValueChange={(next) => setActiveTab(next === 'skill' ? 'skill' : 'reader')}
                >
                  <TabsList className="h-8">
                    <TabsTrigger value="reader" className="px-3 text-xs">
                      {t('detail.tabReader')}
                    </TabsTrigger>
                    <TabsTrigger value="skill" className="px-3 font-mono text-xs">
                      <FileCode2 className="size-3.5" />
                      <span>{skillMdPath}</span>
                    </TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
            )}

            <div className="mt-5 min-w-0 max-w-full">
              {activeTab === 'skill' && skillMdContent ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between rounded-md border border-border bg-muted px-3 py-2 font-mono text-xs tabular-nums text-muted-foreground">
                    <span>{t('detail.inspectedFile', { path: skillMdPath })}</span>
                    <span>
                      {t('detail.charsCount', { count: skillMdContent.length.toLocaleString() })}
                    </span>
                  </div>
                  <pre className="max-w-full overflow-x-auto rounded-lg border border-border bg-[#161616] p-4 font-mono text-xs leading-relaxed text-neutral-200">
                    {skillMdContent}
                  </pre>
                </div>
              ) : (
                <div className="space-y-3">
                  {shouldCollapseExcerptByDefault && (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/30 px-3.5 py-2.5">
                      <span className="text-xs font-medium text-muted-foreground">
                        {t('preview.sourceExcerpt')}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => setExcerptExpanded((v) => !v)}
                        aria-expanded={excerptExpanded}
                        className="h-7 gap-1 rounded-full bg-background px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                      >
                        <span>
                          {excerptExpanded
                            ? t('preview.collapseOriginalExcerpt')
                            : t('preview.expandOriginalExcerpt')}
                        </span>
                        {excerptExpanded ? (
                          <ChevronUp className="size-3.5" />
                        ) : (
                          <ChevronDown className="size-3.5" />
                        )}
                      </Button>
                    </div>
                  )}

                  {showExcerptContent && (
                    <div className="fathom-prose max-w-full overflow-x-auto text-foreground">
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
                  )}
                </div>
              )}
            </div>
          </Card>
        </section>

        {/* Right Column: Verification Scorecard, Ask AI Q&A, Security Report, Personal Notes */}
        <aside className="space-y-4">
          {/* Verification Scorecard */}
          <Card className="gap-4 py-5 shadow-xs">
            <CardHeader className="block px-5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <ScoreDial score={item.analysis?.score} />
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-sm font-semibold tracking-tight text-foreground">
                      {t('detail.scorecardTitle')}
                    </CardTitle>
                    <VerdictBadge verdict={item.analysis?.verdict} />
                  </div>
                </div>

                {isAdmin && (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    onClick={() => requireAdmin(() => reanalyzeMutation.mutate())}
                    disabled={reanalyzeMutation.isPending}
                    className="rounded-full text-muted-foreground hover:text-foreground"
                    title={t('detail.reanalyzeTitle')}
                    aria-label={t('detail.reanalyzeTitle')}
                  >
                    <RefreshCw
                      className={cn('size-3.5', reanalyzeMutation.isPending && 'animate-spin')}
                    />
                  </Button>
                )}
              </div>
            </CardHeader>

            {item.analysis && (
              <CardContent className="space-y-4 px-5 text-sm">
                {/* Bilingual Micro-Toggle + Slim 0–100 Score Bar */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className="inline-flex h-6 items-center rounded-md border border-border/80 bg-muted/40 p-0.5 text-[11px]"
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
                              'inline-flex h-full items-center rounded-[4px] px-2 font-medium leading-none transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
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
                    <div className="flex items-center gap-1.5">
                      <ResonanceBoostPill
                        resonanceBoost={item.resonanceBoost}
                        resonanceCount={item.resonanceCount}
                      />
                      <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                        {analysisScore} / 100
                      </span>
                    </div>
                  </div>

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
                </div>

                {summaryLang === 'both' ? (
                  <div className="space-y-2">
                    {bothPrimarySummary && (
                      <p className="font-medium leading-relaxed text-foreground">
                        {bothPrimarySummary}
                      </p>
                    )}
                    {bothSecondarySummary && (
                      <p className="border-l-2 border-border pl-3 text-xs leading-relaxed text-muted-foreground">
                        {bothSecondarySummary}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="font-medium leading-relaxed text-foreground">{singleSummary}</p>
                )}

                {/* Flagship Prominent "What You Can Use It For" Callout (before technical highlights) */}
                {item.analysis.fitScenarios && (
                  <div
                    data-testid="detail-use-case-callout"
                    className="rounded-xl border border-emerald-200/80 border-l-4 border-l-emerald-500 bg-emerald-50/60 p-4 sm:p-5 dark:border-emerald-800/50 dark:border-l-emerald-400 dark:bg-emerald-950/25"
                  >
                    <h3 className="flex items-center gap-2 text-xs font-semibold tracking-tight text-emerald-800 dark:text-emerald-300">
                      <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300">
                        <Lightbulb className="size-3.5" aria-hidden="true" />
                      </span>
                      <span>{t('detail.fitScenariosProminent')}</span>
                    </h3>
                    <p className="mt-2.5 text-[15px] font-medium leading-relaxed text-foreground sm:text-base">
                      {item.analysis.fitScenarios}
                    </p>
                  </div>
                )}

                <Separator />

                <div>
                  <h3 className="text-xs font-semibold text-muted-foreground">
                    {t('detail.keyHighlights')}
                  </h3>
                  {summaryLang === 'both' ? (
                    <div className="mt-2 space-y-2.5">
                      {bothPrimaryHighlights.length > 0 && (
                        <ul className="space-y-1.5 text-xs leading-relaxed text-foreground/85">
                          {bothPrimaryHighlights.map((h, idx) => (
                            <li key={`zh-${idx}`} className="flex items-start gap-2">
                              <span
                                className="mt-2 size-1 shrink-0 rounded-full bg-muted-foreground/70"
                                aria-hidden="true"
                              />
                              <span>{h}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {bothSecondaryHighlights.length > 0 && (
                        <ul className="space-y-1.5 border-l-2 border-border pl-3 text-xs leading-relaxed text-muted-foreground">
                          {bothSecondaryHighlights.map((h, idx) => (
                            <li key={`en-${idx}`} className="flex items-start gap-2">
                              <span
                                className="mt-2 size-1 shrink-0 rounded-full bg-muted-foreground/60"
                                aria-hidden="true"
                              />
                              <span>{h}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ) : (
                    <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-foreground/85">
                      {singleHighlights.map((h, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span
                            className="mt-2 size-1 shrink-0 rounded-full bg-muted-foreground/70"
                            aria-hidden="true"
                          />
                          <span>{h}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {item.analysis.tags?.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {item.analysis.tags.map((tag) => (
                      <Link
                        key={tag}
                        to={`/?tag=${encodeURIComponent(tag)}`}
                        title={t('feed.filterByTagTitle', { tag })}
                        className={cn(
                          badgeVariants({ variant: 'outline' }),
                          'h-5 bg-background px-2 py-0 font-mono text-[11px] font-normal text-muted-foreground transition-colors hover:border-foreground/30 hover:bg-accent hover:text-accent-foreground',
                        )}
                      >
                        #{tag}
                      </Link>
                    ))}
                  </div>
                )}
              </CardContent>
            )}
          </Card>

          {/* Ask AI about this article/repo (Admin only) */}
          {isAdmin && (
            <Card className="gap-3 py-5 shadow-xs">
              <CardHeader className="block px-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="size-4 text-foreground" />
                    <CardTitle className="text-sm font-semibold tracking-tight text-foreground">
                      {t('detail.askAiTitle')}
                    </CardTitle>
                  </div>
                  {qaHistory.length > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => setQaHistory([])}
                      className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
                    >
                      {t('detail.clearChat')}
                    </Button>
                  )}
                </div>
              </CardHeader>

              <CardContent className="px-5">
                <div className="space-y-3">
                  {qaHistory.length > 0 ? (
                    <div className="fathom-scroll max-h-80 space-y-3 overflow-y-auto pr-1">
                      {qaHistory.map((entry) => (
                        <div key={entry.id} className="space-y-2">
                          <div className="rounded-md bg-muted px-3 py-2 text-xs font-medium text-foreground">
                            <span className="mr-2 font-mono text-[11px] text-muted-foreground">
                              {t('detail.qaYou')}
                            </span>
                            {entry.question}
                          </div>
                          <div className="rounded-md border border-border bg-muted/30 p-3">
                            <div className="fathom-prose-compact max-w-full overflow-x-auto text-foreground">
                              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                                {entry.answer}
                              </ReactMarkdown>
                            </div>
                            <Separator className="my-2" />
                            <div className="flex items-center justify-between font-mono text-[10px] tabular-nums text-muted-foreground">
                              <span>{entry.modelName}</span>
                              <span>{entry.askedAt}</span>
                            </div>
                          </div>
                        </div>
                      ))}
                      <div ref={qaEndRef} />
                    </div>
                  ) : (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {t('detail.askEmptyHint')}
                    </p>
                  )}

                  {qaError && (
                    <p
                      role="alert"
                      className="rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
                    >
                      {qaError}
                    </p>
                  )}

                  {/* One-Click Quick AI Deep-Reading Presets */}
                  <div className="flex flex-wrap gap-1.5">
                    {askPresets.map((preset) => (
                      <Button
                        key={preset.id}
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => submitQuestion(preset.prompt)}
                        disabled={askMutation.isPending}
                        title={preset.prompt}
                        className="min-h-[34px] rounded-full bg-background px-2.5 text-left text-xs font-medium md:min-h-0"
                      >
                        <MessageSquareText className="size-3 shrink-0 text-muted-foreground" />
                        <span>{preset.label}</span>
                      </Button>
                    ))}
                  </div>

                  <form onSubmit={handleAskSubmit} className="flex items-center gap-2">
                    <Input
                      type="text"
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                      disabled={askMutation.isPending}
                      placeholder={t('detail.askPlaceholder')}
                      className="h-9 min-w-0 flex-1 bg-background text-xs md:h-8"
                    />
                    <Button
                      type="submit"
                      variant="default"
                      size="icon-sm"
                      disabled={askMutation.isPending || !question.trim()}
                      className="size-9 md:size-8"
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
              </CardContent>
            </Card>
          )}

          {/* Skill & Security Report */}
          <Card className="gap-3 py-5 shadow-xs">
            <CardHeader className="block px-5">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-sm font-semibold tracking-tight text-foreground">
                  {t('detail.securityAuditTitle')}
                </CardTitle>
                <SecurityBadge
                  riskLevel={security?.risk_level}
                  hasSkillMd={security?.has_skill_md}
                />
              </div>
            </CardHeader>

            <CardContent className="px-5">
              {security && security.findings.length > 0 ? (
                <div className="space-y-2.5">
                  {security.findings.map((finding, idx) => (
                    <div
                      key={`${finding.rule_id}-${idx}`}
                      className={cn(
                        'rounded-md border p-3 text-xs',
                        finding.severity === 'high'
                          ? 'border-destructive/30 bg-destructive/10'
                          : 'border-amber-500/30 bg-amber-500/[0.08] dark:border-amber-400/30 dark:bg-amber-400/10',
                      )}
                    >
                      <div className="flex items-center gap-1.5 font-semibold text-foreground">
                        <ShieldAlert
                          className={cn(
                            'size-3.5 shrink-0',
                            finding.severity === 'high'
                              ? 'text-destructive'
                              : 'text-amber-700 dark:text-amber-400',
                          )}
                        />
                        <span>{finding.title}</span>
                      </div>
                      <p className="mt-1.5 break-all rounded-sm border border-border/60 bg-background/80 px-2 py-1 font-mono text-[11px] text-foreground">
                        {finding.evidence}
                      </p>
                      <p className="mt-1.5 leading-relaxed text-muted-foreground">
                        {finding.recommendation}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex items-start gap-2 rounded-md border border-emerald-500/25 bg-emerald-500/[0.06] p-3 text-xs leading-relaxed text-muted-foreground dark:border-emerald-400/25 dark:bg-emerald-400/10">
                  <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    {t('detail.securityCleanBefore')}
                    <code className="rounded-sm bg-muted px-1 py-0.5 font-mono text-foreground">
                      rm -rf
                    </code>
                    {t('detail.securityCleanAfter')}
                  </span>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Personal Markdown Notes */}
          <Card className="gap-3 py-5 shadow-xs">
            <CardHeader className="block px-5">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-sm font-semibold tracking-tight text-foreground">
                  {t('detail.notesTitle')}
                </CardTitle>
                {isAuthenticated && savedNotice && (
                  <Badge variant="success" className="h-5 px-1.5 py-0 text-[11px]">
                    {t('common.saved')}
                  </Badge>
                )}
              </div>
            </CardHeader>

            <CardContent className="px-5">
              {!isAuthenticated ? (
                <div className="rounded-md border border-border bg-muted/45 p-3.5 text-xs">
                  <p className="leading-relaxed text-muted-foreground">
                    {t('detail.notesGuestPrompt')}
                  </p>
                  <Button
                    type="button"
                    variant="default"
                    size="xs"
                    onClick={openLoginModal}
                    className="mt-2.5 gap-1.5 px-3"
                  >
                    <LogIn className="size-3.5" />
                    <span>{t('nav.signIn')}</span>
                  </Button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <Textarea
                    rows={5}
                    value={noteDraft}
                    onChange={(e) => setNoteDraft(e.target.value)}
                    placeholder={t('detail.notesPlaceholderAdmin')}
                    className="bg-background font-mono text-xs leading-relaxed"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">
                      {t('detail.notesExportHint')}
                    </span>
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      onClick={() =>
                        requireAuth(() =>
                          noteMutation.mutate({
                            noteMarkdown: noteDraft,
                            isBookmarked: item.note.isBookmarked || noteDraft.trim().length > 0,
                          }),
                        )
                      }
                      disabled={noteMutation.isPending}
                    >
                      <Save className="size-3.5" />
                      <span>
                        {noteMutation.isPending ? t('common.saving') : t('detail.saveNote')}
                      </span>
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </aside>
      </div>

      {shareOpen && (
        <Suspense fallback={null}>
          <SharePosterDialog
            open={shareOpen}
            onOpenChange={setShareOpen}
            mode="item"
            item={item}
          />
        </Suspense>
      )}
    </div>
  );
}
