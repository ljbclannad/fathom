import { Hono } from 'hono';
import { resolveCronBatchSize, resolveCronMaxNewItems } from '../collectors/pipeline';
import { d1All, d1First, getD1 } from '../dbD1';
import {
  formatCacheControl,
  HEALTH_CACHE_POLICY,
  isTruthyQueryFlag,
} from '../lib/edgeCache';
import { INDEXNOW_MAX_ATTEMPTS, parseIndexNowBase } from '../lib/indexnow';
import type { AppEnv, HealthStatus, TaskStatus } from '../types';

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
      pipelineRunning: null,
      virtualThread: false,
      timestamp: new Date().toISOString(),
    };
    c.header('Cache-Control', 'no-store');
    c.header('X-Fathom-Cache', 'BYPASS');
    return c.json(status);
  }

  let dbUp = false;
  let schemaVersion: string | null = null;
  let tasks: TaskStatus[] | undefined;
  let schedule: HealthStatus['schedule'];
  let pipelineRunning: boolean | null = null;
  try {
    const db = getD1(c.env);
    // 保留旧字段的业务表计数语义，不用表数推断实际迁移版本。
    const schema = await d1First<{ count: number }>(db,
      `SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table'
       AND name NOT LIKE 'sqlite_%' AND name <> 'd1_migrations'`);
    dbUp = !!schema;
    if (schema?.count) schemaVersion = String(schema.count);
    const now = Date.now();
    const host = parseIndexNowBase(c.env)?.host ?? '';
    const rows = await d1All<TaskStatus & { queued: number; cooldown: number; exhausted: number }>(db,
      `SELECT task, CASE
          WHEN status = 'running' AND lease_until <= ? THEN 'stale'
          WHEN task = 'hourly' AND updated_at < ? THEN 'stale'
          WHEN task IN ('models', 'cleanup') AND updated_at < ? THEN 'stale'
          ELSE status END AS status,
        updated_at AS updatedAt, last_success_at AS lastSuccessAt, failures, issue, run_id AS runId,
        CASE WHEN task = 'indexNow' THEN (SELECT next_allowed_at FROM indexnow_sites WHERE host = ?) END AS cooldown,
        CASE WHEN task = 'indexNow' THEN (SELECT COUNT(*) FROM indexnow_queue
          WHERE host = ? AND submitted_at IS NULL AND attempts >= ?) END AS exhausted,
        (SELECT COUNT(*) FROM fetch_candidates q JOIN sources s ON s.id = q.source_id
         WHERE s.enabled = 1) AS queued
       FROM task_status ORDER BY task`,
      [new Date(now).toISOString(), new Date(now - 2 * 3_600_000).toISOString(),
        new Date(now - 26 * 3_600_000).toISOString(), host, host, INDEXNOW_MAX_ATTEMPTS]);
    tasks = rows.map(({ queued, cooldown, exhausted, ...task }) => {
      if (task.task !== 'indexNow') return task;
      const retryAt = cooldown && task.failures > exhausted && task.status === 'partial'
        ? new Date(cooldown).toISOString() : null;
      return { ...task, exhausted, retryAt };
    });
    schedule = {
      batchSize: resolveCronBatchSize(c.env),
      maxNewItems: resolveCronMaxNewItems(c.env),
      queued: rows[0]?.queued ?? 0,
    };
    pipelineRunning = tasks.some(t => t.task === 'fetch' && t.status === 'running');
  } catch {
    // 未应用任务迁移或数据库不可用时，未知状态不能视作空闲。
  }
  const degraded = !dbUp || !tasks || tasks.some(t =>
    t.status === 'error' || t.status === 'stale' ||
    (t.status === 'partial' && t.task !== 'indexNow' &&
      !((t.task === 'fetch' || t.task === 'hourly') && t.issue === 'source'))
  );

  const status: HealthStatus = {
    status: degraded ? 'DEGRADED' : 'UP',
    database: dbUp ? 'connected' : 'unreachable',
    schemaVersion,
    llmMode,
    storageBackend: 'cloudflare-workers-d1',
    pipelineRunning,
    tasks,
    schedule,
    virtualThread: false,
    timestamp: new Date().toISOString(),
  };

  if (degraded || pipelineRunning || tasks?.some(t => t.status === 'partial')) {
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
