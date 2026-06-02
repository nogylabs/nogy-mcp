import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

type CoreClient = { coreUrl: string };

function getHeaderValue(raw: string | string[] | undefined): string | undefined {
  if (raw === undefined) return undefined;
  return Array.isArray(raw) ? raw[0] : raw;
}

async function coreFetchJson<T>(
  client: CoreClient,
  path: string,
  init: RequestInit | undefined,
  authHeader: string | undefined,
): Promise<T> {
  const url = new URL(path, client.coreUrl).toString();
  const headers: Record<string, string> = {
    ...(init?.headers ? (init.headers as any) : {}),
  };
  if (authHeader) headers.authorization = authHeader;

  const res = await fetch(url, { ...init, headers });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`core ${res.status}: ${JSON.stringify(json).slice(0, 200)}`);
  }
  return json as T;
}

export function createNogiraMcpServer() {
  const server = new McpServer(
    { name: 'nogira-mcp', version: '0.1.0' },
    { instructions: 'NoGira MCP adapter. Tools call /api/mcp/* in nogira-core.' },
  );

  const client: CoreClient = { coreUrl: process.env.NOGIRA_CORE_URL || '' };

  server.registerTool(
    'searchEverything',
    {
      description: 'Search activities + wiki (title + short summary).',
      inputSchema: z.object({
        q: z.string().min(2),
        workspaceId: z.string().uuid().optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
    },
    async ({ q, limit }, extra) => {
      const authHeader = getHeaderValue(extra.requestInfo?.headers?.authorization);
      const result = await coreFetchJson<any>(
        client,
        `/api/mcp/search?q=${encodeURIComponent(q)}&limit=${limit ?? 20}`,
        undefined,
        authHeader,
      );
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  server.registerTool(
    'getWikiPage',
    {
      description: 'Fetch a wiki page by id (full markdown).',
      inputSchema: z.object({ pageId: z.string().uuid() }),
    },
    async ({ pageId }, extra) => {
      const authHeader = getHeaderValue(extra.requestInfo?.headers?.authorization);
      const result = await coreFetchJson<any>(client, `/api/mcp/wiki/pages/${pageId}`, undefined, authHeader);
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'updateWikiPage',
    {
      description: 'Replace full wiki body (optional optimistic concurrency).',
      inputSchema: z.object({
        pageId: z.string().uuid(),
        body: z.string().min(1),
        expectedUpdatedAt: z.string().optional(),
      }),
    },
    async ({ pageId, body, expectedUpdatedAt }, extra) => {
      const authHeader = getHeaderValue(extra.requestInfo?.headers?.authorization);
      const result = await coreFetchJson<any>(
        client,
        `/api/mcp/wiki/pages/${pageId}`,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ body, expectedUpdatedAt }),
        },
        authHeader,
      );
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'getActivity',
    {
      description: 'Fetch an activity by id (full details).',
      inputSchema: z.object({ id: z.string().uuid() }),
    },
    async ({ id }, extra) => {
      const authHeader = getHeaderValue(extra.requestInfo?.headers?.authorization);
      const result = await coreFetchJson<any>(client, `/api/mcp/activities/${id}`, undefined, authHeader);
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'updateActivity',
    {
      description: 'Update activity fields (UI-parity patch).',
      inputSchema: z.object({
        id: z.string().uuid(),
        patch: z.record(z.any()),
      }),
    },
    async ({ id, patch }, extra) => {
      const authHeader = getHeaderValue(extra.requestInfo?.headers?.authorization);
      const result = await coreFetchJson<any>(
        client,
        `/api/mcp/activities/${id}`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ patch }),
        },
        authHeader,
      );
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  return server;
}

export async function startMcpStdioServer() {
  const server = createNogiraMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

