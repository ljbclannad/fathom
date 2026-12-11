import React, { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowLeft,
  Bookmark,
  CheckCircle2,
  Circle,
  Code2,
  ExternalLink,
  FileCode2,
  GitFork,
  Loader2,
  Lock,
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
import {
  ContentTypeBadge,
  ProvenanceBadge,
  ScoreDial,
  SecurityBadge,
  VerdictBadge,
} from '../components/Badges';

const AUTO_READ_STORAGE_KEY = 'fathom_auto_mark_read';

const STARTER_QUESTIONS = [
  'Summarize the core technical takeaways in 3 bullets.',
  'What are the main tradeoffs or limitations?',
  'How does this fit into an engineering workflow?',
];

interface QaEntry {
  id: string;
  question: string;
  answer: string;
  modelName: string;
  askedAt: string;
}

export function ItemDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { requireAdmin, isAdmin, openLoginModal } = useAuth();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<'reader' | 'skill'>('reader');
  const [noteDraft, setNoteDraft] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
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
    autoMarkedIdRef.current = null;
  }, [id]);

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

  // Gentle auto-mark-as-read for authenticated admin readers
  useEffect(() => {
    if (!isAdmin || !autoMarkRead || !item) return;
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
  }, [isAdmin, autoMarkRead, item?.id, item?.note.isRead]);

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
          askedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
      setQuestion('');
      window.setTimeout(() => {
        qaEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 50);
    },
    onError: (err) => {
      setQaError(
        err instanceof ApiError
          ? err.message
          : 'Failed to reach AI Q&A endpoint. Check your session or LLM configuration.'
      );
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

  const handleAskSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitQuestion(question);
  };

  if (isLoading) {
    return <div className="h-96 animate-pulse rounded-xl border border-line bg-surface" />;
  }

  if (error || !item) {
    return (
      <div className="rounded-xl border border-line bg-surface p-8">
        <p className="text-sm font-medium">Signal not found.</p>
        <Link
          to="/"
          className="mt-3 inline-flex items-center gap-1 text-xs text-teal-700 dark:text-teal-300"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Radar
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
  const security = item.analysis?.securityReport;

  return (
    <div className="space-y-5">
      {/* Reader Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Radar
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setAutoMarkRead((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                autoMarkRead
                  ? 'border-teal-600/30 bg-teal-500/10 text-teal-800 dark:text-teal-300'
                  : 'border-line bg-canvas text-muted hover:text-ink'
              }`}
              title="Automatically mark articles as read shortly after opening"
            >
              <span>Auto-read: {autoMarkRead ? 'On' : 'Off'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              requireAdmin(() => {
                autoMarkedIdRef.current = item.id;
                noteMutation.mutate({ isRead: !item.note.isRead });
              })
            }
            disabled={noteMutation.isPending}
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
              item.note.isRead
                ? 'border-teal-600/35 bg-teal-500/10 text-teal-800 dark:text-teal-300'
                : 'border-line bg-surface text-ink hover:bg-elevated'
            }`}
          >
            {item.note.isRead ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
            ) : (
              <Circle className="h-3.5 w-3.5 text-muted" />
            )}
            {item.note.isRead ? 'Read · Mark unread' : 'Mark read'}
          </button>

          <button
            type="button"
            onClick={() =>
              requireAdmin(() =>
                noteMutation.mutate({ isBookmarked: !item.note.isBookmarked })
              )
            }
            disabled={noteMutation.isPending}
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
              item.note.isBookmarked
                ? 'border-teal-600/40 bg-teal-500/10 text-teal-800 dark:text-teal-300'
                : 'border-line bg-surface text-muted hover:text-ink'
            }`}
          >
            <Bookmark className={`h-3.5 w-3.5 ${item.note.isBookmarked ? 'fill-current' : ''}`} />
            {item.note.isBookmarked ? 'Bookmarked' : 'Bookmark'}
          </button>

          <a
            href={item.canonicalUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-elevated"
          >
            <span>Canonical source</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* Split Two-Column Reader & Intelligence Panel */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_390px]">
        {/* Left Column: Reader + GitHub Metrics + SKILL.md Inspector */}
        <section className="space-y-4">
          <div className="rounded-xl border border-line bg-surface p-5 sm:p-6">
            <div className="flex flex-wrap items-center gap-2">
              <ContentTypeBadge type={item.contentType} />
              <ProvenanceBadge provenance={item.provenance} />
              <SecurityBadge
                riskLevel={security?.risk_level}
                hasSkillMd={security?.has_skill_md}
              />
            </div>

            <h1 className="mt-3 text-xl font-bold leading-snug tracking-tight sm:text-2xl">
              {item.title}
            </h1>

            <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted">
              <span>Author: {item.author || 'Unknown'}</span>
              <span>Source: {item.sourceName}</span>
              <time dateTime={item.publishedAt}>
                {new Date(item.publishedAt).toLocaleString()}
              </time>
            </div>

            {/* GitHub Hard Metrics Strip */}
            {(stars !== null || forks !== null || language || license || detectedFiles.length > 0) && (
              <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-elevated/70 px-3.5 py-2.5 font-mono text-xs">
                {stars !== null && (
                  <span className="inline-flex items-center gap-1 text-ink">
                    <Star className="h-3.5 w-3.5 text-amber-500" />
                    {stars.toLocaleString()} stars
                  </span>
                )}
                {forks !== null && (
                  <span className="inline-flex items-center gap-1 text-muted">
                    <GitFork className="h-3.5 w-3.5" />
                    {forks.toLocaleString()} forks
                  </span>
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
              <div className="mt-5 flex items-center gap-2 border-b border-line pb-2.5">
                <button
                  type="button"
                  onClick={() => setActiveTab('reader')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                    activeTab === 'reader'
                      ? 'bg-elevated text-ink'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  README / Article
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('skill')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-mono text-xs font-medium ${
                    activeTab === 'skill'
                      ? 'bg-teal-700 text-white dark:bg-teal-500 dark:text-slate-950'
                      : 'border border-line text-muted hover:text-ink'
                  }`}
                >
                  <FileCode2 className="h-3.5 w-3.5" />
                  {skillMdPath}
                </button>
              </div>
            )}

            <div className="mt-5">
              {activeTab === 'skill' && skillMdContent ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between rounded-lg border border-line bg-elevated/60 px-3 py-2 font-mono text-xs text-muted">
                    <span>Inspected file: {skillMdPath}</span>
                    <span>{skillMdContent.length.toLocaleString()} chars</span>
                  </div>
                  <pre className="overflow-x-auto rounded-lg border border-line bg-[#0d1520] p-4 font-mono text-xs leading-relaxed text-slate-200">
                    {skillMdContent}
                  </pre>
                </div>
              ) : (
                <div className="fathom-prose text-ink">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {item.rawContent || item.rawSummary || '_No content snapshot captured._'}
                  </ReactMarkdown>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Right Column: Verification Scorecard, Ask AI Q&A, Security Report, Personal Notes */}
        <aside className="space-y-4">
          {/* Verification Scorecard */}
          <div className="rounded-xl border border-line bg-surface p-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <ScoreDial score={item.analysis?.score} />
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold">Verification scorecard</h2>
                    <VerdictBadge verdict={item.analysis?.verdict} />
                  </div>
                  <p className="mt-0.5 font-mono text-[11px] text-muted">
                    Engine: {item.analysis?.modelName || 'pending'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => requireAdmin(() => reanalyzeMutation.mutate())}
                disabled={reanalyzeMutation.isPending}
                className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-xs text-muted hover:text-ink disabled:opacity-50"
                title="Re-run verification analysis"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${reanalyzeMutation.isPending ? 'animate-spin' : ''}`}
                />
              </button>
            </div>

            {item.analysis && (
              <div className="mt-4 space-y-3.5 text-sm">
                <p className="font-medium leading-relaxed text-ink">{item.analysis.oneLiner}</p>

                <div>
                  <h3 className="text-xs font-semibold text-muted">Key highlights</h3>
                  <ul className="mt-1.5 space-y-1.5 text-xs leading-relaxed text-ink">
                    {item.analysis.highlights.map((h, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-teal-600 dark:bg-teal-400" />
                        <span>{h}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {item.analysis.fitScenarios && (
                  <div className="rounded-lg border border-line bg-elevated/60 p-3">
                    <h3 className="text-xs font-semibold text-muted">When this fits</h3>
                    <p className="mt-1 text-xs leading-relaxed text-ink">
                      {item.analysis.fitScenarios}
                    </p>
                  </div>
                )}

                {item.analysis.tags?.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {item.analysis.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded bg-elevated px-2 py-0.5 font-mono text-[11px] text-muted"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Ask AI about this article/repo */}
          <div className="rounded-xl border border-line bg-surface p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <h2 className="text-sm font-semibold">Ask AI about this signal</h2>
              </div>
              {qaHistory.length > 0 && (
                <button
                  type="button"
                  onClick={() => setQaHistory([])}
                  className="text-[11px] text-muted hover:text-ink"
                >
                  Clear
                </button>
              )}
            </div>

            {!isAdmin ? (
              <div className="mt-3 rounded-lg border border-line bg-elevated/50 p-3.5 text-xs">
                <div className="flex items-start gap-2.5">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
                  <div className="space-y-2">
                    <p className="leading-relaxed text-muted">
                      Sign in as Admin to ask grounded AI questions about this article or
                      repository.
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
              <div className="mt-3 space-y-3">
                {/* Session Q&A History */}
                {qaHistory.length > 0 ? (
                  <div className="max-h-80 space-y-3 overflow-y-auto pr-1">
                    {qaHistory.map((entry) => (
                      <div key={entry.id} className="space-y-2">
                        <div className="rounded-lg bg-teal-500/10 px-3 py-2 text-xs font-medium text-ink">
                          <span className="mr-1.5 font-mono text-[10px] uppercase text-teal-800 dark:text-teal-300">
                            You
                          </span>
                          {entry.question}
                        </div>
                        <div className="rounded-lg border border-line bg-canvas p-3">
                          <div className="fathom-prose-compact text-ink">
                            <ReactMarkdown remarkPlugins={[remarkGfm]}>
                              {entry.answer}
                            </ReactMarkdown>
                          </div>
                          <div className="mt-2 flex items-center justify-between border-t border-line pt-1.5 font-mono text-[10px] text-muted">
                            <span>{entry.modelName}</span>
                            <span>{entry.askedAt}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                    <div ref={qaEndRef} />
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p className="text-xs leading-relaxed text-muted">
                      Ask follow-up questions grounded in this item&apos;s captured content and
                      metadata.
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {STARTER_QUESTIONS.map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          onClick={() => submitQuestion(prompt)}
                          disabled={askMutation.isPending}
                          className="inline-flex items-center gap-1 rounded-md border border-line bg-elevated/60 px-2.5 py-1 text-left text-[11px] text-ink hover:border-teal-600/40 hover:bg-elevated disabled:opacity-50"
                        >
                          <MessageSquareText className="h-3 w-3 shrink-0 text-teal-700 dark:text-teal-400" />
                          <span>{prompt}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {qaError && (
                  <p className="rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-xs text-red-700 dark:text-red-300">
                    {qaError}
                  </p>
                )}

                <form onSubmit={handleAskSubmit} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    disabled={askMutation.isPending}
                    placeholder="Ask anything about this signal…"
                    className="min-w-0 flex-1 rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none focus:border-teal-600 disabled:opacity-60"
                  />
                  <button
                    type="submit"
                    disabled={askMutation.isPending || !question.trim()}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50 dark:bg-teal-500 dark:text-slate-950"
                    title="Send question"
                    aria-label="Send question"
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
          <div className="rounded-xl border border-line bg-surface p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Security &amp; Skill audit</h2>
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
                        ? 'border-red-500/35 bg-red-500/10'
                        : 'border-amber-500/35 bg-amber-500/10'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                      <span>{finding.title}</span>
                    </div>
                    <p className="mt-1.5 break-all rounded bg-black/10 px-2 py-1 font-mono text-[11px] dark:bg-black/30">
                      {finding.evidence}
                    </p>
                    <p className="mt-1.5 leading-relaxed opacity-90">{finding.recommendation}</p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-emerald-600/20 bg-emerald-500/5 p-3 text-xs text-muted">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>
                  Deterministic scanner checked remote shell pipelines, credential exfiltration,
                  destructive <code className="font-mono">rm -rf</code>, and prompt-injection
                  patterns with zero matches.
                </span>
              </div>
            )}
          </div>

          {/* Personal Markdown Notes */}
          <div className="rounded-xl border border-line bg-surface p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Personal notes</h2>
              {savedNotice && (
                <span className="text-xs font-medium text-teal-700 dark:text-teal-300">Saved</span>
              )}
            </div>
            <textarea
              rows={5}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder={
                isAdmin
                  ? 'Capture takeaways, architectural tradeoffs, or follow-up experiments in Markdown…'
                  : 'Sign in as Admin to save personal Markdown notes.'
              }
              className="mt-2.5 w-full rounded-lg border border-line bg-canvas p-2.5 font-mono text-xs leading-relaxed text-ink outline-none focus:border-teal-600"
            />
            <div className="mt-2.5 flex items-center justify-between">
              <span className="text-[11px] text-muted">Supports Markdown export in Library</span>
              <button
                type="button"
                onClick={() =>
                  requireAdmin(() =>
                    noteMutation.mutate({
                      noteMarkdown: noteDraft,
                      isBookmarked: item.note.isBookmarked || noteDraft.trim().length > 0,
                    })
                  )
                }
                disabled={noteMutation.isPending}
                className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50 dark:bg-teal-500 dark:text-slate-950"
              >
                <Save className="h-3.5 w-3.5" />
                {noteMutation.isPending ? 'Saving…' : 'Save note'}
              </button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
