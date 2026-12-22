import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

type CoreClient = { coreUrl: string };

function textResult(result: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
}

async function coreFetch(
  client: CoreClient,
  path: string,
  init: RequestInit | undefined,
  authHeader: string | undefined,
): Promise<{ ok: boolean; status: number; body: unknown }> {
  const url = new URL(path, client.coreUrl).toString();
  const headers: Record<string, string> = {
    ...(init?.headers ? (init.headers as Record<string, string>) : {}),
  };
  if (authHeader) headers.authorization = authHeader;

  const res = await fetch(url, { ...init, headers });
  if (res.status === 204) {
    return { ok: res.ok, status: res.status, body: { success: true } };
  }
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, body };
}

function decodeBase64(contentBase64: string): Buffer {
  const trimmed = contentBase64.includes(',')
    ? contentBase64.slice(contentBase64.indexOf(',') + 1)
    : contentBase64;
  const buf = Buffer.from(trimmed, 'base64');
  if (!buf.length) {
    throw new Error('contentBase64 decoded to empty buffer');
  }
  return buf;
}

export async function uploadMultipart(params: {
  client: CoreClient;
  activityId: string;
  fileName: string;
  mimeType: string;
  contentBase64: string;
  authHeader: string | undefined;
}): Promise<unknown> {
  const buffer = decodeBase64(params.contentBase64);
  const form = new FormData();
  form.append(
    'file',
    new Blob([new Uint8Array(buffer)], { type: params.mimeType || 'application/octet-stream' }),
    params.fileName,
  );

  const url = new URL(`/api/activities/${params.activityId}/attachments`, params.client.coreUrl).toString();
  const headers: Record<string, string> = {};
  if (params.authHeader) headers.authorization = params.authHeader;

  const res = await fetch(url, { method: 'POST', headers, body: form });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`core ${res.status}: ${JSON.stringify(body).slice(0, 400)}`);
  }
  return body;
}

/** NG-782 — activity attachments via product REST (multipart upload, no new core MCP routes). */
export function registerActivityAttachmentTools(
  server: McpServer,
  client: CoreClient,
  authHeaderFromExtra: (extra: any) => { authHeader: string | undefined },
) {
  server.registerTool(
    'listActivityAttachments',
    {
      description:
        'List file attachments on an activity (product GET /api/activities/:activityId/attachments).',
      inputSchema: z.object({ activityId: z.string().uuid() }),
    },
    async ({ activityId }, extra) => {
      const { authHeader } = authHeaderFromExtra(extra);
      const result = await coreFetch(
        client,
        `/api/activities/${activityId}/attachments`,
        undefined,
        authHeader,
      );
      if (!result.ok) {
        throw new Error(`core ${result.status}: ${JSON.stringify(result.body).slice(0, 400)}`);
      }
      return textResult(result.body);
    },
  );

  server.registerTool(
    'uploadActivityAttachment',
    {
      description:
        'Upload a file to an activity. Accepts base64 and posts multipart to product POST /api/activities/:activityId/attachments (field name file).',
      inputSchema: z.object({
        activityId: z.string().uuid(),
        fileName: z.string().min(1),
        mimeType: z.string().min(1),
        contentBase64: z.string().min(1),
      }),
    },
    async ({ activityId, fileName, mimeType, contentBase64 }, extra) => {
      const { authHeader } = authHeaderFromExtra(extra);
      const body = await uploadMultipart({
        client,
        activityId,
        fileName,
        mimeType,
        contentBase64,
        authHeader,
      });
      return textResult(body);
    },
  );

  server.registerTool(
    'deleteActivityAttachment',
    {
      description:
        'Delete an activity attachment (product DELETE /api/activities/:activityId/attachments/:attachmentId).',
      inputSchema: z.object({
        activityId: z.string().uuid(),
        attachmentId: z.string().uuid(),
      }),
    },
    async ({ activityId, attachmentId }, extra) => {
      const { authHeader } = authHeaderFromExtra(extra);
      const result = await coreFetch(
        client,
        `/api/activities/${activityId}/attachments/${attachmentId}`,
        { method: 'DELETE' },
        authHeader,
      );
      if (!result.ok) {
        throw new Error(`core ${result.status}: ${JSON.stringify(result.body).slice(0, 400)}`);
      }
      return textResult(result.body);
    },
  );

  server.registerTool(
    'replaceActivityAttachment',
    {
      description:
        'Overwrite an activity attachment by deleting the existing file then uploading a new one on the same product attachment endpoints (no separate replace API).',
      inputSchema: z.object({
        activityId: z.string().uuid(),
        attachmentId: z.string().uuid(),
        fileName: z.string().min(1),
        mimeType: z.string().min(1),
        contentBase64: z.string().min(1),
      }),
    },
    async ({ activityId, attachmentId, fileName, mimeType, contentBase64 }, extra) => {
      const { authHeader } = authHeaderFromExtra(extra);
      const deleted = await coreFetch(
        client,
        `/api/activities/${activityId}/attachments/${attachmentId}`,
        { method: 'DELETE' },
        authHeader,
      );
      if (!deleted.ok) {
        throw new Error(`core ${deleted.status}: ${JSON.stringify(deleted.body).slice(0, 400)}`);
      }
      const uploaded = await uploadMultipart({
        client,
        activityId,
        fileName,
        mimeType,
        contentBase64,
        authHeader,
      });
      return textResult({ replaced: true, deletedAttachmentId: attachmentId, attachment: uploaded });
    },
  );
}
