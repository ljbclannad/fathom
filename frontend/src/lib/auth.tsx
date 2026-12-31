import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, getStoredToken, sessionSignal, setStoredToken, syncSession } from './api';
import { useI18n } from './i18n';
import type { UserProfile } from '../types';

interface AuthContextValue {
  user: UserProfile | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  githubOAuthEnabled: boolean;
  checking: boolean;
  authError: string | null;
  clearAuthError: () => void;
  loginModalOpen: boolean;
  openLoginModal: () => void;
  closeLoginModal: () => void;
  login: (password: string) => Promise<void>;
  logout: () => void;
  requireAuth: (action: () => void) => void;
  requireAdmin: (action: () => void) => void;
}

const MAX_TIMER_DELAY = 2_147_483_647;
const AuthContext = createContext<AuthContextValue | null>(null);

function consumeAuthHash(): { token: string | null; error: string | null } {
  if (typeof window === 'undefined') {
    return { token: null, error: null };
  }
  const rawHash = window.location.hash;
  if (!rawHash || rawHash.length <= 1) {
    return { token: null, error: null };
  }

  const hashBody = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
  if (!hashBody.includes('auth_token=') && !hashBody.includes('auth_error=')) {
    return { token: null, error: null };
  }

  const params = new URLSearchParams(hashBody);
  const token = params.get('auth_token');
  const error = params.get('auth_error');

  // 换号会重新加载页面，先从地址栏移除回调参数。
  const cleanUrl = `${window.location.pathname}${window.location.search}`;
  window.history.replaceState(null, '', cleanUrl);

  return { token, error };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const { t } = useI18n();
  const [unavailable, setUnavailable] = useState(false);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [githubOAuthEnabled, setGithubOAuthEnabled] = useState(false);
  const [checking, setChecking] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [loginModalOpen, setLoginModalOpen] = useState(false);

  const isAdmin = isAuthenticated && user?.role === 'ADMIN';

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    const reset = () => {
      // 先隐藏旧表单并销毁缓存，再让当前地址以新身份重新初始化。
      document.documentElement.hidden = true;
      queryClient.clear();
      window.location.reload();
    };
    const readHash = () => {
      const { token, error } = consumeAuthHash();
      if (token) setStoredToken(token);
      if (error) setAuthError(error);
    };
    sessionSignal.addEventListener('abort', reset);
    window.addEventListener('storage', syncSession);
    window.addEventListener('pageshow', syncSession);
    window.addEventListener('hashchange', readHash);
    readHash();
    syncSession();

    const refresh = async () => {
      try {
        const me = await api.getAuthMe();
        if (!active || sessionSignal.aborted) return;
        setGithubOAuthEnabled(Boolean(me.githubOAuthEnabled));
        if (me.authenticated && me.user) {
          setUser(me.user);
          setIsAuthenticated(true);
          if (me.expiresAt) {
            const remaining = Date.parse(me.expiresAt) - Date.now();
            timer = window.setTimeout(
              remaining > MAX_TIMER_DELAY ? refresh : api.logout,
              Math.min(remaining, MAX_TIMER_DELAY),
            );
          }
        } else if (getStoredToken()) {
          api.logout();
        }
      } catch {
        if (!active || sessionSignal.aborted) return;
        if (getStoredToken()) setUnavailable(true);
      } finally {
        if (active && !sessionSignal.aborted) setChecking(false);
      }
    };
    if (!sessionSignal.aborted) void refresh();
    return () => {
      active = false;
      window.clearTimeout(timer);
      sessionSignal.removeEventListener('abort', reset);
      window.removeEventListener('storage', syncSession);
      window.removeEventListener('pageshow', syncSession);
      window.removeEventListener('hashchange', readHash);
    };
  }, [queryClient]);

  const login = useCallback(async (password: string) => {
    await api.login(password);
    setAuthError(null);
    setLoginModalOpen(false);
  }, []);

  const requireAuth = useCallback(
    (action: () => void) => {
      if (isAuthenticated) {
        action();
      } else {
        setLoginModalOpen(true);
      }
    },
    [isAuthenticated]
  );

  const requireAdmin = useCallback(
    (action: () => void) => {
      if (isAdmin) {
        action();
      } else {
        setLoginModalOpen(true);
      }
    },
    [isAdmin]
  );

  if (unavailable) {
    return (
      <div role="alert" className="mx-auto mt-16 flex justify-center gap-4">
        <button onClick={() => window.location.reload()}>{t('models.refreshNow')}</button>
        <button onClick={api.logout}>{t('nav.signOut')}</button>
      </div>
    );
  }
  if (checking) {
    return (
      <div aria-busy="true" className="mx-auto mt-16 size-6 animate-spin rounded-full border-2 border-t-transparent" />
    );
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated,
        isAdmin,
        githubOAuthEnabled,
        checking,
        authError,
        clearAuthError: () => setAuthError(null),
        loginModalOpen,
        openLoginModal: () => setLoginModalOpen(true),
        closeLoginModal: () => setLoginModalOpen(false),
        login,
        logout: api.logout,
        requireAuth,
        requireAdmin,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
