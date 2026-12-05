/**
 * NG-775-P6 — MCP catalogue adapters over existing /api/catalogue and workspace catalogue REST.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

type CoreClient = { coreUrl: string };
type AuthExtra = (extra: any) => { authHeader: string | undefined };

const kindPluralSchema = z.enum(['products', 'services', 'components']);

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
  if (res.status === 204) {
    return { success: true, status: 204 } as T;
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`core ${res.status}: ${JSON.stringify(json).slice(0, 400)}`);
  }
  return json as T;
}

function textResult(result: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
}

function pluralForKind(kind: 'product' | 'service' | 'component'): string {
  return kind === 'product' ? 'products' : kind === 'service' ? 'services' : 'components';
}

export function registerCatalogueOpsTools(
  server: McpServer,
  client: CoreClient,
  authHeaderFromExtra: AuthExtra,
) {
  const register = (
    name: string,
    description: string,
    inputSchema: z.ZodObject<any>,
    handler: (args: any, authHeader: string | undefined) => Promise<unknown>,
  ) => {
    server.registerTool(name, { description, inputSchema }, async (args, extra) => {
      const { authHeader } = authHeaderFromExtra(extra as any);
      const result = await handler(args, authHeader);
      return textResult(result);
    });
  };

  register(
    'listCatalogueEntities',
    'List catalogue entities by kind (GET /api/catalogue/{products|services|components}).',
    z.object({
      kind: z.enum(['product', 'service', 'component']),
      q: z.string().optional(),
      status: z.enum(['active', 'archived', 'all']).optional(),
      pageSize: z.number().int().min(1).max(100).optional(),
      cursor: z.string().uuid().optional(),
    }),
    async ({ kind, q, status, pageSize, cursor }, authHeader) => {
      const qs = new URLSearchParams();
      if (q) qs.set('q', q);
      if (status) qs.set('status', status);
      if (pageSize != null) qs.set('pageSize', String(pageSize));
      if (cursor) qs.set('cursor', cursor);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return coreFetchJson(client, `/api/catalogue/${pluralForKind(kind)}${suffix}`, undefined, authHeader);
    },
  );

  register(
    'getCatalogueEntity',
    'Get one catalogue entity with relationships and workspace associations.',
    z.object({
      kind: z.enum(['product', 'service', 'component']),
      id: z.string().uuid(),
    }),
    async ({ kind, id }, authHeader) =>
      coreFetchJson(client, `/api/catalogue/${pluralForKind(kind)}/${id}`, undefined, authHeader),
  );

  const createBody = z.object({
    name: z.string().min(1),
    description: z.string().optional(),
    ownerUserId: z.string().uuid().nullable().optional(),
    workspaceIds: z.array(z.string().uuid()).optional(),
  });

  register(
    'createCatalogueProduct',
    'Create a Product (POST /api/catalogue/products). Admin/System Admin. Optional workspaceIds attach on create.',
    createBody,
    async (body, authHeader) =>
      coreFetchJson(client, '/api/catalogue/products', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }, authHeader),
  );

  register(
    'createCatalogueService',
    'Create a Service (POST /api/catalogue/services). Admin/System Admin. Optional workspaceIds attach on create.',
    createBody,
    async (body, authHeader) =>
      coreFetchJson(client, '/api/catalogue/services', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }, authHeader),
  );

  register(
    'createCatalogueComponent',
    'Create a Component (POST /api/catalogue/components). Admin/System Admin. Optional workspaceIds attach on create.',
    createBody,
    async (body, authHeader) =>
      coreFetchJson(client, '/api/catalogue/components', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }, authHeader),
  );

  register(
    'updateCatalogueEntity',
    'Update catalogue entity name/description/owner (PATCH). Type is immutable.',
    z.object({
      kind: z.enum(['product', 'service', 'component']),
      id: z.string().uuid(),
      name: z.string().min(1).optional(),
      description: z.string().optional(),
      ownerUserId: z.string().uuid().nullable().optional(),
    }),
    async ({ kind, id, name, description, ownerUserId }, authHeader) => {
      const body: Record<string, unknown> = {};
      if (name !== undefined) body.name = name;
      if (description !== undefined) body.description = description;
      if (ownerUserId !== undefined) body.ownerUserId = ownerUserId;
      return coreFetchJson(client, `/api/catalogue/${pluralForKind(kind)}/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }, authHeader);
    },
  );

  register(
    'linkCatalogueEntities',
    'Link two catalogue entities (PUT …/relationships/…). Allowed pairs: product↔service, product↔component, service↔component.',
    z.object({
      kind: z.enum(['product', 'service', 'component']),
      id: z.string().uuid(),
      relatedKind: z.enum(['product', 'service', 'component']),
      relatedId: z.string().uuid(),
    }),
    async ({ kind, id, relatedKind, relatedId }, authHeader) =>
      coreFetchJson(
        client,
        `/api/catalogue/${pluralForKind(kind)}/${id}/relationships/${pluralForKind(relatedKind)}/${relatedId}`,
        { method: 'PUT' },
        authHeader,
      ),
  );

  register(
    'unlinkCatalogueEntities',
    'Unlink two catalogue entities (DELETE …/relationships/…).',
    z.object({
      kind: z.enum(['product', 'service', 'component']),
      id: z.string().uuid(),
      relatedKind: z.enum(['product', 'service', 'component']),
      relatedId: z.string().uuid(),
    }),
    async ({ kind, id, relatedKind, relatedId }, authHeader) =>
      coreFetchJson(
        client,
        `/api/catalogue/${pluralForKind(kind)}/${id}/relationships/${pluralForKind(relatedKind)}/${relatedId}`,
        { method: 'DELETE' },
        authHeader,
      ),
  );

  register(
    'attachCatalogueToWorkspace',
    'Attach a Product/Service/Component to a workspace (PUT /api/workspaces/:id/catalogue/…). Requires CONFIGURE_WORKSPACE.',
    z.object({
      workspaceId: z.string().uuid(),
      kind: z.enum(['product', 'service', 'component']),
      entityId: z.string().uuid(),
    }),
    async ({ workspaceId, kind, entityId }, authHeader) =>
      coreFetchJson(
        client,
        `/api/workspaces/${workspaceId}/catalogue/${pluralForKind(kind)}/${entityId}`,
        { method: 'PUT' },
        authHeader,
      ),
  );

  register(
    'detachCatalogueFromWorkspace',
    'Detach a catalogue entity from a workspace (DELETE). Historical activity refs are preserved.',
    z.object({
      workspaceId: z.string().uuid(),
      kind: z.enum(['product', 'service', 'component']),
      entityId: z.string().uuid(),
    }),
    async ({ workspaceId, kind, entityId }, authHeader) =>
      coreFetchJson(
        client,
        `/api/workspaces/${workspaceId}/catalogue/${pluralForKind(kind)}/${entityId}`,
        { method: 'DELETE' },
        authHeader,
      ),
  );

  // Keep kindPluralSchema referenced for future typed helpers / lint
  void kindPluralSchema;
}
