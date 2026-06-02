import type { Router } from 'express';
import { CoreHttpClient } from '../core-http/client.js';

export function registerHealthRoutes(router: Router, core: CoreHttpClient) {
  router.get('/health', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  router.get('/ready', async (_req, res) => {
    const ok = await core.getHealth();
    if (!ok) {
      res.status(503).json({ ok: false, coreReachable: false });
      return;
    }
    res.status(200).json({ ok: true, coreReachable: true });
  });
}

