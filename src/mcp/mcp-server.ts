import {attachments,createWithAttachments} from './create-attachments.js';
import {registerWikiPublication} from './wiki-publication-tools.js';
import {registerDeskSla} from './desk-sla-tools.js';
import {registerDeskRequests} from './desk-request-tools.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { authContextFromExtra } from './tool-auth-context.js';
import { registerActivityOpsTools } from './activity-ops-tools.js';
import { registerActivityAttachmentTools } from './activity-attachment-tools.js';
import { registerTimeOpsTools } from './time-ops-tools.js';
import { registerCatalogueOpsTools } from './catalogue-ops-tools.js';
import { registerWorkspaceCreateTools } from './workspace-create-tools.js';
import { envNogy } from '../config/nogy-env.js';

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

type RegisteredToolDefinition = {
  name: string;
  config: unknown;
  cb: unknown;
};

let cachedToolDefinitions: RegisteredToolDefinition[] | undefined;

function buildToolDefinitions(): RegisteredToolDefinition[] {
  const definitions: RegisteredToolDefinition[] = [];
  const collector = {
    registerTool(name: string, config: unknown, cb: unknown) {
      definitions.push({ name, config, cb });
    },
  } as unknown as McpServer;

  const client: CoreClient = {
    get coreUrl() {
      return envNogy(process.env, 'CORE_URL') || '';
    },
  };

  registerDeskRequests(collector, client, authContextFromExtra);
  registerDeskSla(collector, client, authContextFromExtra);
  registerWikiPublication(collector, client, authContextFromExtra);
  registerActivityOpsTools(collector, client, authContextFromExtra);
  registerActivityAttachmentTools(collector, client, authContextFromExtra);
  registerTimeOpsTools(collector, client, authContextFromExtra);
  registerCatalogueOpsTools(collector, client, authContextFromExtra);
  registerWorkspaceCreateTools(collector, client, authContextFromExtra);

  const server = collector;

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

  const uploadWiki=(pageId:string,file:object,authHeader:string|undefined)=>
    coreFetchJson<any>(client,'/api/mcp/wiki/pages/'+pageId+'/attachments',{
      method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(file)
    },authHeader);

  server.registerTool(
    'createWikiPage',
    {
      description: 'Create a wiki page in a workspace (optional parent for child pages). Optional attachments (up to 20 images, PDFs, text or Markdown) return suggested markup without editing the body. Supply externalSource and externalRequestId together for retries.',
      inputSchema: z.object({
        workspaceId: z.string().uuid(),
        attachments,
        externalSource:z.string().optional(),
        externalRequestId:z.string().optional(),
        title: z.string().min(1),
        body: z.string().optional(),
        parentId: z.string().uuid().optional(),
      }),
    },
    async ({ workspaceId, title, body, parentId, externalSource,externalRequestId,attachments:files }, extra) => {
      const { authHeader } = authContextFromExtra(extra);
      const result = await createWithAttachments('page',files,()=>coreFetchJson<any>(
        client,
        '/api/mcp/wiki/pages',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ workspaceId, title, body: body ?? '', parentId,externalSource,externalRequestId }),
        },
        authHeader,
      ),(pageId,file)=>uploadWiki(pageId,file,authHeader));
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'changeWikiPageParent',
    {
      description:
        'Change a wiki page parent inside its current workspace. Use the Wiki Home page id for root. Does not change workspace. Preserves children and attachments. To move into another workspace, use moveWikiPage.',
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
    'moveWikiPage',
    {
      description:
        'Move a wiki page and its child pages to a parent in the same or another workspace. Calls the product move API. Omit parentPageId or pass null to place the page under Wiki Home in the target workspace. Wiki Home itself cannot be moved.',
      inputSchema: z.object({
        pageId: z.string().uuid(),
        targetWorkspaceId: z.string().uuid(),
        parentPageId: z.string().uuid().nullable().optional(),
      }),
    },
    async ({ pageId, targetWorkspaceId, parentPageId }, extra) => {
      const { authHeader } = authContextFromExtra(extra);
      const result = await coreFetchJson<any>(
        client,
        `/api/wiki/pages/${pageId}/move`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            targetWorkspaceId,
            ...(parentPageId === undefined ? {} : { parentPageId }),
          }),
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

  // NGDEV-362-P4 — title/slug rename without body replace.
  server.registerTool(
    'renameWikiPage',
    {
      description:
        'Rename a wiki page title (and slug). Requires lastKnownVersionNumber for optimistic concurrency. Does not change body.',
      inputSchema: z.object({
        pageId: z.string().uuid(),
        title: z.string().min(1),
        lastKnownVersionNumber: z.number().int().positive(),
      }),
    },
    async ({ pageId, title, lastKnownVersionNumber }, extra) => {
      const { authHeader } = authContextFromExtra(extra);
      const result = await coreFetchJson<any>(
        client,
        `/api/mcp/wiki/pages/${pageId}/rename`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title, lastKnownVersionNumber }),
        },
        authHeader,
      );
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'uploadWikiAttachment',
    {
      description:
        'Upload a file to a wiki page (base64). Returns attachmentId and suggestedMarkup (images) or suggestedLinkMarkup (other files).',
      inputSchema: z.object({
        pageId: z.string().uuid(),
        fileName: z.string().min(1),
        mimeType: z.string().min(1),
        contentBase64: z.string().min(1),
        alt: z.string().optional(),
        width: z.number().int().positive().optional(),
        align: z.enum(['left', 'center', 'right']).optional(),
      }),
    },
    async ({ pageId, fileName, mimeType, contentBase64, alt, width, align }, extra) => {
      const { authHeader } = authContextFromExtra(extra);
      const result=await uploadWiki(pageId,{fileName,mimeType,contentBase64,alt,width,align},authHeader);
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'listWikiPageAttachments',
    {
      description: 'List attachments linked to a wiki page.',
      inputSchema: z.object({ pageId: z.string().uuid() }),
    },
    async ({ pageId }, extra) => {
      const { authHeader } = authContextFromExtra(extra);
      const result = await coreFetchJson<any>(
        client,
        `/api/mcp/wiki/pages/${pageId}/attachments`,
        undefined,
        authHeader,
      );
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'replaceWikiAttachmentContent',
    {
      description: 'Replace file content for an existing wiki attachment (same attachmentId).',
      inputSchema: z.object({
        attachmentId: z.string().uuid(),
        fileName: z.string().optional(),
        mimeType: z.string().min(1),
        contentBase64: z.string().min(1),
      }),
    },
    async ({ attachmentId, fileName, mimeType, contentBase64 }, extra) => {
      const { authHeader } = authContextFromExtra(extra);
      const result = await coreFetchJson<any>(
        client,
        `/api/mcp/wiki/attachments/${attachmentId}/content`,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ fileName, mimeType, contentBase64 }),
        },
        authHeader,
      );
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'deleteWikiAttachment',
    {
      description:
        'Delete a wiki attachment. Default blocks delete when attachment URL is referenced in page markdown.',
      inputSchema: z.object({
        attachmentId: z.string().uuid(),
        deleteIfReferenced: z.boolean().optional(),
      }),
    },
    async ({ attachmentId, deleteIfReferenced }, extra) => {
      const { authHeader } = authContextFromExtra(extra);
      const result = await coreFetchJson<any>(
        client,
        `/api/mcp/wiki/attachments/${attachmentId}`,
        {
          method: 'DELETE',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ deleteIfReferenced: deleteIfReferenced ?? false }),
        },
        authHeader,
      );
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'getActivity',
    {
      description:
        'Fetch an activity by id. fieldValues keep optionId and stored columns, and add fieldKey, fieldName, fieldType, optionLabel, and options (id, key, label) for selects.',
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

  return definitions;
}

function getSharedToolDefinitions(): RegisteredToolDefinition[] {
  if (!cachedToolDefinitions) {
    cachedToolDefinitions = buildToolDefinitions();
  }
  return cachedToolDefinitions;
}

export function createNogyMcpServer() {
  const server = new McpServer(
    { name: 'nogy-mcp', version: '0.1.0' },
    {
      instructions:
        'NoGy MCP adapter. Activity/wiki ops use /api/mcp/* where available; activity attachments, time-tracking, catalogue, and workspace-create tools call product REST.',
    },
  );

  for (const def of getSharedToolDefinitions()) {
    (server.registerTool as (name: string, config: unknown, cb: unknown) => void)(
      def.name,
      def.config,
      def.cb,
    );
  }

  return server;
}

export async function startMcpStdioServer() {
  const server = createNogyMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
