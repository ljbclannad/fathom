import { neon, type NeonQueryFunction } from '@neondatabase/serverless';
import type { WorkerEnv } from './types';

export type SqlClient = NeonQueryFunction<false, false>;

/**
 * Returns an HTTP SQL client backed by @neondatabase/serverless for the configured Neon DATABASE_URL.
 */
export function getSql(env: WorkerEnv): SqlClient {
  const url = env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error('DATABASE_URL is not configured');
  }
  return neon(url);
}

/**
 * Safely parses a JSONB column value (already-parsed object/array or JSON string) with a fallback.
 */
export function asJson<T>(val: unknown, fallback: T): T {
  if (val === null || val === undefined) {
    return fallback;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) {
      return fallback;
    }
    try {
      const parsed = JSON.parse(trimmed);
      return parsed === null || parsed === undefined ? fallback : (parsed as T);
    } catch {
      return fallback;
    }
  }
  return val as T;
}

/**
 * Converts a Date, timestamp string, or epoch number into an ISO-8601 string, or null if absent/invalid.
 */
export function toIsoOrNull(val: unknown): string | null {
  if (val === null || val === undefined) {
    return null;
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val.toISOString();
  }
  if (typeof val === 'number') {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) {
      return null;
    }
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? trimmed : d.toISOString();
  }
  return null;
}

/**
 * Converts a timestamp value into a non-null ISO-8601 string (falling back to current UTC time).
 */
export function toIso(val: unknown): string {
  return toIsoOrNull(val) ?? new Date().toISOString();
}
