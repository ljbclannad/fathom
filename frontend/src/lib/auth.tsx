import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, getStoredToken } from './api';

interface AuthContextValue {
  isAdmin: boolean;
  checking: boolean;
  loginModalOpen: boolean;
  openLoginModal: () => void;
  closeLoginModal: () => void;
  login: (password: string) => Promise<void>;
  logout: () => void;
  requireAdmin: (action: () => void) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [isAdmin, setIsAdmin] = useState(false);
  const [checking, setChecking] = useState(true);
  const [loginModalOpen, setLoginModalOpen] = useState(false);

  const refresh = useCallback(async () => {
    if (!getStoredToken()) {
      setIsAdmin(false);
      setChecking(false);
      return;
    }
    try {
      const me = await api.getAuthMe();
      setIsAdmin(me.authenticated);
      if (!me.authenticated) {
        api.logout();
      }
    } catch {
      setIsAdmin(false);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(async (password: string) => {
    await api.login(password);
    setIsAdmin(true);
    setLoginModalOpen(false);
  }, []);

  const logout = useCallback(() => {
    api.logout();
    setIsAdmin(false);
  }, []);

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
        isAdmin,
        checking,
        loginModalOpen,
        openLoginModal: () => setLoginModalOpen(true),
        closeLoginModal: () => setLoginModalOpen(false),
        login,
        logout,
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
