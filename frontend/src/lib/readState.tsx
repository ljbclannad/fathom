import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { api } from './api';
import { useAuth } from './auth';
import type { ItemCard, ItemDetail, WeeklyTopResponse } from '../types';

export const LOCAL_READ_STORAGE_KEY = 'fathom_local_read_ids_v1';
const MAX_LOCAL_READ_IDS = 400;

export type ReadableItem = {
  id: number;
  read?: boolean;
  note?: { isRead?: boolean } | null;
};

interface ReadStateContextValue {
  localReadIds: ReadonlySet<number>;
  isItemRead: (item: ReadableItem) => boolean;
  markItemRead: (id: number, read?: boolean) => void;
  markManyRead: (ids: number[], read?: boolean) => void;
  clearLocalRead: () => void;
  countRead: (items: readonly ReadableItem[]) => number;
}

const ReadStateContext = createContext<ReadStateContextValue | null>(null);

function normalizePositiveIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const ordered: number[] = [];
  for (const value of raw) {
    const num = Number(value);
    if (!Number.isSafeInteger(num) || num <= 0) continue;
    if (seen.has(num)) continue;
    seen.add(num);
    ordered.push(num);
  }
  if (ordered.length > MAX_LOCAL_READ_IDS) {
    return ordered.slice(ordered.length - MAX_LOCAL_READ_IDS);
  }
  return ordered;
}

function loadLocalReadIds(): Set<number> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(LOCAL_READ_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return new Set(normalizePositiveIds(parsed));
  } catch {
    return new Set();
  }
}

function persistLocalReadIds(ids: Set<number>): void {
  if (typeof window === 'undefined') return;
  try {
    const arr = Array.from(ids);
    const trimmed = arr.length > MAX_LOCAL_READ_IDS ? arr.slice(arr.length - MAX_LOCAL_READ_IDS) : arr;
    localStorage.setItem(LOCAL_READ_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

function patchCardRead(card: ItemCard, idSet: Set<number>, read: boolean): ItemCard {
  if (!idSet.has(card.id)) return card;
  if (card.note?.isRead === read) return card;
  return {
    ...card,
    note: {
      ...card.note,
      isRead: read,
    },
  };
}

function patchQueryCaches(queryClient: QueryClient, ids: number[], read: boolean): void {
  const idSet = new Set(ids);

  // Patch infinite feed lists: ['items', ...]
  queryClient.setQueriesData<InfiniteData<ItemCard[]>>({ queryKey: ['items'] }, (old) => {
    if (!old || !Array.isArray(old.pages)) return old;
    let changed = false;
    const nextPages = old.pages.map((page) => {
      if (!Array.isArray(page)) return page;
      let pageChanged = false;
      const nextPage = page.map((item) => {
        const updated = patchCardRead(item, idSet, read);
        if (updated !== item) pageChanged = true;
        return updated;
      });
      if (pageChanged) {
        changed = true;
        return nextPage;
      }
      return page;
    });
    return changed ? { ...old, pages: nextPages } : old;
  });

  // Patch individual item detail queries: ['item', String(id)]
  for (const id of ids) {
    queryClient.setQueryData<ItemDetail>(['item', String(id)], (old) => {
      if (!old) return old;
      if (old.note?.isRead === read) return old;
      return {
        ...old,
        note: {
          ...old.note,
          isRead: read,
        },
      };
    });
  }

  // Patch weekly top queries: ['weekly-top', ...]
  queryClient.setQueriesData<WeeklyTopResponse>({ queryKey: ['weekly-top'] }, (old) => {
    if (!old || !Array.isArray(old.items)) return old;
    let changed = false;
    const nextItems = old.items.map((item) => {
      const updated = patchCardRead(item, idSet, read);
      if (updated !== item) changed = true;
      return updated;
    });
    return changed ? { ...old, items: nextItems } : old;
  });

  // Patch library lists: ['library', ...]
  queryClient.setQueriesData<ItemCard[]>({ queryKey: ['library'] }, (old) => {
    if (!Array.isArray(old)) return old;
    let changed = false;
    const next = old.map((item) => {
      const updated = patchCardRead(item, idSet, read);
      if (updated !== item) changed = true;
      return updated;
    });
    return changed ? next : old;
  });
}

export function ReadStateProvider({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, user } = useAuth();
  const queryClient = useQueryClient();

  const [localReadIds, setLocalReadIds] = useState<Set<number>>(loadLocalReadIds);
  const [optimisticOverrides, setOptimisticOverrides] = useState<Map<number, boolean>>(
    () => new Map(),
  );
  const mutationSeqRef = useRef<Map<number, number>>(new Map());
  const seqCounterRef = useRef(0);

  // Reset optimistic overrides whenever auth state or signed-in user changes
  useEffect(() => {
    setOptimisticOverrides(new Map());
    mutationSeqRef.current.clear();
  }, [isAuthenticated, user?.id]);

  // Keep visitor local read state synchronized across browser tabs
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleStorage = (event: StorageEvent) => {
      if (event.key === LOCAL_READ_STORAGE_KEY) {
        setLocalReadIds(loadLocalReadIds());
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const isItemRead = useCallback(
    (item: ReadableItem): boolean => {
      if (isAuthenticated) {
        if (optimisticOverrides.has(item.id)) {
          return optimisticOverrides.get(item.id)!;
        }
        return Boolean(item.note?.isRead ?? item.read);
      }
      return localReadIds.has(item.id);
    },
    [isAuthenticated, optimisticOverrides, localReadIds],
  );

  const markManyRead = useCallback(
    (ids: number[], read = true) => {
      const uniqueIds = Array.from(
        new Set(ids.filter((id) => Number.isSafeInteger(id) && id > 0)),
      );
      if (uniqueIds.length === 0) return;

      if (!isAuthenticated) {
        // Strict Auth Contract: zero network calls for unauthenticated visitors
        setLocalReadIds((prev) => {
          const next = new Set(prev);
          let mutated = false;
          for (const id of uniqueIds) {
            if (read) {
              if (next.has(id)) {
                next.delete(id);
                next.add(id);
              } else {
                next.add(id);
                mutated = true;
              }
            } else if (next.delete(id)) {
              mutated = true;
            }
          }
          if (!mutated && next.size <= MAX_LOCAL_READ_IDS) {
            return prev;
          }
          while (next.size > MAX_LOCAL_READ_IDS) {
            const oldest = next.values().next().value;
            if (oldest === undefined) break;
            next.delete(oldest);
          }
          persistLocalReadIds(next);
          return next;
        });
        return;
      }

      // Authenticated user: 0ms optimistic override + cache patch + cloud sync
      const seq = ++seqCounterRef.current;
      for (const id of uniqueIds) {
        mutationSeqRef.current.set(id, seq);
      }

      setOptimisticOverrides((prev) => {
        const next = new Map(prev);
        for (const id of uniqueIds) {
          next.set(id, read);
        }
        return next;
      });
      patchQueryCaches(queryClient, uniqueIds, read);

      void api
        .markItemsRead({ itemIds: uniqueIds, read })
        .then(() => {
          patchQueryCaches(queryClient, uniqueIds, read);
          setOptimisticOverrides((prev) => {
            let changed = false;
            const next = new Map(prev);
            for (const id of uniqueIds) {
              if (mutationSeqRef.current.get(id) === seq && next.has(id)) {
                next.delete(id);
                changed = true;
              }
            }
            return changed ? next : prev;
          });
          void queryClient.invalidateQueries({ queryKey: ['stats'] });
        })
        .catch(() => {
          setOptimisticOverrides((prev) => {
            let changed = false;
            const next = new Map(prev);
            for (const id of uniqueIds) {
              if (mutationSeqRef.current.get(id) === seq && next.has(id)) {
                next.delete(id);
                changed = true;
              }
            }
            return changed ? next : prev;
          });
          void queryClient.invalidateQueries({ queryKey: ['items'] });
          for (const id of uniqueIds) {
            void queryClient.invalidateQueries({ queryKey: ['item', String(id)] });
          }
          void queryClient.invalidateQueries({ queryKey: ['stats'] });
        });
    },
    [isAuthenticated, queryClient],
  );

  const markItemRead = useCallback(
    (id: number, read = true) => {
      markManyRead([id], read);
    },
    [markManyRead],
  );

  const clearLocalRead = useCallback(() => {
    setLocalReadIds(new Set());
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(LOCAL_READ_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
  }, []);

  const countRead = useCallback(
    (items: readonly ReadableItem[]): number => {
      let total = 0;
      for (const item of items) {
        if (isItemRead(item)) total += 1;
      }
      return total;
    },
    [isItemRead],
  );

  const value = useMemo<ReadStateContextValue>(
    () => ({
      localReadIds,
      isItemRead,
      markItemRead,
      markManyRead,
      clearLocalRead,
      countRead,
    }),
    [localReadIds, isItemRead, markItemRead, markManyRead, clearLocalRead, countRead],
  );

  return <ReadStateContext.Provider value={value}>{children}</ReadStateContext.Provider>;
}

export function useReadState(): ReadStateContextValue {
  const ctx = useContext(ReadStateContext);
  if (!ctx) throw new Error('useReadState must be used inside ReadStateProvider');
  return ctx;
}
