import { Hono } from 'hono';
import { requireAdmin } from '../auth';
import { runDailyModelsRefresh } from '../lib/modelsRefresh';
import { loadModelCatalog } from '../lib/modelsStore';
import type { AppEnv } from '../types';

export const modelsRoutes = new Hono<AppEnv>();

modelsRoutes.get('/', async (c) => {
  const { response, fromFallback } = await loadModelCatalog(c.env, {
    category: c.req.query('category'),
    access: c.req.query('access'),
    freeOnly: c.req.query('freeOnly'),
    newOnly: c.req.query('newOnly'),
    q: c.req.query('q'),
  });

  if (fromFallback) {
    c.header('X-Fathom-Skip-Cache', '1');
    c.header('Cache-Control', 'public, max-age=30');
  }

  return c.json(response);
});

modelsRoutes.post('/refresh', requireAdmin, async (c) => {
  const summary = await runDailyModelsRefresh(c.env);
  return c.json(summary);
});
