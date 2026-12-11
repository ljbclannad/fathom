import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, getStoredToken, setStoredToken } from './api';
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

  if (token) {
    setStoredToken(token);
  }

  // Clear sensitive token or error hash cleanly from the address bar
  const cleanUrl = `${window.location.pathname}${window.location.search}`;
  window.history.replaceState(null, '', cleanUrl);

  return { token, error };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [githubOAuthEnabled, setGithubOAuthEnabled] = useState(false);
  const [checking, setChecking] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [loginModalOpen, setLoginModalOpen] = useState(false);

  const isAdmin = isAuthenticated && user?.role === 'ADMIN';

  const invalidateUserScopedQueries = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['items'] });
    void queryClient.invalidateQueries({ queryKey: ['item'] });
    void queryClient.invalidateQueries({ queryKey: ['library'] });
    void queryClient.invalidateQueries({ queryKey: ['stats'] });
    void queryClient.invalidateQueries({ queryKey: ['webhooks'] });
  }, [queryClient]);

  const refresh = useCallback(async () => {
    try {
      const me = await api.getAuthMe();
      setGithubOAuthEnabled(Boolean(me.githubOAuthEnabled));
      if (me.authenticated && me.user) {
        setUser(me.user);
        setIsAuthenticated(true);
      } else {
        setUser(null);
        setIsAuthenticated(false);
        if (getStoredToken()) {
          api.logout();
        }
      }
    } catch {
      setUser(null);
      setIsAuthenticated(false);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    const { token, error } = consumeAuthHash();
    if (error) {
      setAuthError(error);
    }
    void refresh().then(() => {
      if (token) {
        invalidateUserScopedQueries();
      }
    });
  }, [refresh, invalidateUserScopedQueries]);

  const login = useCallback(
    async (password: string) => {
      const res = await api.login(password);
      setUser(res.user);
      setIsAuthenticated(Boolean(res.authenticated && res.user));
      setAuthError(null);
      setLoginModalOpen(false);
      invalidateUserScopedQueries();
    },
    [invalidateUserScopedQueries]
  );

  const logout = useCallback(() => {
    api.logout();
    setUser(null);
    setIsAuthenticated(false);
    invalidateUserScopedQueries();
  }, [invalidateUserScopedQueries]);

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
        logout,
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
