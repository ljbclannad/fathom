import { Hono } from 'hono';
import { queryModelCatalog } from '../lib/modelsCatalog';
import type { AppEnv } from '../types';

export const modelsRoutes = new Hono<AppEnv>();

modelsRoutes.get('/', (c) => {
  const result = queryModelCatalog({
    category: c.req.query('category'),
    access: c.req.query('access'),
    freeOnly: c.req.query('freeOnly'),
    newOnly: c.req.query('newOnly'),
    q: c.req.query('q'),
  });

  return c.json(result);
});
