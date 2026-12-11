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
import type { ItemCard } from '../types';
import {
  ContentTypeBadge,
  ProvenanceBadge,
  ScoreDial,
  SecurityBadge,
  VerdictBadge,
} from './Badges';
import { FathomMascot } from './FathomMascot';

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
      <div className="flex h-full flex-col items-center justify-center bg-canvas px-8 text-center">
        <div className="flex max-w-xs flex-col items-center">
          <FathomMascot variant="radar" size="lg" />
          <p className="mt-4 text-sm font-semibold tracking-tight text-ink">
            {t('preview.emptyTitle')}
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">{t('preview.emptyDesc')}</p>
          <div className="mt-4 inline-flex items-center gap-1.5 text-[11px] text-muted">
            <kbd className="rounded border border-line bg-rail px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink">
              j
            </kbd>
            <span>/</span>
            <kbd className="rounded border border-line bg-rail px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink">
              k
            </kbd>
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
    <div className="flex h-full flex-col bg-canvas">
      {/* Sticky Preview Toolbar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-canvas px-5 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {isAuthenticated && (
            <>
              <button
                type="button"
                onClick={() => onToggleRead(item)}
                className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                  item.note.isRead
                    ? 'border-line bg-elevated text-ink'
                    : 'border-line bg-surface text-muted hover:bg-elevated hover:text-ink'
                }`}
                title={item.note.isRead ? t('feed.markUnreadTitle') : t('feed.markReadTitle')}
              >
                {item.note.isRead ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-sem-green" />
                ) : (
                  <Circle className="h-3.5 w-3.5" />
                )}
                <span>{item.note.isRead ? t('feed.read') : t('feed.unread')}</span>
              </button>

              <button
                type="button"
                onClick={() => onToggleBookmark(item)}
                className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                  item.note.isBookmarked
                    ? 'border-selected bg-selected text-selected-ink'
                    : 'border-line bg-surface text-muted hover:bg-elevated hover:text-ink'
                }`}
                title={
                  item.note.isBookmarked
                    ? t('feed.removeBookmarkTitle')
                    : t('feed.bookmarkToLibraryTitle')
                }
              >
                <Bookmark
                  className={`h-3.5 w-3.5 ${item.note.isBookmarked ? 'fill-current' : ''}`}
                />
                <span>{item.note.isBookmarked ? t('feed.saved') : t('feed.save')}</span>
              </button>
            </>
          )}

          <a
            href={active.canonicalUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-muted transition-colors hover:bg-elevated hover:text-ink"
            title={t('feed.openCanonicalTitle')}
          >
            <span>{t('detail.originalLink')}</span>
            <ExternalLink className="h-3 w-3" />
          </a>

          <button
            type="button"
            onClick={() => void handleCopy('link')}
            className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors ${
              copiedKind === 'link'
                ? 'border-sem-green/30 bg-sem-green/[0.06] text-sem-green'
                : 'border-line bg-surface text-muted hover:bg-elevated hover:text-ink'
            }`}
            title={t('detail.copyLinkTitle')}
          >
            {copiedKind === 'link' ? (
              <Check className="h-3 w-3" />
            ) : (
              <Link2 className="h-3 w-3" />
            )}
            <span>{copiedKind === 'link' ? t('common.copied') : t('detail.copyLink')}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopy('md')}
            className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors ${
              copiedKind === 'md'
                ? 'border-sem-green/30 bg-sem-green/[0.06] text-sem-green'
                : 'border-line bg-surface text-muted hover:bg-elevated hover:text-ink'
            }`}
            title={t('detail.copyMarkdownTitle')}
          >
            {copiedKind === 'md' ? (
              <Check className="h-3 w-3" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
            <span>{copiedKind === 'md' ? t('common.copied') : t('detail.copyMarkdown')}</span>
          </button>
        </div>

        <Link
          to={`/items/${item.id}`}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-selected px-3 text-xs font-medium text-selected-ink transition-opacity hover:opacity-90"
        >
          <Maximize2 className="h-3 w-3" />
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
                <span className="inline-flex items-center gap-1 font-mono text-xs tabular-nums text-muted">
                  <Star className="h-3 w-3" />
                  {stars.toLocaleString()}
                </span>
              )}
              {hnPoints !== null && hnPoints > 0 && (
                <span className="inline-flex items-center gap-1 font-mono text-xs tabular-nums text-muted">
                  <Flame className="h-3 w-3" />
                  {t('feed.hnPoints', { points: hnPoints })}
                </span>
              )}
              {hfUpvotes !== null && hfUpvotes > 0 && (
                <span className="inline-flex items-center gap-1 font-mono text-xs tabular-nums text-muted">
                  <ArrowUp className="h-3 w-3" />
                  {t('feed.hfUpvotes', { count: hfUpvotes })}
                </span>
              )}
              {arxivUrl && arxivId && (
                <a
                  href={arxivUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="fathom-link font-mono text-xs text-muted hover:text-ink"
                >
                  arXiv:{arxivId}
                </a>
              )}
            </div>

            <h2 className="text-xl font-bold leading-snug tracking-tight text-ink">
              <Link to={`/items/${item.id}`} className="fathom-link text-ink">
                {active.title}
              </Link>
            </h2>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
              <span className="font-medium text-ink">{active.sourceName}</span>
              {active.author && active.author !== active.sourceName && (
                <span>{active.author}</span>
              )}
              <time dateTime={active.publishedAt} className="font-mono tabular-nums">
                {formatDateTime(active.publishedAt, locale)}
              </time>
            </div>
          </header>

          {/* Compact AI Verification Card */}
          {active.analysis && (
            <section className="rounded-card border border-line bg-rail p-4">
              <div className="flex items-start gap-3.5">
                <ScoreDial score={active.analysis.score} />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-ink">
                      {t('preview.aiCardTitle')}
                    </span>
                    <VerdictBadge verdict={active.analysis.verdict} />
                    {active.analysis.modelName && (
                      <span className="font-mono text-[11px] text-muted">
                        {active.analysis.modelName}
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-medium leading-relaxed text-ink">
                    {getCardSummary(active, 400)}
                  </p>
                </div>
              </div>

              {active.analysis.highlights?.length > 0 && (
                <ul className="mt-3 space-y-1 border-t border-line pt-3 text-xs leading-relaxed text-ink/90">
                  {active.analysis.highlights.map((h, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-ink/70" />
                      <span>{h}</span>
                    </li>
                  ))}
                </ul>
              )}

              {active.analysis.tags?.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {active.analysis.tags.map((tag) => {
                    const isActive =
                      Boolean(activeTag) &&
                      activeTag!.toLowerCase() === tag.toLowerCase();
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
                          className={`rounded border px-1.5 py-0.5 font-mono text-[11px] transition-colors ${
                            isActive
                              ? 'border-selected bg-selected text-selected-ink'
                              : 'border-line bg-surface text-muted hover:border-ink/30 hover:bg-elevated hover:text-ink'
                          }`}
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
                        className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px] text-muted transition-colors hover:border-ink/30 hover:bg-elevated hover:text-ink"
                      >
                        #{tag}
                      </Link>
                    );
                  })}
                </div>
              )}

              {/* Skill Security Banner (shown when SKILL.md present or medium/high risk) */}
              {hasSecurityNotice && security && (
                <div
                  className={`mt-3 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                    security.risk_level === 'high'
                      ? 'border-sem-red/30 bg-sem-red/[0.06] text-sem-red'
                      : security.risk_level === 'medium'
                        ? 'border-sem-amber/30 bg-sem-amber/[0.06] text-sem-amber'
                        : 'border-sem-green/25 bg-sem-green/[0.05] text-sem-green'
                  }`}
                >
                  <span className="flex items-center gap-1.5 font-medium">
                    {security.findings.length > 0 ? (
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>
                      {security.findings.length > 0
                        ? t('preview.securityFindingsCount', { count: security.findings.length })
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
            </section>
          )}

          {/* Optional Reader vs SKILL.md Toggle */}
          {skillMdContent && (
            <div className="flex items-center gap-1.5 border-b border-line pb-2.5">
              <button
                type="button"
                onClick={() => setContentTab('reader')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  contentTab === 'reader'
                    ? 'bg-selected text-selected-ink'
                    : 'text-muted hover:bg-elevated hover:text-ink'
                }`}
              >
                {t('detail.tabReader')}
              </button>
              <button
                type="button"
                onClick={() => setContentTab('skill')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-mono text-xs font-medium transition-colors ${
                  contentTab === 'skill'
                    ? 'bg-selected text-selected-ink'
                    : 'border border-line text-muted hover:bg-elevated hover:text-ink'
                }`}
              >
                <FileCode2 className="h-3 w-3" />
                <span>{skillMdPath}</span>
              </button>
            </div>
          )}

          {/* Rendered Markdown Article / README Preview */}
          <section className="min-w-0 max-w-full">
            {contentTab === 'skill' && skillMdContent ? (
              <pre className="max-w-full overflow-x-auto rounded-lg border border-line bg-[#161616] p-4 font-mono text-xs leading-relaxed text-neutral-200">
                {skillMdContent}
              </pre>
            ) : detail ? (
              <div className="fathom-prose max-w-full overflow-x-auto text-ink">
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
                  <p className="text-sm leading-relaxed text-ink/90">{active.rawSummary}</p>
                )}
                {detailLoading && (
                  <div className="flex items-center gap-2 text-xs text-muted">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>{t('preview.loadingContent')}</span>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Inline Q&A Responses */}
          {qaMessages.length > 0 && (
            <section className="space-y-3 border-t border-line pt-4">
              {qaMessages.map((msg) => (
                <div key={msg.id} className="space-y-2">
                  <div className="rounded-lg bg-elevated px-3 py-2 text-xs font-medium text-ink">
                    <span className="mr-2 font-mono text-[11px] text-muted">
                      {t('detail.qaYou')}
                    </span>
                    {msg.question}
                  </div>
                  <div className="rounded-lg border border-line bg-rail p-3">
                    <div className="fathom-prose-compact max-w-full overflow-x-auto text-ink">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.answer}</ReactMarkdown>
                    </div>
                    <div className="mt-1.5 font-mono text-[10px] text-muted">{msg.modelName}</div>
                  </div>
                </div>
              ))}
              <div ref={qaEndRef} />
            </section>
          )}
        </div>
      </div>

      {/* Anchored Quick Ask AI Footer */}
      <div className="shrink-0 border-t border-line bg-rail px-5 py-2.5">
        {qaError && (
          <p className="mb-2 rounded-md border border-sem-red/30 bg-sem-red/[0.06] px-2.5 py-1 text-xs text-sem-red">
            {qaError}
          </p>
        )}
        {!isAdmin ? (
          <div className="flex items-center justify-between gap-3 text-xs text-muted">
            <span className="flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5" />
              <span>
                {isAuthenticated ? t('preview.quickAskAdminOnly') : t('preview.quickAskLoginHint')}
              </span>
            </span>
            {!isAuthenticated && (
              <button
                type="button"
                onClick={openLoginModal}
                className="shrink-0 rounded-md border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-elevated"
              >
                {t('nav.signIn')}
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {/* One-Click Quick AI Deep-Reading Presets */}
            <div className="fathom-scroll flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {askPresets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => submitQuestion(preset.prompt)}
                  disabled={askMutation.isPending}
                  title={preset.prompt}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:border-ink/30 hover:bg-elevated disabled:opacity-50"
                >
                  <Sparkles className="h-2.5 w-2.5 shrink-0 text-muted" />
                  <span>{preset.label}</span>
                </button>
              ))}
            </div>

            <form onSubmit={handleAskSubmit} className="flex items-center gap-2">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-muted" />
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                disabled={askMutation.isPending}
                placeholder={t('preview.quickAskPlaceholder')}
                className="h-8 min-w-0 flex-1 rounded-md border border-line bg-canvas px-3 text-xs text-ink outline-none transition-colors placeholder:text-muted focus:border-ink disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={askMutation.isPending || !question.trim()}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-selected text-selected-ink transition-opacity hover:opacity-90 disabled:opacity-45"
                title={t('detail.askSendAria')}
                aria-label={t('detail.askSendAria')}
              >
                {askMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
