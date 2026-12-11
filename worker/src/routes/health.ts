import { Hono } from 'hono';
import { getSql } from '../db';
import type { AppEnv, HealthStatus } from '../types';

export const healthRoutes = new Hono<AppEnv>();

healthRoutes.get('/', async (c) => {
  let dbUp = false;
  try {
    const sql = getSql(c.env);
    const rows = await sql`SELECT 1 AS ok`;
    dbUp = rows.length > 0 && Number(rows[0].ok) === 1;
  } catch {
    dbUp = false;
  }

  const llmConfigured = Boolean(c.env.FATHOM_LLM_API_KEY?.trim());
  const llmMode = llmConfigured
    ? c.env.FATHOM_LLM_MODEL?.trim() || 'deepseek-chat'
    : 'heuristic-fallback';

  const status: HealthStatus = {
    status: dbUp ? 'UP' : 'DEGRADED',
    database: dbUp ? 'connected' : 'unreachable',
    llmMode,
    storageBackend: 'cloudflare-workers-neon',
    pipelineRunning: false,
    virtualThread: false,
    timestamp: new Date().toISOString(),
  };

  return c.json(status);
});
