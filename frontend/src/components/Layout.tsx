import React, { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Bookmark,
  Compass,
  Lock,
  LogOut,
  Moon,
  Plus,
  Radio,
  Sun,
  Unlock,
  X,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { useTheme } from '../lib/theme';
import { api, ApiError } from '../lib/api';

export function Layout({ children }: { children: React.ReactNode }) {
  const { isAdmin, openLoginModal, logout, loginModalOpen, closeLoginModal, login, requireAdmin } =
    useAuth();
  const { theme, toggleTheme } = useTheme();
  const [ingestOpen, setIngestOpen] = useState(false);

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <Link to="/" className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-md bg-teal-700 text-white dark:bg-teal-500 dark:text-slate-950">
                <Compass className="h-4 w-4" />
              </span>
              <span className="text-base font-bold tracking-tight">Fathom</span>
            </Link>

            <nav className="flex items-center gap-1">
              <NavItem to="/" icon={<Radio className="h-3.5 w-3.5" />} label="Radar" end />
              <NavItem to="/sources" icon={<Compass className="h-3.5 w-3.5" />} label="Sources" />
              <NavItem to="/library" icon={<Bookmark className="h-3.5 w-3.5" />} label="Library" />
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => requireAdmin(() => setIngestOpen(true))}
              className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 dark:bg-teal-500 dark:text-slate-950 dark:hover:bg-teal-400"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Ingest URL</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-surface text-muted hover:text-ink"
              title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              aria-label="Toggle color theme"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {isAdmin ? (
              <button
                type="button"
                onClick={logout}
                className="inline-flex items-center gap-1.5 rounded-md border border-teal-600/35 bg-teal-500/10 px-2.5 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-500/20 dark:text-teal-300"
                title="Admin session active — click to lock"
              >
                <Unlock className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Admin</span>
                <LogOut className="h-3 w-3 opacity-70" />
              </button>
            ) : (
              <button
                type="button"
                onClick={openLoginModal}
                className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-muted hover:text-ink"
                title="Sign in to unlock write actions"
              >
                <Lock className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Admin login</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">{children}</main>

      {loginModalOpen && <AdminLoginModal onClose={closeLoginModal} onLogin={login} />}
      {ingestOpen && <QuickIngestModal onClose={() => setIngestOpen(false)} />}
    </div>
  );
}

function NavItem({
  to,
  icon,
  label,
  end,
}: {
  to: string;
  icon: React.ReactNode;
  label: string;
  end?: boolean;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors ${
          isActive
            ? 'bg-elevated text-ink'
            : 'text-muted hover:bg-elevated/60 hover:text-ink'
        }`
      }
    >
      {icon}
      <span>{label}</span>
    </NavLink>
  );
}

function AdminLoginModal({
  onClose,
  onLogin,
}: {
  onClose: () => void;
  onLogin: (password: string) => Promise<void>;
}) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await onLogin(password);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to authenticate.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-xl border border-line bg-surface p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Unlock admin workbench</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-muted hover:bg-elevated hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-muted">
          Browsing is open to everyone. Sign in with your <code className="font-mono">FATHOM_ADMIN_PASSWORD</code> to
          ingest URLs, trigger fetches, manage sources, and save personal notes.
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-muted" htmlFor="admin-password">
              Admin password
            </label>
            <input
              id="admin-password"
              type="password"
              autoFocus
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="fathom-admin (default in dev)"
              className="mt-1 w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none focus:border-teal-600"
            />
          </div>
          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-line px-3 py-1.5 text-xs font-medium text-muted hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-500 dark:text-slate-950"
            >
              {submitting ? 'Verifying…' : 'Sign in'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function QuickIngestModal({ onClose }: { onClose: () => void }) {
  const [url, setUrl] = useState('');
  const [packCode, setPackCode] = useState('ai_agent');
  const [contentType, setContentType] = useState('');
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const mutation = useMutation({
    mutationFn: () =>
      api.ingestUrl({
        url: url.trim(),
        packCode,
        contentType: contentType || undefined,
      }),
    onSuccess: (detail) => {
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['packs'] });
      onClose();
      navigate(`/items/${detail.id}`);
    },
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-xl border border-line bg-surface p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Ingest & verify URL</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-muted hover:bg-elevated hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1.5 text-xs text-muted">
          Paste a GitHub repository, release, or technical article URL. Fathom inspects README,{' '}
          <code className="font-mono">SKILL.md</code>, security patterns, and runs verification.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            mutation.mutate();
          }}
          className="mt-4 space-y-3"
        >
          <div>
            <label className="block text-xs font-medium text-muted" htmlFor="ingest-url">
              URL
            </label>
            <input
              id="ingest-url"
              type="url"
              required
              autoFocus
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://github.com/owner/repo or https://blog.example/post"
              className="mt-1 w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none focus:border-teal-600"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-muted" htmlFor="ingest-pack">
                Starter Pack
              </label>
              <select
                id="ingest-pack"
                value={packCode}
                onChange={(e) => setPackCode(e.target.value)}
                className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-2 text-sm text-ink outline-none focus:border-teal-600"
              >
                <option value="ai_agent">AI Agent / Skill / Harness</option>
                <option value="ai_engineering">AI Engineering</option>
                <option value="oss_design">Show HN & OSS Design</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-muted" htmlFor="ingest-type">
                Content type
              </label>
              <select
                id="ingest-type"
                value={contentType}
                onChange={(e) => setContentType(e.target.value)}
                className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-2 text-sm text-ink outline-none focus:border-teal-600"
              >
                <option value="">Auto-detect</option>
                <option value="skill">Skill</option>
                <option value="harness">Harness</option>
                <option value="agent">Agent</option>
                <option value="repo">OSS Repo</option>
                <option value="article">Article</option>
              </select>
            </div>
          </div>

          {mutation.error && (
            <p className="text-xs text-red-600 dark:text-red-400">
              {mutation.error instanceof Error ? mutation.error.message : 'Ingest failed.'}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-line px-3 py-1.5 text-xs font-medium text-muted hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={mutation.isPending}
              className="rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-500 dark:text-slate-950"
            >
              {mutation.isPending ? 'Inspecting…' : 'Ingest & verify'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
