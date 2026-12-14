import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowUp,
  Bookmark,
  Check,
  CheckCircle2,
  Circle,
  Copy,
  ExternalLink,
  FileCode2,
  Flame,
  Link2,
  Loader2,
  Lock,
  Maximize2,
  Send,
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
import { getCardSummary } from '../lib/signals';
import { cn } from '../lib/utils';
import type { ItemCard } from '../types';
import {
  ContentTypeBadge,
  ProvenanceBadge,
  ScoreDial,
  SecurityBadge,
  VerdictBadge,
} from './Badges';
import { FathomMascot } from './FathomMascot';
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
  onToggleBookmark,
  onToggleRead,
  activeTag,
  onTagClick,
}: {
  item: ItemCard | null;
  onToggleBookmark: (item: ItemCard) => void;
  onToggleRead: (item: ItemCard) => void;
  activeTag?: string;
  onTagClick?: (tag: string) => void;
}) {
  const { isAuthenticated, isAdmin, requireAdmin, openLoginModal } = useAuth();
  const { locale, t } = useI18n();
  const [contentTab, setContentTab] = useState<'reader' | 'skill'>('reader');
  const [question, setQuestion] = useState('');
  const [qaMessages, setQaMessages] = useState<QuickQaMessage[]>([]);
  const [qaError, setQaError] = useState<string | null>(null);
  const [copiedKind, setCopiedKind] = useState<'link' | 'md' | null>(null);
  const copyTimerRef = useRef<number | null>(null);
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

  // Reset local tab, Q&A & copy feedback state when switching selected item
  useEffect(() => {
    setContentTab('reader');
    setQuestion('');
    setQaMessages([]);
    setQaError(null);
    setCopiedKind(null);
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
    enabled: Boolean(item?.id),
    staleTime: 60_000,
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
  const security = active.analysis?.securityReport;
  const skillMdContent =
    typeof active.metadata?.skill_md_content === 'string' ? active.metadata.skill_md_content : '';
  const skillMdPath =
    typeof active.metadata?.skill_md_path === 'string' ? active.metadata.skill_md_path : 'SKILL.md';
  const stars = typeof active.metadata?.stars === 'number' ? active.metadata.stars : null;
  const hnPoints = typeof active.metadata?.hn_points === 'number' ? active.metadata.hn_points : null;
  const hfUpvotes = typeof active.metadata?.upvotes === 'number' ? active.metadata.upvotes : null;
  const arxivUrl = typeof active.metadata?.arxivUrl === 'string' ? active.metadata.arxivUrl : null;
  const arxivId = typeof active.metadata?.arxivId === 'string' ? active.metadata.arxivId : null;

  const hasSecurityNotice =
    security &&
    (security.has_skill_md ||
      security.risk_level === 'high' ||
      security.risk_level === 'medium' ||
      security.findings.length > 0);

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
      {/* Sticky Preview Toolbar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-background/95 px-5 py-2.5 backdrop-blur-sm">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {isAuthenticated && (
            <>
              <Button
                type="button"
                variant={item.note.isRead ? 'secondary' : 'outline'}
                size="xs"
                onClick={() => onToggleRead(item)}
                className={cn(
                  'gap-1.5 px-2.5',
                  !item.note.isRead && 'text-muted-foreground hover:text-foreground',
                )}
                title={item.note.isRead ? t('feed.markUnreadTitle') : t('feed.markReadTitle')}
              >
                {item.note.isRead ? (
                  <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Circle className="size-3.5" />
                )}
                <span>{item.note.isRead ? t('feed.read') : t('feed.unread')}</span>
              </Button>

              <Button
                type="button"
                variant={item.note.isBookmarked ? 'default' : 'outline'}
                size="xs"
                onClick={() => onToggleBookmark(item)}
                className={cn(
                  'gap-1.5 px-2.5',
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
            </>
          )}

          <a
            href={active.canonicalUrl}
            target="_blank"
            rel="noreferrer"
            className={cn(
              buttonVariants({ variant: 'outline', size: 'xs' }),
              'px-2.5 text-muted-foreground hover:text-foreground',
            )}
            title={t('feed.openCanonicalTitle')}
          >
            <span>{t('detail.originalLink')}</span>
            <ExternalLink className="size-3" />
          </a>

          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => void handleCopy('link')}
            className={cn(
              copiedKind === 'link'
                ? 'border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-700 hover:bg-emerald-500/[0.12] hover:text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-400'
                : 'text-muted-foreground hover:text-foreground',
            )}
            title={t('detail.copyLinkTitle')}
          >
            {copiedKind === 'link' ? (
              <Check className="size-3" />
            ) : (
              <Link2 className="size-3" />
            )}
            <span>{copiedKind === 'link' ? t('common.copied') : t('detail.copyLink')}</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => void handleCopy('md')}
            className={cn(
              copiedKind === 'md'
                ? 'border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-700 hover:bg-emerald-500/[0.12] hover:text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-400'
                : 'text-muted-foreground hover:text-foreground',
            )}
            title={t('detail.copyMarkdownTitle')}
          >
            {copiedKind === 'md' ? (
              <Check className="size-3" />
            ) : (
              <Copy className="size-3" />
            )}
            <span>{copiedKind === 'md' ? t('common.copied') : t('detail.copyMarkdown')}</span>
          </Button>
        </div>

        <Link
          to={`/items/${item.id}`}
          className={cn(buttonVariants({ variant: 'default', size: 'xs' }), 'gap-1.5 px-3')}
        >
          <Maximize2 className="size-3" />
          <span>{t('preview.fullReaderBtn')}</span>
        </Link>
      </div>

      {/* Scrollable Preview Body */}
      <div className="fathom-scroll min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto max-w-[72ch] space-y-5">
          {/* Header & Meta */}
          <header className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <ContentTypeBadge type={active.contentType} />
              <ProvenanceBadge provenance={active.provenance} />
              <SecurityBadge
                riskLevel={security?.risk_level}
                hasSkillMd={security?.has_skill_md}
              />
              {stars !== null && stars > 0 && (
                <span className="inline-flex items-center gap-1 font-mono text-xs tabular-nums text-muted-foreground">
                  <Star className="size-3" />
                  {stars.toLocaleString()}
                </span>
              )}
              {hnPoints !== null && hnPoints > 0 && (
                <span className="inline-flex items-center gap-1 font-mono text-xs tabular-nums text-muted-foreground">
                  <Flame className="size-3" />
                  {t('feed.hnPoints', { points: hnPoints })}
                </span>
              )}
              {hfUpvotes !== null && hfUpvotes > 0 && (
                <span className="inline-flex items-center gap-1 font-mono text-xs tabular-nums text-muted-foreground">
                  <ArrowUp className="size-3" />
                  {t('feed.hfUpvotes', { count: hfUpvotes })}
                </span>
              )}
              {arxivUrl && arxivId && (
                <a
                  href={arxivUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="fathom-link font-mono text-xs text-muted-foreground hover:text-foreground"
                >
                  arXiv:{arxivId}
                </a>
              )}
            </div>

            <h2 className="text-xl font-semibold leading-snug tracking-tight text-foreground">
              <Link to={`/items/${item.id}`} className="fathom-link text-foreground">
                {active.title}
              </Link>
            </h2>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{active.sourceName}</span>
              {active.author && active.author !== active.sourceName && (
                <span>{active.author}</span>
              )}
              <time dateTime={active.publishedAt} className="font-mono tabular-nums">
                {formatDateTime(active.publishedAt, locale)}
              </time>
            </div>
          </header>

          {/* Compact AI Verification Scorecard (AI 验货卡) */}
          {active.analysis && (
            <Card className="gap-0 bg-muted/35 py-0 shadow-xs">
              <CardHeader className="block p-4 pb-3">
                <div className="flex items-start gap-3.5">
                  <ScoreDial score={active.analysis.score} />
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <CardTitle className="text-xs font-semibold text-foreground">
                        {t('preview.aiCardTitle')}
                      </CardTitle>
                      <VerdictBadge verdict={active.analysis.verdict} />
                      {active.analysis.modelName && (
                        <Badge
                          variant="secondary"
                          className="h-5 border-border/60 px-1.5 py-0 font-mono text-[10px] font-normal text-muted-foreground"
                        >
                          {active.analysis.modelName}
                        </Badge>
                      )}
                    </div>
                    <p className="text-sm font-medium leading-relaxed text-foreground">
                      {getCardSummary(active, 400)}
                    </p>
                  </div>
                </div>
              </CardHeader>

              {(active.analysis.highlights?.length > 0 ||
                active.analysis.tags?.length > 0 ||
                (hasSecurityNotice && security)) && (
                <CardContent className="space-y-3 px-4 pb-4 pt-0">
                  {active.analysis.highlights?.length > 0 && (
                    <>
                      <Separator />
                      <ul className="space-y-1.5 text-xs leading-relaxed text-foreground/90">
                        {active.analysis.highlights.map((h, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <span
                              className="mt-2 size-1 shrink-0 rounded-full bg-foreground/65"
                              aria-hidden="true"
                            />
                            <span>{h}</span>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}

                  {active.analysis.tags?.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {active.analysis.tags.map((tag) => {
                        const isActive =
                          Boolean(activeTag) &&
                          activeTag!.toLowerCase() === tag.toLowerCase();
                        const tagClasses = cn(
                          badgeVariants({ variant: isActive ? 'default' : 'outline' }),
                          'h-5 px-1.5 py-0 font-mono text-[11px] font-normal leading-none transition-colors',
                          !isActive &&
                            'bg-background text-muted-foreground hover:border-foreground/30 hover:bg-accent hover:text-accent-foreground',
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

                  {/* Skill Security Alert Box (shown when SKILL.md present or medium/high risk) */}
                  {hasSecurityNotice && security && (
                    <div
                      role="status"
                      className={cn(
                        'flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs',
                        security.risk_level === 'high'
                          ? 'border-destructive/30 bg-destructive/10 text-destructive'
                          : security.risk_level === 'medium'
                            ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:border-amber-400/30 dark:text-amber-400'
                            : 'border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-400',
                      )}
                    >
                      <span className="flex items-center gap-1.5 font-medium">
                        {security.findings.length > 0 ? (
                          <ShieldAlert className="size-3.5 shrink-0" />
                        ) : (
                          <ShieldCheck className="size-3.5 shrink-0" />
                        )}
                        <span>
                          {security.findings.length > 0
                            ? t('preview.securityFindingsCount', {
                                count: security.findings.length,
                              })
                            : t('badge.risk.skillVerified')}
                        </span>
                      </span>
                      <Link
                        to={`/items/${item.id}`}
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

          {/* Optional Reader vs SKILL.md Toggle */}
          {skillMdContent && (
            <div className="border-b border-border pb-3">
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

          {/* Rendered Markdown Article / README Preview */}
          <section className="min-w-0 max-w-full">
            {contentTab === 'skill' && skillMdContent ? (
              <pre className="max-w-full overflow-x-auto rounded-lg border border-border bg-[#161616] p-4 font-mono text-xs leading-relaxed text-neutral-200">
                {skillMdContent}
              </pre>
            ) : detail ? (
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
                      <img className="h-auto max-w-full rounded-lg" loading="lazy" {...props} />
                    ),
                  }}
                >
                  {detail.rawContent || detail.rawSummary || t('detail.noContentSnapshot')}
                </ReactMarkdown>
              </div>
            ) : (
              <div className="space-y-3">
                {active.rawSummary && (
                  <p className="text-sm leading-relaxed text-foreground/90">{active.rawSummary}</p>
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
        </div>
      </div>

      {/* Anchored Quick Ask AI Footer */}
      <div className="shrink-0 border-t border-border bg-sidebar/70 px-5 py-2.5">
        {qaError && (
          <p
            role="alert"
            className="mb-2 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
          >
            {qaError}
          </p>
        )}
        {!isAdmin ? (
          <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Lock className="size-3.5 shrink-0" />
              <span>
                {isAuthenticated ? t('preview.quickAskAdminOnly') : t('preview.quickAskLoginHint')}
              </span>
            </span>
            {!isAuthenticated && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={openLoginModal}
                className="shrink-0 px-2.5"
              >
                {t('nav.signIn')}
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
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
        )}
      </div>
    </div>
  );
}
