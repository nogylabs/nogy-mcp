import type { Router } from 'express';
import { CoreHttpClient } from '../core-http/client.js';

export function registerHealthRoutes(router: Router, core: CoreHttpClient) {
  // Under /mcp so single-host Caddy can use handle /mcp* (path preserved), same pattern as core /api*.
  router.get('/mcp/health', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  router.get('/mcp/ready', async (_req, res) => {
    const ok = await core.getHealth();
    if (!ok) {
      res.status(503).json({ ok: false, coreReachable: false });
      return;
    }
    res.status(200).json({ ok: true, coreReachable: true });
  });
}

