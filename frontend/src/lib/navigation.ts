import type { TranslationKey } from './i18n';

export interface ItemNavigationState {
  from?: string;
}

export function buildItemLinkState(pathname: string, search: string): ItemNavigationState {
  return { from: `${pathname}${search}` };
}

export function resolveBackTarget(state: unknown): {
  to: string;
  labelKey: TranslationKey;
} {
  const raw =
    state && typeof state === 'object' && 'from' in state
      ? (state as { from?: unknown }).from
      : null;

  if (typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//')) {
    if (raw.startsWith('/models')) {
      return { to: raw, labelKey: 'detail.backToModels' };
    }
    if (raw.startsWith('/weekly')) {
      return { to: raw, labelKey: 'detail.backToWeekly' };
    }
    if (raw.startsWith('/digest')) {
      return { to: raw, labelKey: 'detail.backToDigest' };
    }
    if (raw.startsWith('/library')) {
      return { to: raw, labelKey: 'detail.backToLibrary' };
    }
    return { to: raw, labelKey: 'detail.backToRadar' };
  }

  return { to: '/', labelKey: 'detail.backToRadar' };
}
