import { Hono } from 'hono';
import { requireAdmin } from '../auth';
import { purgeModelsEdgeCache } from '../lib/edgeCache';
import { HTTP_LLM_TIMEOUT_MS, runDailyModelsRefresh } from '../lib/modelsRefresh';
import { loadModelCatalog } from '../lib/modelsStore';
import { resolvePublicBaseUrl } from '../og';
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
  const summary = await runDailyModelsRefresh(c.env, {
    trigger: 'http',
    llmTimeoutMs: HTTP_LLM_TIMEOUT_MS,
  });

  if (summary.status === 'ok') {
    const publicBaseUrl = resolvePublicBaseUrl(c.env, c.req.url);
    await purgeModelsEdgeCache({
      assets: c.env.ASSETS,
      origins: [c.req.url, publicBaseUrl],
    });
  }

  return c.json(summary);
});
