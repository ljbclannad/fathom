import React, { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowLeft,
  ArrowUp,
  Bookmark,
  Check,
  CheckCircle2,
  Circle,
  Code2,
  Copy,
  ExternalLink,
  FileCode2,
  GitFork,
  Link2,
  Loader2,
  Lock,
  LogIn,
  MessageSquareText,
  RefreshCw,
  Save,
  Scale,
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
import {
  ContentTypeBadge,
  ProvenanceBadge,
  ScoreDial,
  SecurityBadge,
  VerdictBadge,
} from '../components/Badges';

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
  const { isAuthenticated, isAdmin, requireAuth, requireAdmin, openLoginModal } = useAuth();
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<'reader' | 'skill'>('reader');
  const [noteDraft, setNoteDraft] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const [copiedKind, setCopiedKind] = useState<'link' | 'md' | null>(null);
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
    queryKey: ['item', id],
    queryFn: () => api.getItem(id!),
    enabled: Boolean(id),
  });

  useEffect(() => {
    localStorage.setItem(AUTO_READ_STORAGE_KEY, String(autoMarkRead));
  }, [autoMarkRead]);

  // Reset per-item local state when switching articles
  useEffect(() => {
    setActiveTab('reader');
    setQuestion('');
    setQaHistory([]);
    setQaError(null);
    setCopiedKind(null);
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
      void queryClient.invalidateQueries({ queryKey: ['item', id] });
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['library'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
      if (variables.noteMarkdown !== undefined) {
        setSavedNotice(true);
        window.setTimeout(() => setSavedNotice(false), 2000);
      }
    },
  });

  // Gentle auto-mark-as-read for authenticated readers (both GitHub users and admins)
  useEffect(() => {
    if (!isAuthenticated || !autoMarkRead || !item) return;
    if (item.note.isRead) {
      autoMarkedIdRef.current = item.id;
      return;
    }
    if (autoMarkedIdRef.current === item.id) return;

    const timer = window.setTimeout(() => {
      autoMarkedIdRef.current = item.id;
      noteMutation.mutate({ isRead: true });
    }, 1200);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, autoMarkRead, item?.id, item?.note.isRead]);

  const reanalyzeMutation = useMutation({
    mutationFn: () => api.reanalyzeItem(item!.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['item', id] });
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
    return <div className="h-96 animate-pulse rounded-card border border-line bg-surface" />;
  }

  if (error || !item) {
    return (
      <div className="rounded-card border border-line bg-surface p-8">
        <p className="text-sm font-semibold text-ink">{t('detail.notFound')}</p>
        <Link
          to="/"
          className="fathom-link mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{t('detail.backToRadar')}</span>
        </Link>
      </div>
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

  return (
    <div className="space-y-5">
      {/* Reader Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3">
        <Link
          to="/"
          className="inline-flex min-h-[36px] items-center gap-1.5 text-sm font-medium text-muted transition-colors hover:text-ink md:min-h-0"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t('detail.backToRadar')}</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          {isAuthenticated && (
            <>
              <button
                type="button"
                onClick={() => setAutoMarkRead((v) => !v)}
                className={`inline-flex min-h-[36px] items-center rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors md:min-h-0 ${
                  autoMarkRead
                    ? 'border-line bg-elevated text-ink'
                    : 'border-line bg-surface text-muted hover:text-ink'
                }`}
                title={t('detail.autoReadTitle')}
              >
                {autoMarkRead ? t('detail.autoReadOn') : t('detail.autoReadOff')}
              </button>

              <button
                type="button"
                onClick={() =>
                  requireAuth(() => {
                    autoMarkedIdRef.current = item.id;
                    noteMutation.mutate({ isRead: !item.note.isRead });
                  })
                }
                disabled={noteMutation.isPending}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors md:min-h-0 ${
                  item.note.isRead
                    ? 'border-line bg-elevated text-ink'
                    : 'border-line bg-surface text-ink hover:bg-elevated'
                }`}
              >
                {item.note.isRead ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-sem-green" />
                ) : (
                  <Circle className="h-3.5 w-3.5 text-muted" />
                )}
                <span>{item.note.isRead ? t('detail.readMarkUnread') : t('detail.markRead')}</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  requireAuth(() =>
                    noteMutation.mutate({ isBookmarked: !item.note.isBookmarked })
                  )
                }
                disabled={noteMutation.isPending}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors md:min-h-0 ${
                  item.note.isBookmarked
                    ? 'border-selected bg-selected text-selected-ink'
                    : 'border-line bg-surface text-ink hover:bg-elevated'
                }`}
              >
                <Bookmark
                  className={`h-3.5 w-3.5 ${item.note.isBookmarked ? 'fill-current' : ''}`}
                />
                <span>{item.note.isBookmarked ? t('detail.bookmarked') : t('detail.bookmark')}</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => void handleCopy('link')}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors md:min-h-0 ${
              copiedKind === 'link'
                ? 'border-sem-green/30 bg-sem-green/[0.06] text-sem-green'
                : 'border-line bg-surface text-ink hover:bg-elevated'
            }`}
            title={t('detail.copyLinkTitle')}
          >
            {copiedKind === 'link' ? (
              <Check className="h-3.5 w-3.5" />
            ) : (
              <Link2 className="h-3.5 w-3.5 text-muted" />
            )}
            <span>{copiedKind === 'link' ? t('common.copied') : t('detail.copyLink')}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopy('md')}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors md:min-h-0 ${
              copiedKind === 'md'
                ? 'border-sem-green/30 bg-sem-green/[0.06] text-sem-green'
                : 'border-line bg-surface text-ink hover:bg-elevated'
            }`}
            title={t('detail.copyMarkdownTitle')}
          >
            {copiedKind === 'md' ? (
              <Check className="h-3.5 w-3.5" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-muted" />
            )}
            <span>{copiedKind === 'md' ? t('common.copied') : t('detail.copyMarkdown')}</span>
          </button>

          <a
            href={item.canonicalUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-elevated md:min-h-0"
          >
            <span>{t('detail.originalLink')}</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* Split Two-Column Reader & Intelligence Panel */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_390px]">
        {/* Left Column: Reader + GitHub Metrics + SKILL.md Inspector */}
        <section className="min-w-0 space-y-4">
          <div className="min-w-0 rounded-card border border-line bg-surface p-4 sm:p-7">
            <div className="flex flex-wrap items-center gap-2">
              <ContentTypeBadge type={item.contentType} />
              <ProvenanceBadge provenance={item.provenance} />
              <SecurityBadge
                riskLevel={security?.risk_level}
                hasSkillMd={security?.has_skill_md}
              />
            </div>

            <h1 className="mt-3.5 text-xl font-bold leading-snug tracking-tight text-ink sm:text-2xl">
              {item.title}
            </h1>

            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
              <span>{t('detail.author', { author: item.author || t('common.unknown') })}</span>
              <span>{t('detail.source', { source: item.sourceName })}</span>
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
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line bg-rail px-3.5 py-2.5 font-mono text-xs tabular-nums">
                {stars !== null && (
                  <span className="inline-flex items-center gap-1 text-ink">
                    <Star className="h-3.5 w-3.5 text-sem-amber" />
                    {t('detail.stars', { count: stars.toLocaleString() })}
                  </span>
                )}
                {forks !== null && (
                  <span className="inline-flex items-center gap-1 text-muted">
                    <GitFork className="h-3.5 w-3.5" />
                    {t('detail.forks', { count: forks.toLocaleString() })}
                  </span>
                )}
                {hfUpvotes !== null && hfUpvotes > 0 && (
                  <span className="inline-flex items-center gap-1 text-ink">
                    <ArrowUp className="h-3.5 w-3.5" />
                    {t('feed.hfUpvotes', { count: hfUpvotes })}
                  </span>
                )}
                {organization && <span className="text-muted">{organization}</span>}
                {arxivId && arxivUrl && (
                  <a
                    href={arxivUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="fathom-link text-ink"
                  >
                    arXiv:{arxivId}
                  </a>
                )}
                {language && (
                  <span className="inline-flex items-center gap-1 text-muted">
                    <Code2 className="h-3.5 w-3.5" />
                    {language}
                  </span>
                )}
                {license && (
                  <span className="inline-flex items-center gap-1 text-muted">
                    <Scale className="h-3.5 w-3.5" />
                    {license}
                  </span>
                )}
                {detectedFiles.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {detectedFiles.map((file) => (
                      <span
                        key={file}
                        className="rounded border border-line bg-surface px-1.5 py-0.5 text-[11px] text-ink"
                      >
                        {file}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Reader vs SKILL.md Inspector Tabs */}
            {skillMdContent && (
              <div className="mt-5 flex items-center gap-2 border-b border-line pb-3">
                <button
                  type="button"
                  onClick={() => setActiveTab('reader')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    activeTab === 'reader'
                      ? 'bg-selected text-selected-ink'
                      : 'text-muted hover:bg-elevated hover:text-ink'
                  }`}
                >
                  {t('detail.tabReader')}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('skill')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-mono text-xs font-medium transition-colors ${
                    activeTab === 'skill'
                      ? 'bg-selected text-selected-ink'
                      : 'border border-line text-muted hover:bg-elevated hover:text-ink'
                  }`}
                >
                  <FileCode2 className="h-3.5 w-3.5" />
                  <span>{skillMdPath}</span>
                </button>
              </div>
            )}

            <div className="mt-5 min-w-0 max-w-full">
              {activeTab === 'skill' && skillMdContent ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between rounded-lg border border-line bg-elevated px-3 py-2 font-mono text-xs tabular-nums text-muted">
                    <span>{t('detail.inspectedFile', { path: skillMdPath })}</span>
                    <span>{t('detail.charsCount', { count: skillMdContent.length.toLocaleString() })}</span>
                  </div>
                  <pre className="max-w-full overflow-x-auto rounded-lg border border-line bg-[#161616] p-4 font-mono text-xs leading-relaxed text-neutral-200">
                    {skillMdContent}
                  </pre>
                </div>
              ) : (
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
                    {item.rawContent || item.rawSummary || t('detail.noContentSnapshot')}
                  </ReactMarkdown>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Right Column: Verification Scorecard, Ask AI Q&A, Security Report, Personal Notes */}
        <aside className="space-y-4">
          {/* Verification Scorecard */}
          <div className="rounded-card border border-line bg-surface p-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <ScoreDial score={item.analysis?.score} />
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-bold tracking-tight text-ink">
                      {t('detail.scorecardTitle')}
                    </h2>
                    <VerdictBadge verdict={item.analysis?.verdict} />
                  </div>
                  <p className="mt-0.5 font-mono text-[11px] text-muted">
                    {t('detail.engine', {
                      model: item.analysis?.modelName || t('detail.enginePending'),
                    })}
                  </p>
                </div>
              </div>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => requireAdmin(() => reanalyzeMutation.mutate())}
                  disabled={reanalyzeMutation.isPending}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-line bg-canvas text-muted transition-colors hover:bg-elevated hover:text-ink disabled:opacity-50"
                  title={t('detail.reanalyzeTitle')}
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${reanalyzeMutation.isPending ? 'animate-spin' : ''}`}
                  />
                </button>
              )}
            </div>

            {item.analysis && (
              <div className="mt-4 space-y-4 text-sm">
                <p className="font-medium leading-relaxed text-ink">{item.analysis.oneLiner}</p>

                <div>
                  <h3 className="text-xs font-semibold text-muted">{t('detail.keyHighlights')}</h3>
                  <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-ink">
                    {item.analysis.highlights.map((h, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-ink" />
                        <span>{h}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {item.analysis.fitScenarios && (
                  <div className="rounded-lg border border-line bg-elevated p-3">
                    <h3 className="text-xs font-semibold text-muted">{t('detail.fitScenarios')}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-ink">
                      {item.analysis.fitScenarios}
                    </p>
                  </div>
                )}

                {item.analysis.tags?.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {item.analysis.tags.map((tag) => (
                      <Link
                        key={tag}
                        to={`/?tag=${encodeURIComponent(tag)}`}
                        title={t('feed.filterByTagTitle', { tag })}
                        className="rounded border border-line bg-elevated px-2 py-0.5 font-mono text-[11px] text-muted transition-colors hover:border-ink/30 hover:bg-surface hover:text-ink"
                      >
                        #{tag}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Ask AI about this article/repo */}
          <div className="rounded-card border border-line bg-surface p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-ink" />
                <h2 className="text-sm font-bold tracking-tight text-ink">
                  {t('detail.askAiTitle')}
                </h2>
              </div>
              {qaHistory.length > 0 && (
                <button
                  type="button"
                  onClick={() => setQaHistory([])}
                  className="text-xs text-muted hover:text-ink"
                >
                  {t('detail.clearChat')}
                </button>
              )}
            </div>

            {!isAdmin ? (
              <div className="mt-3 rounded-lg border border-line bg-elevated p-3.5 text-xs">
                <div className="flex items-start gap-2.5">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
                  <div className="space-y-2.5">
                    <p className="leading-relaxed text-muted">
                      {isAuthenticated ? t('detail.askAdminOnlyHint') : t('detail.askLoginHint')}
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
              <div className="mt-3 space-y-3">
                {qaHistory.length > 0 ? (
                  <div className="max-h-80 space-y-3 overflow-y-auto pr-1">
                    {qaHistory.map((entry) => (
                      <div key={entry.id} className="space-y-2">
                        <div className="rounded-lg bg-elevated px-3 py-2 text-xs font-medium text-ink">
                          <span className="mr-2 font-mono text-[11px] text-muted">
                            {t('detail.qaYou')}
                          </span>
                          {entry.question}
                        </div>
                        <div className="rounded-lg border border-line bg-canvas p-3">
                          <div className="fathom-prose-compact max-w-full overflow-x-auto text-ink">
                            <ReactMarkdown remarkPlugins={[remarkGfm]}>
                              {entry.answer}
                            </ReactMarkdown>
                          </div>
                          <div className="mt-2 flex items-center justify-between border-t border-line pt-1.5 font-mono text-[10px] tabular-nums text-muted">
                            <span>{entry.modelName}</span>
                            <span>{entry.askedAt}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                    <div ref={qaEndRef} />
                  </div>
                ) : (
                  <p className="text-xs leading-relaxed text-muted">{t('detail.askEmptyHint')}</p>
                )}

                {qaError && (
                  <p className="rounded-lg border border-sem-red/30 bg-sem-red/[0.06] px-2.5 py-1.5 text-xs text-sem-red">
                    {qaError}
                  </p>
                )}

                {/* One-Click Quick AI Deep-Reading Presets */}
                <div className="flex flex-wrap gap-1.5">
                  {askPresets.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => submitQuestion(preset.prompt)}
                      disabled={askMutation.isPending}
                      title={preset.prompt}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-line bg-canvas px-2.5 py-1 text-left text-xs font-medium text-ink transition-colors hover:border-ink/30 hover:bg-elevated disabled:opacity-50 md:min-h-0"
                    >
                      <MessageSquareText className="h-3 w-3 shrink-0 text-muted" />
                      <span>{preset.label}</span>
                    </button>
                  ))}
                </div>

                <form onSubmit={handleAskSubmit} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    disabled={askMutation.isPending}
                    placeholder={t('detail.askPlaceholder')}
                    className="min-h-[36px] min-w-0 flex-1 rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none focus:border-ink disabled:opacity-60 md:min-h-0"
                  />
                  <button
                    type="submit"
                    disabled={askMutation.isPending || !question.trim()}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-selected text-selected-ink transition-opacity hover:opacity-90 disabled:opacity-45 md:h-8 md:w-8"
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

          {/* Skill & Security Report */}
          <div className="rounded-card border border-line bg-surface p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold tracking-tight text-ink">
                {t('detail.securityAuditTitle')}
              </h2>
              <SecurityBadge
                riskLevel={security?.risk_level}
                hasSkillMd={security?.has_skill_md}
              />
            </div>

            {security && security.findings.length > 0 ? (
              <div className="mt-3 space-y-2.5">
                {security.findings.map((finding, idx) => (
                  <div
                    key={`${finding.rule_id}-${idx}`}
                    className={`rounded-lg border p-3 text-xs ${
                      finding.severity === 'high'
                        ? 'border-sem-red/30 bg-sem-red/[0.06]'
                        : 'border-sem-amber/30 bg-sem-amber/[0.06]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-semibold text-ink">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                      <span>{finding.title}</span>
                    </div>
                    <p className="mt-1.5 break-all rounded bg-canvas/80 px-2 py-1 font-mono text-[11px] text-ink">
                      {finding.evidence}
                    </p>
                    <p className="mt-1.5 leading-relaxed text-muted">{finding.recommendation}</p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-sem-green/20 bg-sem-green/[0.05] p-3 text-xs leading-relaxed text-muted">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-sem-green" />
                <span>
                  {t('detail.securityCleanBefore')}
                  <code className="rounded bg-elevated px-1 py-0.5 font-mono text-ink">rm -rf</code>
                  {t('detail.securityCleanAfter')}
                </span>
              </div>
            )}
          </div>

          {/* Personal Markdown Notes */}
          <div className="rounded-card border border-line bg-surface p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold tracking-tight text-ink">{t('detail.notesTitle')}</h2>
              {isAuthenticated && savedNotice && (
                <span className="text-xs font-medium text-sem-green">{t('common.saved')}</span>
              )}
            </div>
            {!isAuthenticated ? (
              <div className="mt-3 rounded-lg border border-line bg-elevated p-3.5 text-xs">
                <p className="leading-relaxed text-muted">{t('detail.notesGuestPrompt')}</p>
                <button
                  type="button"
                  onClick={openLoginModal}
                  className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-selected px-3 py-1.5 text-xs font-medium text-selected-ink transition-opacity hover:opacity-90"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  <span>{t('nav.signIn')}</span>
                </button>
              </div>
            ) : (
              <>
                <textarea
                  rows={5}
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  placeholder={t('detail.notesPlaceholderAdmin')}
                  className="mt-2.5 w-full rounded-lg border border-line bg-canvas p-3 font-mono text-xs leading-relaxed text-ink outline-none focus:border-ink"
                />
                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <span className="text-xs text-muted">{t('detail.notesExportHint')}</span>
                  <button
                    type="button"
                    onClick={() =>
                      requireAuth(() =>
                        noteMutation.mutate({
                          noteMarkdown: noteDraft,
                          isBookmarked: item.note.isBookmarked || noteDraft.trim().length > 0,
                        })
                      )
                    }
                    disabled={noteMutation.isPending}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-selected px-3.5 py-1.5 text-xs font-medium text-selected-ink transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>{noteMutation.isPending ? t('common.saving') : t('detail.saveNote')}</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
