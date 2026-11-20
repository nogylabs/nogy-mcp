import type { Request, Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { hostHeaderValidation, localhostHostValidation } from '@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js';
import { createNogiraMcpServer } from './mcp-server.js';
import { CoreHttpClient } from '../core-http/client.js';
import { registerHealthRoutes } from '../http/health.routes.js';
import { registerCatalogRoutes } from '../http/catalog.routes.js';
import express from 'express';
import { randomUUID } from 'node:crypto';

function mcpJsonBodyLimitBytes(): number {
  const raw = process.env.NOGIRA_UPLOAD_MAX_BYTES;
  const parsed = raw ? Number(raw) : 15 * 1024 * 1024;
  const uploadMax = Number.isFinite(parsed) && parsed > 0 ? parsed : 15 * 1024 * 1024;
  return Math.ceil((uploadMax * 4) / 3) + 1_048_576;
}

function createMcpHttpApp(host: string) {
  const app = express();
  app.use(express.json({ limit: mcpJsonBodyLimitBytes() }));
  const localhostHosts = ['127.0.0.1', 'localhost', '::1'];
  if (localhostHosts.includes(host)) {
    app.use(localhostHostValidation());
  } else if (host !== '0.0.0.0' && host !== '::') {
    app.use(hostHeaderValidation([host, 'localhost', '127.0.0.1']));
  }
  return app;
}

export async function startMcpHttpServer(params: { host: string; port: number }) {
  const app = createMcpHttpApp(params.host);
  const router = express.Router();
  const coreUrl = (process.env.NOGIRA_CORE_URL || '').replace(/\/+$/, '');
  registerHealthRoutes(router, new CoreHttpClient(coreUrl));
  registerCatalogRoutes(router);
  app.use(router);

  const sessions = new Map<string, StreamableHTTPServerTransport>();

  async function getOrCreateTransport(req: Request): Promise<StreamableHTTPServerTransport> {
    const sessionId = req.header('mcp-session-id');
    if (sessionId) {
      const t = sessions.get(sessionId);
      if (t) return t;
      // Unknown session → let transport return spec error via a fresh transport instance.
    }

    // New session: create isolated MCP server + transport.
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
    });
    const server = createNogiraMcpServer();
    await server.connect(transport);
    return transport;
  }

  // MCP endpoint (Streamable HTTP; supports POST + GET(SSE))
  app.all('/mcp', async (req: Request, res: Response) => {
    try {
      const transport = await getOrCreateTransport(req);
      await transport.handleRequest(req as any, res as any, (req as any).body);

      // After initialization, the transport will have a sessionId set. Keep it for follow-up requests.
      if (transport.sessionId && !sessions.has(transport.sessionId)) {
        sessions.set(transport.sessionId, transport);
      }
    } catch (e: any) {
      const msg = e instanceof Error ? e.stack || e.message : String(e);
      // eslint-disable-next-line no-console
      console.error('mcp http transport error:', msg);
      if (!res.headersSent) {
        res.status(500).send('MCP transport error');
      }
    }
  });

  await new Promise<void>((resolve) => {
    app.listen(params.port, params.host, () => resolve());
  });
}

