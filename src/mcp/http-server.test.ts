import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { startMcpHttpServer, type McpRuntimeStats } from './http-server.js';

const PROTOCOL_VERSION = '2025-03-26';

const testAuthorization = 'Bearer ng_pat_sensitive_test_token_value_999';
const mockCore = http.createServer((req, res) => {
  const auth = req.headers.authorization;
  if (req.url === '/api/mcp/workspaces') {
    const valid = auth === testAuthorization;
    return res.writeHead(valid ? 200 : 401, { 'content-type': 'application/json' })
      .end(JSON.stringify(valid ? { data: [{ key: 'TEST_WORKSPACE' }] } : { error: 'Unauthorized' }));
  }
  if (req.url !== '/api/mcp/session/validate') return res.writeHead(404).end();
  if (auth === 'Bearer unavailable') return res.writeHead(503).end();
  if (auth === 'Bearer unexpected') return res.writeHead(200).end('unexpected');
  res.writeHead(auth === testAuthorization ? 204 : 401).end();
});
let coreUrl: string;
before(async () => {
  await new Promise<void>((resolve) => mockCore.listen(0, '127.0.0.1', resolve));
  coreUrl = 'http://127.0.0.1:' + (mockCore.address() as AddressInfo).port;
});
after(() => mockCore.close());

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function postMcp(
  baseUrl: string,
  body: unknown,
  headers: Record<string, string> = {},
  query = '',
): Promise<{ status: number; sessionId: string | null; text: string; headers: Headers }> {
  const requestHeaders = new Headers({
    authorization: testAuthorization,
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    ...headers,
  });
  if (headers.authorization === '') requestHeaders.delete('authorization');
  const res = await fetch(`${baseUrl}/mcp${query}`, {
    method: 'POST',
    headers: requestHeaders,
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return {
    status: res.status,
    sessionId: res.headers.get('mcp-session-id'),
    text,
    headers: res.headers,
  };
}

async function initializeSession(
  baseUrl: string,
  extraHeaders: Record<string, string> = {},
  query = '',
): Promise<{ status: number; sessionId: string | null; text: string; headers: Headers }> {
  return postMcp(
    baseUrl,
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'mcp-lifecycle-test', version: '1.0.0' },
      },
    },
    extraHeaders, query,
  );
}

async function listTools(baseUrl: string, sessionId: string) {
  return postMcp(
    baseUrl,
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    {
      'mcp-session-id': sessionId,
      'mcp-protocol-version': PROTOCOL_VERSION,
    },
  );
}

async function deleteSession(baseUrl: string, sessionId: string) {
  const res = await fetch(`${baseUrl}/mcp`, {
    method: 'DELETE',
    headers: {
      'mcp-session-id': sessionId,
      'mcp-protocol-version': PROTOCOL_VERSION,
    },
  });
  const text = await res.text();
  return { status: res.status, text };
}

describe('MCP Streamable HTTP session lifecycle and RAM bounds', () => {
  it('validates credentials through core before reserving capacity and preserves query clients', async () => {
    const srv = await startMcpHttpServer({ host: '127.0.0.1', port: 0, coreUrl, maxSessions: 1 });
    const baseUrl = 'http://127.0.0.1:' + srv.port;
    const query = '?pat=' + testAuthorization.split(' ')[1];
    try {
      for (const [authorization, status] of [
        ['', 401], ['Basic invalid', 401], ['Bearer revoked', 401],
        ['Bearer unavailable', 503], ['Bearer unexpected', 503],
      ] as const) {
        const response = await initializeSession(baseUrl, { authorization });
        assert.equal(response.status, status);
        assert.equal(response.sessionId, null);
        assert.equal(srv.getStats().sessionsCreated, 0);
      }
      assert.equal((await initializeSession(baseUrl, { authorization: 'Bearer expired' }, query)).status, 401);
      assert.equal((await initializeSession(baseUrl, { authorization: '' }, '?pat=revoked')).status, 401);
      const init = await initializeSession(baseUrl, { authorization: '' }, query);
      assert.equal(init.status, 200);
      assert.ok(init.sessionId);
      assert.equal(srv.getStats().activeSessions, 1);
      await deleteSession(baseUrl, init.sessionId);
    } finally {
      await srv.close();
    }
  });

  it('forwards the current request PAT to listWorkspaces without reusing session credentials', async () => {
    const srv = await startMcpHttpServer({ host: '127.0.0.1', port: 0, coreUrl });
    const baseUrl = `http://127.0.0.1:${srv.port}`;
    const query = '?pat=' + testAuthorization.split(' ')[1];
    const previousUrl = process.env.NOGY_CORE_URL;
    process.env.NOGY_CORE_URL = coreUrl;
    try {
      const init = await initializeSession(baseUrl, { authorization: '' }, query);
      assert.ok(init.sessionId);
      const session = { 'mcp-session-id': init.sessionId, 'mcp-protocol-version': PROTOCOL_VERSION };
      const call = (id: number, authorization: string, search = '') => postMcp(
        baseUrl,
        { jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'listWorkspaces', arguments: {} } },
        { ...session, authorization },
        search,
      );
      const byQuery = await call(2, '', query);
      assert.match(byQuery.text, /TEST_WORKSPACE/);
      assert.ok(!byQuery.text.includes(testAuthorization.split(' ')[1]));
      assert.match((await call(3, testAuthorization, '?pat=revoked')).text, /TEST_WORKSPACE/);
      assert.match((await call(4, 'Bearer revoked', query)).text, /core 401/);
      assert.match((await call(5, '')).text, /core 401/);
    } finally {
      if (previousUrl === undefined) delete process.env.NOGY_CORE_URL;
      else process.env.NOGY_CORE_URL = previousUrl;
      await srv.close();
    }
  });

  it('initializes, lists tools, evicts on DELETE, and rejects stale session IDs cleanly', async () => {
    const srv = await startMcpHttpServer({
      host: '127.0.0.1',
      port: 0,
      coreUrl,
      metricsLogIntervalMs: 0,
    });
    const baseUrl = `http://127.0.0.1:${srv.port}`;

    try {
      const init = await initializeSession(baseUrl);
      assert.equal(init.status, 200);
      assert.ok(init.sessionId, 'expected mcp-session-id header');
      assert.equal(srv.getStats().activeSessions, 1);
      assert.equal(srv.getStats().sessionsCreated, 1);

      const toolsRes = await listTools(baseUrl, init.sessionId);
      assert.equal(toolsRes.status, 200);
      assert.ok(toolsRes.text.includes('searchEverything'));

      const del = await deleteSession(baseUrl, init.sessionId);
      assert.equal(del.status, 200);
      assert.equal(srv.getStats().activeSessions, 0);
      assert.equal(srv.getStats().sessionsClosed, 1);

      // Reusing deleted session ID must fail and leave zero leaked entries
      const afterDel = await listTools(baseUrl, init.sessionId);
      assert.ok(afterDel.status === 400 || afterDel.status === 404, `got status ${afterDel.status}`);
      assert.equal(srv.getStats().activeSessions, 0);
      assert.equal(srv.getStats().sessionsCreated, 1);
    } finally {
      await srv.close();
    }
  });

  it('handles double DELETE, malformed requests, and unknown sessions without leaking entries', async () => {
    const srv = await startMcpHttpServer({
      host: '127.0.0.1',
      port: 0,
      coreUrl,
      metricsLogIntervalMs: 0,
    });
    const baseUrl = `http://127.0.0.1:${srv.port}`;

    try {
      const init = await initializeSession(baseUrl);
      assert.equal(init.status, 200);
      assert.ok(init.sessionId);

      const firstDel = await deleteSession(baseUrl, init.sessionId);
      assert.equal(firstDel.status, 200);
      const secondDel = await deleteSession(baseUrl, init.sessionId);
      assert.ok(secondDel.status === 400 || secondDel.status === 404);
      assert.equal(srv.getStats().activeSessions, 0);
      assert.equal(srv.getStats().sessionsClosed, 1);

      // Bad Accept header (406) & invalid JSON-RPC (400) must dispose temp transports
      const badAccept = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: { authorization: testAuthorization, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      });
      await badAccept.text();
      assert.equal(badAccept.status, 406);

      const badRpc = await postMcp(baseUrl, { not: 'jsonrpc' });
      assert.equal(badRpc.status, 400);

      assert.equal(srv.getStats().activeSessions, 0);
      assert.equal(srv.getStats().sessionsCreated, 1);
    } finally {
      await srv.close();
    }
  });

  it('allows SSE disconnect and reconnect within the idle grace window', async () => {
    const srv = await startMcpHttpServer({
      host: '127.0.0.1',
      port: 0,
      coreUrl,
      sessionIdleTtlMs: 600,
      sessionSweepIntervalMs: 50,
      metricsLogIntervalMs: 0,
    });
    const baseUrl = `http://127.0.0.1:${srv.port}`;

    try {
      const init = await initializeSession(baseUrl);
      assert.equal(init.status, 200);
      assert.ok(init.sessionId);

      // Open standalone SSE stream and then disconnect
      const ac1 = new AbortController();
      const sse1 = await fetch(`${baseUrl}/mcp`, {
        method: 'GET',
        headers: {
          accept: 'text/event-stream',
          'mcp-session-id': init.sessionId,
          'mcp-protocol-version': PROTOCOL_VERSION,
        },
        signal: ac1.signal,
      });
      assert.equal(sse1.status, 200);
      assert.ok(srv.getStats().liveStreams >= 1);

      ac1.abort();
      await sleep(80);

      // Reconnect within grace window using the same session ID
      const ac2 = new AbortController();
      const sse2 = await fetch(`${baseUrl}/mcp`, {
        method: 'GET',
        headers: {
          accept: 'text/event-stream',
          'mcp-session-id': init.sessionId,
          'mcp-protocol-version': PROTOCOL_VERSION,
        },
        signal: ac2.signal,
      });
      assert.equal(sse2.status, 200);

      const toolsRes = await listTools(baseUrl, init.sessionId);
      assert.equal(toolsRes.status, 200);

      ac2.abort();
      await sleep(30);
      const del = await deleteSession(baseUrl, init.sessionId);
      assert.equal(del.status, 200);
      assert.equal(srv.getStats().activeSessions, 0);
    } finally {
      await srv.close();
    }
  });

  it('expires abandoned sessions after idle TTL while protecting active SSE streams', async () => {
    const srv = await startMcpHttpServer({
      host: '127.0.0.1',
      port: 0,
      coreUrl,
      sessionIdleTtlMs: 140,
      sessionSweepIntervalMs: 40,
      metricsLogIntervalMs: 0,
    });
    const baseUrl = `http://127.0.0.1:${srv.port}`;

    try {
      const abandoned = await initializeSession(baseUrl);
      const streaming = await initializeSession(baseUrl);
      assert.ok(abandoned.sessionId && streaming.sessionId);
      assert.equal(srv.getStats().activeSessions, 2);

      // Hold an active SSE stream on the second session
      const ac = new AbortController();
      const sse = await fetch(`${baseUrl}/mcp`, {
        method: 'GET',
        headers: {
          accept: 'text/event-stream',
          'mcp-session-id': streaming.sessionId,
          'mcp-protocol-version': PROTOCOL_VERSION,
        },
        signal: ac.signal,
      });
      assert.equal(sse.status, 200);

      // Wait longer than TTL + sweep cycles
      await sleep(280);

      const midStats = srv.getStats();
      assert.equal(midStats.activeSessions, 1, 'only the active SSE session should remain');
      assert.equal(midStats.sessionsExpired, 1);

      // Abandoned session must no longer be recognized
      const abandonedCall = await listTools(baseUrl, abandoned.sessionId);
      assert.ok(abandonedCall.status === 400 || abandonedCall.status === 404);

      // Active SSE session must still respond
      const streamingCall = await listTools(baseUrl, streaming.sessionId);
      assert.equal(streamingCall.status, 200);

      // Disconnect SSE stream and confirm it now expires after the idle window
      ac.abort();
      await sleep(320);
      assert.equal(srv.getStats().activeSessions, 0);
      assert.equal(srv.getStats().sessionsExpired, 2);
    } finally {
      await srv.close();
    }
  });

  it('protects in-flight tool execution from idle sweep and expires after completion', async () => {
    const slowCore = http.createServer((req, res) => {
      if (req.url === '/api/mcp/session/validate') return res.writeHead(204).end();
      if (req.url?.startsWith('/api/mcp/search')) {
        setTimeout(() => {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ items: [{ id: '1', title: 'ok' }] }));
        }, 220);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((resolve) => slowCore.listen(0, '127.0.0.1', () => resolve()));
    const corePort = (slowCore.address() as AddressInfo).port;
    const prevCoreUrl = process.env.NOGY_CORE_URL;
    process.env.NOGY_CORE_URL = `http://127.0.0.1:${corePort}`;

    const srv = await startMcpHttpServer({
      host: '127.0.0.1',
      port: 0,
      coreUrl: `http://127.0.0.1:${corePort}`,
      sessionIdleTtlMs: 110,
      sessionSweepIntervalMs: 30,
      metricsLogIntervalMs: 0,
    });
    const baseUrl = `http://127.0.0.1:${srv.port}`;

    try {
      const init = await initializeSession(baseUrl);
      assert.equal(init.status, 200);
      assert.ok(init.sessionId);

      // Call tool whose upstream takes 220ms (> 2x idle TTL of 110ms)
      const callRes = await postMcp(
        baseUrl,
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'searchEverything', arguments: { q: 'test', limit: 1 } },
        },
        {
          'mcp-session-id': init.sessionId,
          'mcp-protocol-version': PROTOCOL_VERSION,
        },
      );
      assert.equal(callRes.status, 200);
      assert.ok(callRes.text.includes('ok'), `expected tool output in SSE payload, got: ${callRes.text}`);
      assert.ok(!callRes.text.includes('"isError":true'), `unexpected tool error: ${callRes.text}`);
      assert.equal(srv.getStats().activeSessions, 1);
      assert.equal(srv.getStats().sessionsExpired, 0);

      // Now let the idle window elapse after completion
      await sleep(220);
      assert.equal(srv.getStats().activeSessions, 0);
      assert.equal(srv.getStats().sessionsExpired, 1);
    } finally {
      if (prevCoreUrl === undefined) {
        delete process.env.NOGY_CORE_URL;
      } else {
        process.env.NOGY_CORE_URL = prevCoreUrl;
      }
      await srv.close();
      await new Promise<void>((resolve) => slowCore.close(() => resolve()));
    }
  });

  it('enforces maxSessions with on-demand sweep and retryable 503 while preserving active sessions', async () => {
    const srv = await startMcpHttpServer({
      host: '127.0.0.1',
      port: 0,
      coreUrl,
      maxSessions: 2,
      sessionIdleTtlMs: 120,
      sessionSweepIntervalMs: 60_000,
      metricsLogIntervalMs: 0,
    });
    const baseUrl = `http://127.0.0.1:${srv.port}`;

    try {
      const s1 = await initializeSession(baseUrl);
      const s2 = await initializeSession(baseUrl);
      assert.equal(s1.status, 200);
      assert.equal(s2.status, 200);
      assert.ok(s1.sessionId && s2.sessionId);

      // 3rd session immediately hits capacity limit
      const s3Blocked = await initializeSession(baseUrl);
      assert.equal(s3Blocked.status, 503);
      assert.ok(s3Blocked.headers.get('retry-after'));
      assert.equal(srv.getStats().sessionsRejected, 1);

      // Existing sessions remain usable
      const existingCheck = await listTools(baseUrl, s1.sessionId);
      assert.equal(existingCheck.status, 200);

      // After idle TTL passes, admission sweeps expired sessions and admits a new one
      await sleep(150);
      const s3Allowed = await initializeSession(baseUrl);
      assert.equal(s3Allowed.status, 200);
      assert.ok(s3Allowed.sessionId);
      assert.equal(srv.getStats().activeSessions, 1);
      assert.equal(srv.getStats().sessionsExpired, 2);
    } finally {
      await srv.close();
    }
  });

  it('emits aggregate telemetry without session IDs or PATs and keeps /mcp/health minimal', async () => {
    const snapshots: McpRuntimeStats[] = [];
    const srv = await startMcpHttpServer({
      host: '127.0.0.1',
      port: 0,
      coreUrl,
      metricsLogIntervalMs: 40,
      onMetricsLog: (stats) => snapshots.push(stats),
    });
    const baseUrl = `http://127.0.0.1:${srv.port}`;
    const fakePat = 'ng_pat_sensitive_test_token_value_999';

    try {
      const healthRes = await fetch(`${baseUrl}/mcp/health`);
      assert.equal(healthRes.status, 200);
      assert.deepEqual(await healthRes.json(), { ok: true });

      const init = await initializeSession(baseUrl, { authorization: `Bearer ${fakePat}` });
      assert.equal(init.status, 200);
      assert.ok(init.sessionId);

      await sleep(90);
      assert.ok(snapshots.length >= 1, 'expected at least one aggregate telemetry snapshot');
      const serialized = JSON.stringify(snapshots);
      assert.ok(!serialized.includes(init.sessionId), 'telemetry must not contain session IDs');
      assert.ok(!serialized.includes(fakePat), 'telemetry must not contain PATs');
      assert.equal(snapshots[snapshots.length - 1]?.activeSessions, 1);

      await deleteSession(baseUrl, init.sessionId);
    } finally {
      await srv.close();
    }
  });

  it('bounds sessions across repeated connect/list/DELETE churn and serves cached catalog', async () => {
    const srv = await startMcpHttpServer({
      host: '127.0.0.1',
      port: 0,
      coreUrl,
      metricsLogIntervalMs: 0,
    });
    const baseUrl = `http://127.0.0.1:${srv.port}`;

    try {
      for (let i = 0; i < 30; i += 1) {
        const init = await initializeSession(baseUrl);
        assert.equal(init.status, 200);
        assert.ok(init.sessionId);
        const tools = await listTools(baseUrl, init.sessionId);
        assert.equal(tools.status, 200);
        const del = await deleteSession(baseUrl, init.sessionId);
        assert.equal(del.status, 200);
      }

      const stats = srv.getStats();
      assert.equal(stats.activeSessions, 0);
      assert.equal(stats.sessionsCreated, 30);
      assert.equal(stats.sessionsClosed, 30);

      for (let i = 0; i < 5; i += 1) {
        const catalogRes = await fetch(`${baseUrl}/tools.json`);
        assert.equal(catalogRes.status, 200);
        const body = (await catalogRes.json()) as { toolCount: number };
        assert.ok(body.toolCount >= 60);
      }
    } finally {
      await srv.close();
    }
  });
});
