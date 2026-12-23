/**
 * NG-775-P6 — thin createWorkspace MCP over POST /api/workspaces (same clone path as UI).
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

type CoreClient = { coreUrl: string };
type AuthExtra = (extra: any) => { authHeader: string | undefined };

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
    throw new Error(`core ${res.status}: ${JSON.stringify(json).slice(0, 400)}`);
  }
  return json as T;
}

function textResult(result: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
}

export function registerWorkspaceCreateTools(
  server: McpServer,
  client: CoreClient,
  authHeaderFromExtra: AuthExtra,
) {
  server.registerTool(
    'createWorkspace',
    {
      description:
        'Create a workspace (POST /api/workspaces). Use SERVICE_DESK for Service Desk and DOCUMENTATION for Documentation. Optional parentId (Portfolio). Only PORTFOLIO accepts portfolioTemplate (SAFE_FULL, SAFE_BASIC or WATERFALL). Uses the same defaults as the UI.',
      inputSchema: z.object({
        name: z.string().min(1),
        key: z.string().regex(/^[A-Z0-9]{1,12}$/),
        type: z.enum(['PORTFOLIO', 'DEVELOPMENT', 'CUSTOM', 'OPS', 'BIZ_DEV', 'MARKETING', 'DOCUMENTATION', 'SERVICE_DESK']),
        description: z.string().optional(),
        parentId: z.string().uuid().optional(),
        visibility: z.enum(['OPEN', 'PRIVATE']).optional(),
        portfolioTemplate: z.enum(['SAFE_FULL', 'SAFE_BASIC', 'WATERFALL']).optional(),
        ownerId: z.string().uuid().optional(),
      }),
    },
    async (args, extra) => {
      const { authHeader } = authHeaderFromExtra(extra as any);
      const body: Record<string, unknown> = {
        name: args.name,
        key: args.key,
        type: args.type,
      };
      if (args.description !== undefined) body.description = args.description;
      if (args.parentId) body.parentId = args.parentId;
      if (args.visibility) body.visibility = args.visibility;
      if (args.type === 'PORTFOLIO') {
        body.portfolioTemplate = args.portfolioTemplate || 'SAFE_FULL';
      }
      if (args.ownerId) body.ownerId = args.ownerId;
      const result = await coreFetchJson(client, '/api/workspaces', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }, authHeader);
      return textResult(result);
    },
  );
}
