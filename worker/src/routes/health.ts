import { Hono } from 'hono';
import { d1First, getD1 } from '../dbD1';
import {
  formatCacheControl,
  HEALTH_CACHE_POLICY,
  isTruthyQueryFlag,
} from '../lib/edgeCache';
import type { AppEnv, HealthStatus } from '../types';

export const healthRoutes = new Hono<AppEnv>();

healthRoutes.get('/', async (c) => {
  const forceLive =
    isTruthyQueryFlag(c.req.query('live')) || isTruthyQueryFlag(c.req.query('db'));
  const liteMode = !forceLive && isTruthyQueryFlag(c.req.query('lite'));

  const llmConfigured = Boolean(c.env.FATHOM_LLM_API_KEY?.trim());
  const llmMode = llmConfigured
    ? c.env.FATHOM_LLM_MODEL?.trim() || 'deepseek-chat'
    : 'heuristic-fallback';

  if (liteMode) {
    const status: HealthStatus = {
      status: 'UP',
      database: 'skipped',
      schemaVersion: null,
      llmMode,
      storageBackend: 'cloudflare-workers-d1',
      pipelineRunning: false,
      virtualThread: false,
      timestamp: new Date().toISOString(),
    };
    c.header('Cache-Control', 'no-store');
    c.header('X-Fathom-Cache', 'BYPASS');
    return c.json(status);
  }

  let dbUp = false;
  let schemaVersion: string | null = null;
  try {
    const db = getD1(c.env);
    const row = await d1First<{ ok?: unknown }>(db, 'SELECT 1 AS ok');
    dbUp = Boolean(row) && Number(row?.ok) === 1;
    if (dbUp) {
      try {
        const schemaRow = await d1First<{ count?: unknown }>(
          db,
          `SELECT COUNT(*) AS count
           FROM sqlite_master
           WHERE type = 'table'
             AND name NOT LIKE 'sqlite_%'
             AND name <> 'd1_migrations'`
        );
        const tableCount = Number(schemaRow?.count ?? 0);
        if (Number.isFinite(tableCount) && tableCount > 0) {
          schemaVersion = String(tableCount);
        }
      } catch {
        schemaVersion = null;
      }
    }
  } catch {
    dbUp = false;
  }

  const status: HealthStatus = {
    status: dbUp ? 'UP' : 'DEGRADED',
    database: dbUp ? 'connected' : 'unreachable',
    schemaVersion,
    llmMode,
    storageBackend: 'cloudflare-workers-d1',
    pipelineRunning: false,
    virtualThread: false,
    timestamp: new Date().toISOString(),
  };

  if (!dbUp) {
    c.header('X-Fathom-Skip-Cache', '1');
    c.header('Cache-Control', 'no-store');
    if (forceLive) {
      c.header('X-Fathom-Cache', 'BYPASS');
    }
  } else if (forceLive) {
    c.header('Cache-Control', 'no-store');
    c.header('X-Fathom-Cache', 'BYPASS');
  } else {
    c.header('Cache-Control', formatCacheControl(HEALTH_CACHE_POLICY));
  }

  return c.json(status);
});
