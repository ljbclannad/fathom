import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { useAuth } from './auth';
import { useI18n } from './i18n';

export type ViewMode = 'split' | 'cards' | 'compact';

const VIEW_MODE_KEY = 'fathom_feed_view_mode';
const SIDEBAR_COLLAPSED_KEY = 'fathom_sidebar_collapsed';

interface WorkbenchContextValue {
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;
  mobileDrawerOpen: boolean;
  setMobileDrawerOpen: (open: boolean) => void;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  unreadOnly: boolean;
  setUnreadOnly: React.Dispatch<React.SetStateAction<boolean>>;
  search: string;
  setSearch: React.Dispatch<React.SetStateAction<string>>;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  ingestOpen: boolean;
  setIngestOpen: (open: boolean) => void;
  shortcutsOpen: boolean;
  setShortcutsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  bannerMessage: string | null;
  setBannerMessage: (msg: string | null) => void;
  triggerFetchNow: () => void;
  isFetchingNow: boolean;
  triggerMarkScopeRead: (scope: { packCode?: string | null; sourceId?: number | null }) => void;
  isMarkingRead: boolean;
}

const WorkbenchContext = createContext<WorkbenchContextValue | null>(null);

function resolveInitialViewMode(): ViewMode {
  try {
    const saved = localStorage.getItem(VIEW_MODE_KEY);
    if (saved === 'split' || saved === 'cards' || saved === 'compact') {
      return saved;
    }
    // Migrate legacy 'card' value from previous version
    if (saved === 'card') {
      return 'cards';
    }
  } catch {
    // ignore storage errors
  }
  return 'split';
}

function resolveInitialSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function WorkbenchProvider({ children }: { children: React.ReactNode }) {
  const { isAuthenticated } = useAuth();
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(resolveInitialSidebarCollapsed);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [viewMode, setViewModeState] = useState<ViewMode>(resolveInitialViewMode);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [ingestOpen, setIngestOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(sidebarCollapsed));
    } catch {
      // ignore
    }
  }, [sidebarCollapsed]);

  const setViewMode = useCallback((mode: ViewMode) => {
    setViewModeState(mode);
    try {
      localStorage.setItem(VIEW_MODE_KEY, mode);
    } catch {
      // ignore
    }
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => !prev);
  }, []);

  useEffect(() => {
    if (!isAuthenticated) {
      setUnreadOnly(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (!bannerMessage) return;
    const timer = window.setTimeout(() => setBannerMessage(null), 4500);
    return () => window.clearTimeout(timer);
  }, [bannerMessage]);

  const fetchNowMutation = useMutation({
    mutationFn: () => api.fetchNow(),
    onSuccess: (summary) => {
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
      void queryClient.invalidateQueries({ queryKey: ['packs'] });
      void queryClient.invalidateQueries({ queryKey: ['sources'] });
      if (summary.errors.length) {
        setBannerMessage(summary.status === 'error'
          ? t('sources.fetchFailed')
          : t('sources.fetchPartial', { count: summary.errors.length }));
        return;
      }
      setBannerMessage(
        summary.alreadyRunning
          ? t('feed.fetchRunningNotice')
          : t('feed.fetchDoneNotice', {
              sources: summary.sourcesProcessed,
              discovered: summary.itemsDiscovered,
              analyzed: summary.itemsAnalyzed,
            })
      );
    },
    onError: () => setBannerMessage(t('sources.fetchFailed')),
  });

  const markScopeReadMutation = useMutation({
    mutationFn: (scope: { packCode?: string | null; sourceId?: number | null }) =>
      api.markItemsRead({
        packCode: scope.packCode ?? null,
        sourceId: scope.sourceId ?? null,
        read: true,
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
      void queryClient.invalidateQueries({ queryKey: ['packs'] });
      setBannerMessage(
        res.updatedCount === 0
          ? t('feed.markedReadNone')
          : t('feed.markedReadCount', { count: res.updatedCount })
      );
    },
  });

  const triggerFetchNow = useCallback(() => {
    fetchNowMutation.mutate();
  }, [fetchNowMutation]);

  const triggerMarkScopeRead = useCallback(
    (scope: { packCode?: string | null; sourceId?: number | null }) => {
      markScopeReadMutation.mutate(scope);
    },
    [markScopeReadMutation]
  );

  return (
    <WorkbenchContext.Provider
      value={{
        sidebarCollapsed,
        setSidebarCollapsed,
        toggleSidebar,
        mobileDrawerOpen,
        setMobileDrawerOpen,
        viewMode,
        setViewMode,
        unreadOnly,
        setUnreadOnly,
        search,
        setSearch,
        searchInputRef,
        ingestOpen,
        setIngestOpen,
        shortcutsOpen,
        setShortcutsOpen,
        bannerMessage,
        setBannerMessage,
        triggerFetchNow,
        isFetchingNow: fetchNowMutation.isPending,
        triggerMarkScopeRead,
        isMarkingRead: markScopeReadMutation.isPending,
      }}
    >
      {children}
    </WorkbenchContext.Provider>
  );
}

export function useWorkbench() {
  const ctx = useContext(WorkbenchContext);
  if (!ctx) throw new Error('useWorkbench must be used inside WorkbenchProvider');
  return ctx;
}
