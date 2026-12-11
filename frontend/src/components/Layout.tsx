import React, { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Compass, Lock, LogOut, Moon, Sun, Unlock, X } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { useTheme } from '../lib/theme';
import { api, ApiError } from '../lib/api';
import { ShortcutsModal } from './ShortcutsModal';

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

export function Layout({ children }: { children: React.ReactNode }) {
  const { isAdmin, openLoginModal, logout, loginModalOpen, closeLoginModal, login } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { locale, setLocale, t } = useI18n();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const location = useLocation();
  const isDetailRoute = location.pathname.startsWith('/items/');

  const { data: stats } = useQuery({
    queryKey: ['stats'],
    queryFn: api.getStatsSummary,
    staleTime: 15_000,
    retry: 1,
  });

  // Global '?' shortcut to open/close shortcuts modal from any route
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (loginModalOpen) return;
      if (isTypingTarget(e.target)) return;
      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [loginModalOpen]);

  const toggleLocale = () => {
    setLocale(locale === 'zh-CN' ? 'en' : 'zh-CN');
  };

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      {/* Sticky Frosted Centered Header */}
      <header className="sticky top-0 z-30 border-b border-line bg-canvas/[0.88] backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          {/* Left: Brand Wordmark + Primary Nav */}
          <div className="flex min-w-0 items-center gap-5 sm:gap-7">
            <Link to="/" className="flex shrink-0 items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-selected text-selected-ink">
                <Compass className="h-4 w-4" />
              </span>
              <span className="text-[15px] font-bold tracking-tight text-ink">Fathom</span>
            </Link>

            <nav className="hidden items-center gap-1 md:flex" aria-label={t('nav.primaryNavAria')}>
              <HeaderNavLink
                to="/"
                end
                label={t('nav.radar')}
                badge={typeof stats?.unreadItems === 'number' && stats.unreadItems > 0 ? stats.unreadItems : undefined}
              />
              <HeaderNavLink to="/digest" label={t('nav.digest')} />
              <HeaderNavLink
                to="/library"
                label={t('nav.library')}
                badge={
                  typeof stats?.bookmarkedItems === 'number' && stats.bookmarkedItems > 0
                    ? stats.bookmarkedItems
                    : undefined
                }
              />
              <HeaderNavLink to="/sources" label={t('nav.sources')} />
            </nav>
          </div>

          {/* Right: Circular 36px Bordered Utility Controls */}
          <div className="flex shrink-0 items-center gap-2">
            {/* Language Switcher (中 / EN) */}
            <button
              type="button"
              onClick={toggleLocale}
              className="inline-flex h-9 items-center gap-1 rounded-full border border-line bg-surface px-3 text-xs font-medium text-muted transition-colors hover:bg-elevated hover:text-ink"
              title={t('lang.switchTitle')}
              aria-label={t('lang.switchAria')}
            >
              <span className={locale === 'zh-CN' ? 'font-semibold text-ink' : 'text-muted'}>
                中
              </span>
              <span className="text-line">/</span>
              <span className={`font-mono ${locale === 'en' ? 'font-semibold text-ink' : 'text-muted'}`}>
                EN
              </span>
            </button>

            {/* Theme Toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-muted transition-colors hover:bg-elevated hover:text-ink"
              title={theme === 'dark' ? t('theme.switchToLight') : t('theme.switchToDark')}
              aria-label={t('theme.toggleAria')}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {/* Keyboard Shortcuts (?) */}
            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface font-mono text-xs font-medium text-muted transition-colors hover:bg-elevated hover:text-ink"
              title={t('nav.shortcutsTitle')}
              aria-label={t('nav.shortcutsAria')}
            >
              ?
            </button>

            {/* Admin Auth Button */}
            {isAdmin ? (
              <button
                type="button"
                onClick={logout}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-selected px-3 text-xs font-medium text-selected-ink transition-opacity hover:opacity-90"
                title={t('nav.adminActiveTitle')}
              >
                <Unlock className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t('nav.admin')}</span>
                <LogOut className="h-3 w-3 opacity-75" />
              </button>
            ) : (
              <button
                type="button"
                onClick={openLoginModal}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-elevated"
                title={t('nav.adminLoginTitle')}
              >
                <Lock className="h-3.5 w-3.5 text-muted" />
                <span className="hidden sm:inline">{t('nav.adminLogin')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Mobile Compact Nav Row */}
        <nav
          className="flex items-center gap-1 overflow-x-auto border-t border-line px-4 py-1.5 md:hidden"
          aria-label={t('nav.mobileNavAria')}
        >
          <HeaderNavLink
            to="/"
            end
            label={t('nav.radar')}
            badge={typeof stats?.unreadItems === 'number' && stats.unreadItems > 0 ? stats.unreadItems : undefined}
          />
          <HeaderNavLink to="/digest" label={t('nav.digest')} />
          <HeaderNavLink
            to="/library"
            label={t('nav.library')}
            badge={
              typeof stats?.bookmarkedItems === 'number' && stats.bookmarkedItems > 0
                ? stats.bookmarkedItems
                : undefined
            }
          />
          <HeaderNavLink to="/sources" label={t('nav.sources')} />
        </nav>
      </header>

      {/* Centered Editorial Container */}
      <main
        className={`mx-auto w-full flex-1 px-4 py-7 sm:px-6 sm:py-9 ${
          isDetailRoute ? 'max-w-6xl' : 'max-w-4xl'
        }`}
      >
        {children}
      </main>

      {loginModalOpen && <AdminLoginModal onClose={closeLoginModal} onLogin={login} />}
      {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}
    </div>
  );
}

function HeaderNavLink({
  to,
  label,
  badge,
  end,
}: {
  to: string;
  label: string;
  badge?: number;
  end?: boolean;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm transition-colors ${
          isActive
            ? 'bg-elevated font-semibold text-ink'
            : 'font-medium text-muted hover:bg-elevated/60 hover:text-ink'
        }`
      }
    >
      <span>{label}</span>
      {typeof badge === 'number' && (
        <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-muted">
          {badge}
        </span>
      )}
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
  const { t } = useI18n();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await onLogin(password);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('auth.authFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-card border border-line bg-surface p-5"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t('auth.modalTitle')}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold tracking-tight text-ink">{t('auth.modalTitle')}</h2>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-line text-muted hover:bg-elevated hover:text-ink"
            aria-label={t('common.close')}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-muted">
          {t('auth.modalDescBefore')}
          <code className="rounded bg-elevated px-1 py-0.5 font-mono text-ink">
            FATHOM_ADMIN_PASSWORD
          </code>
          {t('auth.modalDescAfter')}
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-muted" htmlFor="admin-password">
              {t('auth.passwordLabel')}
            </label>
            <input
              id="admin-password"
              type="password"
              autoFocus
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t('auth.passwordPlaceholder')}
              className="mt-1.5 w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none focus:border-ink"
            />
          </div>
          {error && <p className="text-xs text-sem-red">{error}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-line bg-surface px-3.5 py-1.5 text-xs font-medium text-muted hover:bg-elevated hover:text-ink"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-selected px-4 py-1.5 text-xs font-medium text-selected-ink hover:opacity-90 disabled:opacity-50"
            >
              {submitting ? t('auth.verifying') : t('auth.signIn')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
