import type { Router, Request, Response } from 'express';
import { buildPublicCatalog } from '../catalog/build-public-catalog.js';

function publicBaseFromRequest(req: Request): string | undefined {
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0]?.trim();
  const host = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0]?.trim();
  if (!host) return process.env.MCP_PUBLIC_BASE_URL?.trim() || undefined;
  return `${proto}://${host}`;
}

/**
 * NGDEV-362-P5 — unauthenticated public catalog for browser / CI discovery.
 * Protocol clients should still use MCP tools/list on /mcp after initialize.
 */
export function registerCatalogRoutes(router: Router) {
  const sendMcp = (req: Request, res: Response) => {
    const { mcp } = buildPublicCatalog({ publicBaseUrlHint: publicBaseFromRequest(req) });
    res.status(200).json(mcp);
  };

  const sendTools = (_req: Request, res: Response) => {
    const { tools } = buildPublicCatalog();
    res.status(200).json(tools);
  };

  router.get('/', sendMcp);
  router.get('/mcp.json', sendMcp);
  router.get('/tools.json', sendTools);
}
