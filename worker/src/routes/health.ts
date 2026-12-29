import { Hono } from 'hono';
import { getSql } from '../db';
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
      storageBackend: 'cloudflare-workers-neon',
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
    const sql = getSql(c.env);
    const rows = await sql`SELECT 1 AS ok`;
    dbUp = rows.length > 0 && Number(rows[0].ok) === 1;
    if (dbUp) {
      try {
        const schemaRows = await sql`
          SELECT version
          FROM flyway_schema_history
          WHERE success = TRUE
          ORDER BY installed_rank DESC
          LIMIT 1
        `;
        if (schemaRows.length > 0 && schemaRows[0].version != null) {
          schemaVersion = String(schemaRows[0].version);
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
    storageBackend: 'cloudflare-workers-neon',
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
