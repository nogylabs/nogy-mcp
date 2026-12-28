import {uploadMaxBytes} from './create-attachments.js';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import express, { type Request, type Response } from 'express';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  hostHeaderValidation,
  localhostHostValidation,
} from '@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js';
import { createNogyMcpServer } from './mcp-server.js';
import { resolveAuthHeader } from '../auth/resolve-auth-header.js';
import { CoreHttpClient } from '../core-http/client.js';
import { registerHealthRoutes } from '../http/health.routes.js';
import { registerCatalogRoutes } from '../http/catalog.routes.js';
import {
  DEFAULT_MAX_SESSIONS,
  DEFAULT_METRICS_LOG_INTERVAL_MS,
  DEFAULT_SESSION_IDLE_TTL_MS,
  DEFAULT_SESSION_SWEEP_INTERVAL_MS,
} from '../config/env.js';
import { envNogy } from '../config/nogy-env.js';

export type McpHttpServerOptions = {
  host: string;
  port: number;
  coreUrl?: string;
  sessionIdleTtlMs?: number;
  sessionSweepIntervalMs?: number;
  maxSessions?: number;
  metricsLogIntervalMs?: number;
  onMetricsLog?: (stats: McpRuntimeStats) => void;
};

export type McpRuntimeStats = {
  activeSessions: number;
  liveStreams: number;
  inFlightRequests: number;
  sessionsCreated: number;
  sessionsClosed: number;
  sessionsExpired: number;
  sessionsRejected: number;
  maxSessions: number;
  sessionIdleTtlMs: number;
  uptimeSeconds: number;
  memory: {
    rssBytes: number;
    heapUsedBytes: number;
    heapTotalBytes: number;
    externalBytes: number;
  };
};

export type McpHttpServerHandle = {
  server: Server;
  port: number;
  close: () => Promise<void>;
  getStats: () => McpRuntimeStats;
  sweepIdleSessions: () => Promise<number>;
};

type SessionRecord = {
  sessionId: string;
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  createdAt: number;
  lastActivityAt: number;
  activeRequests: number;
  activeSseStreams: number;
  closing: boolean;
};

type EvictReason = 'closed' | 'expired' | 'failed-init' | 'shutdown';

function mcpJsonBodyLimitBytes(): number {
  const uploadMax=uploadMaxBytes();
  return Math.ceil((uploadMax * 4) / 3) + 1_048_576;
}

function getLiveTransportStreamCount(transport: StreamableHTTPServerTransport): number {
  const inner = (transport as unknown as {
    _webStandardTransport?: { _streamMapping?: Map<unknown, unknown> };
  })._webStandardTransport;
  return inner?._streamMapping instanceof Map ? inner._streamMapping.size : 0;
}

async function closeTransportSafely(transport: StreamableHTTPServerTransport): Promise<void> {
  try {
    await transport.close();
  } catch {
    // Transport teardown must be idempotent and never crash request cleanup or sweeps.
  }
}

// Resolve each request independently and strip the legacy PAT before SDK URL handling.
function requestAuthorization(req: Request & { auth?: AuthInfo }): string | undefined {
  const url = new URL(req.originalUrl, 'http://localhost');
  const authorization = resolveAuthHeader({ headers: req.headers, url });
  if (url.searchParams.has('pat')) {
    url.searchParams.delete('pat');
    req.url = req.originalUrl = url.pathname + url.search;
  }
  if (!authorization || !/^Bearer [a-zA-Z0-9._~-]+$/.test(authorization)) return undefined;
  // The SDK rebuilds headers from the wire. Its request auth context survives that
  // conversion and lets Core check the current credential on every tool call.
  req.auth = { token: authorization.slice('Bearer '.length), clientId: 'nogy-pat', scopes: [] };
  return authorization;
}

async function admissionStatus(coreUrl: string, authorization: string): Promise<number> {
  try {
    const response = await fetch(new URL('/api/mcp/session/validate', coreUrl), {
      headers: { authorization },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    await response.body?.cancel();
    if (response.status === 204) return 204;
    if (response.status === 401 || response.status === 403) return 401;
    return response.status === 429 ? 429 : 503;
  } catch {
    return 503;
  }
}

function createExpressApp(host: string) {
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

export async function startMcpHttpServer(
  params: McpHttpServerOptions,
): Promise<McpHttpServerHandle> {
  const app = createExpressApp(params.host);
  const router = express.Router();
  const coreUrl = (params.coreUrl ?? envNogy(process.env, 'CORE_URL') ?? '').replace(/\/+$/, '');
  registerHealthRoutes(router, new CoreHttpClient(coreUrl));
  registerCatalogRoutes(router);
  app.use(router);

  const sessionIdleTtlMs = params.sessionIdleTtlMs ?? DEFAULT_SESSION_IDLE_TTL_MS;
  const sessionSweepIntervalMs = params.sessionSweepIntervalMs ?? DEFAULT_SESSION_SWEEP_INTERVAL_MS;
  const maxSessions = params.maxSessions ?? DEFAULT_MAX_SESSIONS;
  const metricsLogIntervalMs = params.metricsLogIntervalMs ?? DEFAULT_METRICS_LOG_INTERVAL_MS;
  const startedAtMs = Date.now();

  const sessions = new Map<string, SessionRecord>();
  let pendingInits = 0;
  let serverClosing = false;
  let sessionsCreated = 0;
  let sessionsClosed = 0;
  let sessionsExpired = 0;
  let sessionsRejected = 0;

  function evictSession(
    sessionId: string | undefined,
    transport: StreamableHTTPServerTransport,
    reason: EvictReason,
  ): boolean {
    if (!sessionId) return false;
    const existing = sessions.get(sessionId);
    if (!existing || existing.transport !== transport) {
      return false;
    }
    existing.closing = true;
    sessions.delete(sessionId);
    if (reason === 'expired') {
      sessionsExpired += 1;
    } else if (reason === 'closed' || reason === 'shutdown') {
      sessionsClosed += 1;
    }
    return true;
  }

  function isSessionIdle(record: SessionRecord, now: number): boolean {
    if (record.closing) return false;
    if (record.activeRequests > 0 || record.activeSseStreams > 0) return false;
    if (getLiveTransportStreamCount(record.transport) > 0) return false;
    return now - record.lastActivityAt >= sessionIdleTtlMs;
  }

  async function sweepIdleSessions(): Promise<number> {
    const now = Date.now();
    const toClose: Promise<void>[] = [];

    for (const [sid, record] of Array.from(sessions.entries())) {
      if (sessions.get(sid) !== record) continue;
      if (!isSessionIdle(record, now)) continue;
      if (evictSession(sid, record.transport, 'expired')) {
        toClose.push(closeTransportSafely(record.transport));
      }
    }

    if (toClose.length > 0) {
      await Promise.all(toClose);
    }
    return toClose.length;
  }

  function getStats(): McpRuntimeStats {
    let liveStreams = 0;
    let inFlightRequests = 0;
    for (const record of sessions.values()) {
      liveStreams += Math.max(record.activeSseStreams, getLiveTransportStreamCount(record.transport));
      inFlightRequests += record.activeRequests;
    }
    const mem = process.memoryUsage();
    return {
      activeSessions: sessions.size,
      liveStreams,
      inFlightRequests,
      sessionsCreated,
      sessionsClosed,
      sessionsExpired,
      sessionsRejected,
      maxSessions,
      sessionIdleTtlMs,
      uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000),
      memory: {
        rssBytes: mem.rss,
        heapUsedBytes: mem.heapUsed,
        heapTotalBytes: mem.heapTotal,
        externalBytes: mem.external,
      },
    };
  }

  let lastLoggedSignature = '';
  function emitMetricsSnapshot(force = false): void {
    const stats = getStats();
    const signature = `${stats.activeSessions}:${stats.liveStreams}:${stats.sessionsCreated}:${stats.sessionsClosed}:${stats.sessionsExpired}:${stats.sessionsRejected}`;
    if (!force && stats.activeSessions === 0 && signature === lastLoggedSignature) {
      return;
    }
    lastLoggedSignature = signature;
    if (params.onMetricsLog) {
      params.onMetricsLog(stats);
      return;
    }
    // eslint-disable-next-line no-console
    console.info(JSON.stringify({ event: 'mcp_runtime_metrics', ...stats }));
  }

  const sweepTimer = setInterval(() => {
    void sweepIdleSessions();
  }, sessionSweepIntervalMs);
  sweepTimer.unref();

  let metricsTimer: ReturnType<typeof setInterval> | undefined;
  if (metricsLogIntervalMs > 0) {
    metricsTimer = setInterval(() => {
      emitMetricsSnapshot(false);
    }, metricsLogIntervalMs);
    metricsTimer.unref();
  }

  // MCP endpoint (Streamable HTTP; supports POST + GET SSE + DELETE)
  app.all('/mcp', async (req: Request, res: Response) => {
    if (serverClosing) {
      res.setHeader('Retry-After', '5');
      res.status(503).json({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'MCP server is shutting down' },
        id: null,
      });
      return;
    }

    const authorization = requestAuthorization(req);
    const requestedSessionId = req.header('mcp-session-id');
    const existingRecord = requestedSessionId ? sessions.get(requestedSessionId) : undefined;

    if (existingRecord && !existingRecord.closing) {
      const isGetSse = req.method === 'GET';
      existingRecord.lastActivityAt = Date.now();
      existingRecord.activeRequests += 1;
      if (isGetSse) {
        existingRecord.activeSseStreams += 1;
      }

      let requestSettled = false;
      let responseClosed = res.writableEnded || res.destroyed;
      let released = false;
      const releaseActivity = () => {
        if (released || !requestSettled || !responseClosed) return;
        released = true;
        existingRecord.activeRequests = Math.max(0, existingRecord.activeRequests - 1);
        if (isGetSse) {
          existingRecord.activeSseStreams = Math.max(0, existingRecord.activeSseStreams - 1);
        }
        existingRecord.lastActivityAt = Date.now();
      };

      if (!responseClosed) {
        res.once('close', () => {
          responseClosed = true;
          releaseActivity();
        });
      }

      try {
        await existingRecord.transport.handleRequest(req as any, res as any, (req as any).body);
      } catch {
        // eslint-disable-next-line no-console
        console.error('mcp http transport error');
        if (!res.headersSent) {
          res.status(500).send('MCP transport error');
        }
      } finally {
        requestSettled = true;
        if (res.writableEnded || res.destroyed) {
          responseClosed = true;
        }
        releaseActivity();
      }
      return;
    }

    if (requestedSessionId) {
      res.status(404).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Unknown session' }, id: null });
      return;
    }

    const status = authorization ? await admissionStatus(coreUrl, authorization) : 401;
    if (res.destroyed || req.aborted) return;
    if (status !== 204 || serverClosing) {
      sessionsRejected += 1;
      const code = serverClosing ? 503 : status;
      if (code === 401) res.setHeader('WWW-Authenticate', 'Bearer');
      res.status(code).json({
        jsonrpc: '2.0',
        error: { code: -32000, message: code === 401 ? 'Valid access token required' : 'Session admission unavailable' },
        id: null,
      });
      return;
    }

    if (sessions.size + pendingInits >= maxSessions) {
      await sweepIdleSessions();
      if (sessions.size + pendingInits >= maxSessions) {
        sessionsRejected += 1;
        emitMetricsSnapshot(true);
        res.setHeader('Retry-After', '5');
        res.status(503).json({
          jsonrpc: '2.0',
          error: { code: -32000, message: 'Server at maximum session capacity; retry shortly' },
          id: null,
        });
        return;
      }
    }

    pendingInits += 1;

    let registeredRecord: SessionRecord | undefined;
    let closedDuringInit = false;
    let requestSettled = false;
    let responseClosed = res.writableEnded || res.destroyed;
    let responseAbortedBeforeHeaders = false;
    let released = false;

    const releaseNewSessionActivity = () => {
      if (released || !requestSettled || !responseClosed || !registeredRecord) return;
      released = true;
      registeredRecord.activeRequests = Math.max(0, registeredRecord.activeRequests - 1);
      if (req.method === 'GET') {
        registeredRecord.activeSseStreams = Math.max(0, registeredRecord.activeSseStreams - 1);
      }
      registeredRecord.lastActivityAt = Date.now();
    };

    if (!responseClosed) {
      res.once('close', () => {
        responseClosed = true;
        if (!res.headersSent && !res.writableEnded) {
          responseAbortedBeforeHeaders = true;
        }
        releaseNewSessionActivity();
      });
    }

    let transport: StreamableHTTPServerTransport | undefined;
    try {
      const server = createNogyMcpServer();
      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (sid: string) => {
          if (closedDuringInit || serverClosing || !transport) {
            return;
          }
          const now = Date.now();
          const record: SessionRecord = {
            sessionId: sid,
            transport,
            server,
            createdAt: now,
            lastActivityAt: now,
            activeRequests: 1,
            activeSseStreams: req.method === 'GET' ? 1 : 0,
            closing: false,
          };
          sessions.set(sid, record);
          registeredRecord = record;
          sessionsCreated += 1;
        },
        onsessionclosed: (sid: string) => {
          if (transport) {
            evictSession(sid, transport, 'closed');
          }
        },
      });

      await server.connect(transport);

      const currentTransport = transport;
      const sdkOnClose = currentTransport.onclose;
      currentTransport.onclose = () => {
        closedDuringInit = true;
        sdkOnClose?.();
        evictSession(currentTransport.sessionId, currentTransport, 'closed');
      };

      await currentTransport.handleRequest(req as any, res as any, (req as any).body);

      if (registeredRecord && (closedDuringInit || responseAbortedBeforeHeaders || res.statusCode >= 400)) {
        evictSession(registeredRecord.sessionId, currentTransport, 'failed-init');
        registeredRecord = undefined;
        await closeTransportSafely(currentTransport);
      }
    } catch (e: unknown) {
      if (registeredRecord && transport) {
        evictSession(registeredRecord.sessionId, transport, 'failed-init');
        registeredRecord = undefined;
      }
      if (transport) {
        await closeTransportSafely(transport);
      }
      // eslint-disable-next-line no-console
      console.error('mcp http transport error');
      if (!res.headersSent) {
        res.status(500).send('MCP transport error');
      }
    } finally {
      pendingInits = Math.max(0, pendingInits - 1);
      requestSettled = true;
      if (res.writableEnded || res.destroyed) {
        responseClosed = true;
      }
      if (!registeredRecord && transport) {
        await closeTransportSafely(transport);
      } else {
        releaseNewSessionActivity();
      }
    }
  });

  const httpServer = await new Promise<Server>((resolve, reject) => {
    const srv = app.listen(params.port, params.host, () => resolve(srv));
    srv.once('error', reject);
  });

  const address = httpServer.address() as AddressInfo | null;
  const boundPort = address?.port ?? params.port;

  let closePromise: Promise<void> | undefined;
  async function close(): Promise<void> {
    if (closePromise) return closePromise;
    closePromise = (async () => {
      serverClosing = true;
      clearInterval(sweepTimer);
      if (metricsTimer) {
        clearInterval(metricsTimer);
      }
      const active = Array.from(sessions.entries());
      await Promise.all(
        active.map(async ([sid, record]) => {
          evictSession(sid, record.transport, 'shutdown');
          await closeTransportSafely(record.transport);
        }),
      );
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
        httpServer.closeIdleConnections?.();
      });
    })();
    return closePromise;
  }

  return {
    server: httpServer,
    port: boundPort,
    close,
    getStats,
    sweepIdleSessions,
  };
}
