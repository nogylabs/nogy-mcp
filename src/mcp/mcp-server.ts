import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { authContextFromExtra } from './tool-auth-context.js';

type CoreClient = { coreUrl: string };

async function coreFetchJson<T>(
  client: CoreClient,
  path: string,
  init: RequestInit | undefined,
  authHeader: string | undefined,
): Promise<T> {
  const url = new URL(path, client.coreUrl).toString();
  const headers: Record<string, string> = {
    ...(init?.headers ? (init.headers as Record<string, string>) : {}),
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
      const { authHeader } = authContextFromExtra(extra);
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
      const { authHeader } = authContextFromExtra(extra);
      const result = await coreFetchJson<any>(client, `/api/mcp/wiki/pages/${pageId}`, undefined, authHeader);
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'createWikiPage',
    {
      description: 'Create a wiki page in a workspace (optional parent for child pages).',
      inputSchema: z.object({
        workspaceId: z.string().uuid(),
        title: z.string().min(1),
        body: z.string().optional(),
        parentId: z.string().uuid().optional(),
      }),
    },
    async ({ workspaceId, title, body, parentId }, extra) => {
      const { authHeader } = authContextFromExtra(extra);
      const result = await coreFetchJson<any>(
        client,
        '/api/mcp/wiki/pages',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ workspaceId, title, body: body ?? '', parentId }),
        },
        authHeader,
      );
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'changeWikiPageParent',
    {
      description:
        'Change a wiki page parent (reparent). Use Wiki Home page id for root. Preserves children and attachments.',
      inputSchema: z.object({
        pageId: z.string().uuid(),
        newParentId: z.string().uuid(),
        position: z.number().int().min(0).optional(),
      }),
    },
    async ({ pageId, newParentId, position }, extra) => {
      const { authHeader } = authContextFromExtra(extra);
      const result = await coreFetchJson<any>(
        client,
        `/api/mcp/wiki/pages/${pageId}/parent`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ newParentId, position }),
        },
        authHeader,
      );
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
      const { authHeader } = authContextFromExtra(extra);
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
      const { authHeader } = authContextFromExtra(extra);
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
      const { authHeader } = authContextFromExtra(extra);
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
