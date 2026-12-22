import {attachments,createWithAttachments} from './create-attachments.js';
import {uploadMultipart} from './activity-attachment-tools.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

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
    throw new Error(`core ${res.status}: ${JSON.stringify(json).slice(0, 400)}`);
  }
  return json as T;
}

function textResult(result: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
}

export function registerActivityOpsTools(
  server: McpServer,
  client: CoreClient,
  authHeaderFromExtra: (extra: any) => { authHeader: string | undefined },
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
    'listWorkspaces',
    'List workspaces visible to the PAT owner (same as /home/workspaces).',
    z.object({}),
    async (_args, authHeader) => coreFetchJson(client, '/api/mcp/workspaces', undefined, authHeader),
  );

  register(
    'getWorkspaceSummary',
    'Permission-filtered workspace context for safe activity creation and field validation. availableFields includes the field scheme, screen fields, and published or disabled form fields, with option id and label.',
    z.object({ workspaceId: z.string().uuid() }),
    async ({ workspaceId }, authHeader) =>
      coreFetchJson(client, `/api/mcp/workspaces/${workspaceId}/summary`, undefined, authHeader),
  );

  register(
    'getWorkspaceHierarchySchema',
    'Hierarchy rules for createActivity and changeActivityParent.',
    z.object({ workspaceId: z.string().uuid() }),
    async ({ workspaceId }, authHeader) =>
      coreFetchJson(client, `/api/mcp/workspaces/${workspaceId}/hierarchy-schema`, undefined, authHeader),
  );

  register(
    'getActivityChildren',
    'Compact child activities under a parent (default depth 1).',
    z.object({
      activityId: z.string().uuid(),
      depth: z.number().int().min(1).max(5).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    async ({ activityId, depth, limit }, authHeader) => {
      const qs = new URLSearchParams();
      if (depth != null) qs.set('depth', String(depth));
      if (limit != null) qs.set('limit', String(limit));
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return coreFetchJson(client, `/api/mcp/activities/${activityId}/children${suffix}`, undefined, authHeader);
    },
  );

  register(
    'createActivity',
    'Create a root or child activity using activityTypeKey with optional idempotent external metadata. Optionally attach up to 20 files after creation. Check each outcome and retry only missing files.',
    z.object({
      workspaceId: z.string().uuid(),
      activityTypeKey: z.string().min(1),
      summary: z.string().min(1),
      description: z.string().optional(),
      parentId: z.string().uuid().optional(),
      fields: z.record(z.any()).optional(),
      externalSource: z.string().optional(),
      externalRequestId: z.string().optional(),
      attachments,
    }),
    async ({attachments:files,...body},authHeader) => createWithAttachments('activity',files,
      ()=>coreFetchJson(client,'/api/mcp/activities',{
        method:'POST', headers:{'content-type':'application/json'},body:JSON.stringify(body)
      },authHeader),
      (activityId,file)=>uploadMultipart({client,authHeader,activityId,...file})),

  );

  register(
    'updateActivityDescription',
    'Update only the activity description.',
    z.object({ activityId: z.string().uuid(), description: z.string() }),
    async ({ activityId, description }, authHeader) =>
      coreFetchJson(
        client,
        `/api/mcp/activities/${activityId}/description`,
        { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ description }) },
        authHeader,
      ),
  );

  register(
    'updateActivityFields',
    'Update safe editable fields only (no status/parent/type/external metadata).',
    z.object({ activityId: z.string().uuid(), fields: z.record(z.any()) }),
    async ({ activityId, fields }, authHeader) =>
      coreFetchJson(
        client,
        `/api/mcp/activities/${activityId}/fields`,
        { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fields }) },
        authHeader,
      ),
  );

  register(
    'changeActivityParent',
    'Move activity under a new parent or to root (null newParentId).',
    z.object({
      activityId: z.string().uuid(),
      newParentId: z.string().uuid().nullable().optional(),
    }),
    async ({ activityId, newParentId }, authHeader) =>
      coreFetchJson(
        client,
        `/api/mcp/activities/${activityId}/parent`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ newParentId: newParentId ?? null }),
        },
        authHeader,
      ),
  );

  register(
    'listActivityTransitions',
    'List allowed workflow transitions for the current activity state.',
    z.object({ activityId: z.string().uuid() }),
    async ({ activityId }, authHeader) =>
      coreFetchJson(client, `/api/mcp/activities/${activityId}/transitions`, undefined, authHeader),
  );

  register(
    'transitionActivity',
    'Apply a workflow transition by transitionKey (from listActivityTransitions). Prefer this for in-workspace status-only changes; use moveActivitiesToWorkspace to change workspace and/or activity type.',
    z.object({ activityId: z.string().uuid(), transitionKey: z.string().min(1) }),
    async ({ activityId, transitionKey }, authHeader) =>
      coreFetchJson(
        client,
        `/api/mcp/activities/${activityId}/transitions`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ transitionKey }),
        },
        authHeader,
      ),
  );

  register(
    'listMoveTargetWorkspaces',
    'List workspaces the PAT can move activities into (CREATE_ACTIVITIES). Same-workspace remap is also allowed via moveActivitiesToWorkspace.',
    z.object({}),
    async (_args, authHeader) =>
      coreFetchJson(client, '/api/mcp/activities/move-targets', undefined, authHeader),
  );

  register(
    'listMoveDestinationStatuses',
    'List workflow statuses for a destination activityTypeKey in a target workspace (for moveActivitiesToWorkspace). Use getWorkspaceSummary for available activityTypes.',
    z.object({
      targetWorkspaceId: z.string().uuid(),
      activityTypeKey: z.string().min(1),
    }),
    async ({ targetWorkspaceId, activityTypeKey }, authHeader) => {
      const qs = new URLSearchParams({ activityTypeKey });
      return coreFetchJson(
        client,
        `/api/mcp/workspaces/${targetWorkspaceId}/move-destination-statuses?${qs.toString()}`,
        undefined,
        authHeader,
      );
    },
  );

  register(
    'moveActivitiesToWorkspace',
    'Move or remap one or more activities to a target workspace with a shared activityTypeKey and statusKey. Same-workspace keeps the activity key; cross-workspace allocates a new key. For status-only in the current workspace prefer transitionActivity.',
    z.object({
      activityIds: z.array(z.string().uuid()).min(1),
      targetWorkspaceId: z.string().uuid(),
      activityTypeKey: z.string().min(1),
      statusKey: z.string().min(1),
    }),
    async (body, authHeader) =>
      coreFetchJson(
        client,
        '/api/mcp/activities/move-to-workspace',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
        authHeader,
      ),
  );

  register(
    'addActivityComment',
    'Add a flat comment to an activity.',
    z.object({ activityId: z.string().uuid(), body: z.string().min(1) }),
    async ({ activityId, body }, authHeader) =>
      coreFetchJson(
        client,
        `/api/mcp/activities/${activityId}/comments`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ body }) },
        authHeader,
      ),
  );

  register(
    'listActivityComments',
    'List activity comments (newest first).',
    z.object({ activityId: z.string().uuid(), limit: z.number().int().min(1).max(50).optional() }),
    async ({ activityId, limit }, authHeader) => {
      const qs = limit != null ? `?limit=${limit}` : '';
      return coreFetchJson(client, `/api/mcp/activities/${activityId}/comments${qs}`, undefined, authHeader);
    },
  );

  register(
    'getLastActivityComment',
    'Get the newest visible activity comment.',
    z.object({ activityId: z.string().uuid() }),
    async ({ activityId }, authHeader) =>
      coreFetchJson(client, `/api/mcp/activities/${activityId}/comments/last`, undefined, authHeader),
  );

  register(
    'addWikiComment',
    'Add a flat comment to a wiki page.',
    z.object({ pageId: z.string().uuid(), body: z.string().min(1) }),
    async ({ pageId, body }, authHeader) =>
      coreFetchJson(
        client,
        `/api/mcp/wiki/pages/${pageId}/comments`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ body }) },
        authHeader,
      ),
  );

  register(
    'listWikiComments',
    'List wiki page comments (newest first).',
    z.object({ pageId: z.string().uuid(), limit: z.number().int().min(1).max(50).optional() }),
    async ({ pageId, limit }, authHeader) => {
      const qs = limit != null ? `?limit=${limit}` : '';
      return coreFetchJson(client, `/api/mcp/wiki/pages/${pageId}/comments${qs}`, undefined, authHeader);
    },
  );

  register(
    'getLastWikiComment',
    'Get the newest visible wiki comment.',
    z.object({ pageId: z.string().uuid() }),
    async ({ pageId }, authHeader) =>
      coreFetchJson(client, `/api/mcp/wiki/pages/${pageId}/comments/last`, undefined, authHeader),
  );

  register(
    'linkActivityToActivity',
    'Link two activities (relationType: relates_to | blocks | blocked_by).',
    z.object({
      sourceActivityId: z.string().uuid(),
      targetActivityId: z.string().uuid(),
      relationType: z.enum(['relates_to', 'blocks', 'blocked_by']),
    }),
    async ({ sourceActivityId, targetActivityId, relationType }, authHeader) =>
      coreFetchJson(
        client,
        `/api/mcp/activities/${sourceActivityId}/links/activity`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ targetActivityId, relationType }),
        },
        authHeader,
      ),
  );

  register(
    'linkActivityToWikiPage',
    'Link an activity to a wiki page (relationType: documents | reference | specification | design).',
    z.object({
      activityId: z.string().uuid(),
      pageId: z.string().uuid(),
      relationType: z.string().optional(),
    }),
    async ({ activityId, pageId, relationType }, authHeader) =>
      coreFetchJson(
        client,
        `/api/mcp/activities/${activityId}/links/wiki`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ pageId, relationType: relationType ?? 'documents' }),
        },
        authHeader,
      ),
  );

  register(
    'listActivityLinks',
    'List activity relations with explicit direction.',
    z.object({ activityId: z.string().uuid() }),
    async ({ activityId }, authHeader) =>
      coreFetchJson(client, `/api/mcp/activities/${activityId}/links`, undefined, authHeader),
  );

  register(
    'unlinkActivityRelation',
    'Remove a relation by relationId.',
    z.object({ relationId: z.string().uuid() }),
    async ({ relationId }, authHeader) =>
      coreFetchJson(
        client,
        `/api/mcp/links/${relationId}`,
        { method: 'DELETE', headers: { 'content-type': 'application/json' } },
        authHeader,
      ),
  );

  register(
    'archiveActivity',
    'Soft-archive an activity (reversible).',
    z.object({ activityId: z.string().uuid() }),
    async ({ activityId }, authHeader) =>
      coreFetchJson(
        client,
        `/api/mcp/activities/${activityId}/archive`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
        authHeader,
      ),
  );

  register(
    'restoreActivity',
    'Restore an archived activity.',
    z.object({ activityId: z.string().uuid() }),
    async ({ activityId }, authHeader) =>
      coreFetchJson(
        client,
        `/api/mcp/activities/${activityId}/restore`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
        authHeader,
      ),
  );

  // NGDEV-362-P1: searchable field schema (keys, operators, valueIdentifier).
  register(
    'getActivitySearchSchema',
    'Return searchable activity field keys, operators, valueIdentifier types, and inline option id/label pairs for a workspace. Includes field scheme, screen fields, and published or disabled form fields. activityTypeKey and boardId still fail closed. Call before searchActivities so filters use option ids.',
    z.object({
      workspaceId: z.string().uuid(),
      activityTypeKey: z.string().min(1).optional(),
      boardId: z.string().uuid().optional(),
    }),
    async (body, authHeader) =>
      coreFetchJson(
        client,
        '/api/mcp/activities/search-schema',
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
        authHeader,
      ),
  );

  // NG-724-P9-B / NGDEV-362-P1: search via UI engine + projected fields.
  register(
    'searchActivities',
    'Activity search (same engine as UI). Default fields: id/key/summary/status/activityType. Request labels/priority/assignee/customFields via fields[]. customFields keep value as the stored id or scalar and add fieldKey, fieldName, fieldType, optionLabel, and options. Filters: statusKeys, typeKeys, assigneeIds, reporterIds, parentIds, priorityIds, labels operators, customFields. Prefer getActivitySearchSchema before building filters.',
    z.object({
      workspaceIds: z.array(z.string().uuid()).optional(),
      statusKeys: z.array(z.string().min(1)).optional(),
      typeKeys: z.array(z.string().min(1)).optional(),
      assigneeIds: z.array(z.string().uuid()).optional(),
      reporterIds: z.array(z.string().uuid()).optional(),
      parentIds: z.array(z.string().uuid()).optional(),
      priorityIds: z.array(z.string().uuid()).optional(),
      labels: z
        .object({
          operator: z.enum(['containsAny', 'containsAll', 'containsNone']),
          values: z.array(z.string().min(1)).min(1),
        })
        .optional(),
      customFields: z
        .array(
          z.object({
            fieldId: z.string().uuid().optional(),
            fieldKey: z.string().min(1).optional(),
            values: z.array(z.string().min(1)).min(1),
          }),
        )
        .optional(),
      q: z.string().optional(),
      updatedAfter: z.string().optional(),
      updatedBefore: z.string().optional(),
      cursor: z.string().optional(),
      pageSize: z.number().int().min(1).max(200).optional(),
      fields: z.array(z.string().min(1)).optional(),
    }),
    async (body, authHeader) =>
      coreFetchJson(
        client,
        '/api/mcp/activities/search',
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
        authHeader,
      ),
  );

  // NG-724-P9-B: activity catalog (workspaces/statuses/types/users) for config validation/discovery.
  register(
    'getActivityCatalog',
    'Activity catalog (workspaces, statuses, types, users) scoped to the PAT owner. Used to validate that configured type/status keys exist before polling.',
    z.object({ workspaceIds: z.array(z.string().uuid()).optional() }),
    async ({ workspaceIds }, authHeader) => {
      const qs =
        Array.isArray(workspaceIds) && workspaceIds.length > 0
          ? `?workspaceIds=${encodeURIComponent(workspaceIds.join(','))}`
          : '';
      return coreFetchJson(client, `/api/mcp/catalog${qs}`, undefined, authHeader);
    },
  );
}
