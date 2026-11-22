/**
 * NGDEV-485 — MCP time-tracking adapters over existing product REST only.
 * No /api/mcp/* time facades; no timer/session confirm tools.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

export const MAX_DAYS_PER_LOG_CALL = 31;
export const MAX_ITEMS_PER_BULK_CALL = 50;
export const MAX_BULK_CONCURRENCY = 4;

type CoreClient = { coreUrl: string };

type AuthExtra = (extra: any) => { authHeader: string | undefined };

const daySchema = z.object({
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  minutes: z.number().int().min(1).max(1440),
  startMinute: z.number().int().min(0).max(1439).nullable().optional(),
});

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

export function assertDaysLimit(days: unknown[]): void {
  if (days.length > MAX_DAYS_PER_LOG_CALL) {
    throw new Error(
      `days length ${days.length} exceeds MCP limit of ${MAX_DAYS_PER_LOG_CALL} (single-activity logActivityTime)`,
    );
  }
}

export function assertBulkItemsLimit(items: unknown[]): void {
  if (items.length > MAX_ITEMS_PER_BULK_CALL) {
    throw new Error(
      `bulk items length ${items.length} exceeds MCP limit of ${MAX_ITEMS_PER_BULK_CALL}`,
    );
  }
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

export function registerTimeOpsTools(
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
    'listActivityWorklogs',
    'List manual/confirmed worklogs for an activity (GET /api/activities/:id/worklogs). Paginated via cursor.',
    z.object({
      activityId: z.string().uuid(),
      limit: z.number().int().min(1).max(50).optional(),
      cursor: z.string().optional(),
    }),
    async ({ activityId, limit, cursor }, authHeader) => {
      const qs = new URLSearchParams();
      if (limit != null) qs.set('limit', String(limit));
      if (cursor) qs.set('cursor', cursor);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return coreFetchJson(client, `/api/activities/${activityId}/worklogs${suffix}`, undefined, authHeader);
    },
  );

  register(
    'logActivityTime',
    'Create manual worklog day(s) on one activity (POST /api/activities/:id/worklogs). Max 31 days per call. Optional authorUserId only when REST allows on-behalf logging.',
    z.object({
      activityId: z.string().uuid(),
      days: z.array(daySchema).min(1).max(MAX_DAYS_PER_LOG_CALL),
      description: z.string().nullable().optional(),
      authorUserId: z.string().uuid().optional(),
    }),
    async ({ activityId, days, description, authorUserId }, authHeader) => {
      assertDaysLimit(days);
      const body: Record<string, unknown> = { days };
      if (description !== undefined) body.description = description;
      if (authorUserId) body.authorUserId = authorUserId;
      return coreFetchJson(
        client,
        `/api/activities/${activityId}/worklogs`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
        authHeader,
      );
    },
  );

  register(
    'updateActivityWorklog',
    'Update an authorized worklog (PATCH …/worklogs/:entryId). Requires version; 409 on conflict.',
    z.object({
      activityId: z.string().uuid(),
      entryId: z.string().uuid(),
      version: z.number().int(),
      minutes: z.number().int().min(1).max(1440).optional(),
      description: z.string().nullable().optional(),
      startMinute: z.number().int().min(0).max(1439).nullable().optional(),
    }),
    async ({ activityId, entryId, version, minutes, description, startMinute }, authHeader) => {
      const body: Record<string, unknown> = { version };
      if (minutes !== undefined) body.minutes = minutes;
      if (description !== undefined) body.description = description;
      if (startMinute !== undefined) body.startMinute = startMinute;
      return coreFetchJson(
        client,
        `/api/activities/${activityId}/worklogs/${entryId}`,
        { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
        authHeader,
      );
    },
  );

  register(
    'deleteActivityWorklog',
    'Soft-delete an authorized worklog (DELETE …/worklogs/:entryId). Requires version; destructive — confirm with the user first.',
    z.object({
      activityId: z.string().uuid(),
      entryId: z.string().uuid(),
      version: z.number().int(),
    }),
    async ({ activityId, entryId, version }, authHeader) =>
      coreFetchJson(
        client,
        `/api/activities/${activityId}/worklogs/${entryId}`,
        {
          method: 'DELETE',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ version }),
        },
        authHeader,
      ),
  );

  register(
    'bulkLogActivityTime',
    `Log time across multiple activities by orchestrating POST /api/activities/:id/worklogs. Max ${MAX_ITEMS_PER_BULK_CALL} items; each item max ${MAX_DAYS_PER_LOG_CALL} days. Per-item results; not atomic; never blind-retry successful creates. Duplicates are allowed by REST.`,
    z.object({
      items: z
        .array(
          z.object({
            activityId: z.string().uuid(),
            days: z.array(daySchema).min(1).max(MAX_DAYS_PER_LOG_CALL),
            description: z.string().nullable().optional(),
            authorUserId: z.string().uuid().optional(),
          }),
        )
        .min(1)
        .max(MAX_ITEMS_PER_BULK_CALL),
      previewOnly: z.boolean().optional(),
    }),
    async ({ items, previewOnly }, authHeader) => {
      type BulkItem = {
        activityId: string;
        days: Array<{ workDate: string; minutes: number; startMinute?: number | null }>;
        description?: string | null;
        authorUserId?: string;
      };
      const bulkItems = items as BulkItem[];
      assertBulkItemsLimit(bulkItems);
      for (const item of bulkItems) assertDaysLimit(item.days);

      if (previewOnly) {
        return {
          preview: true,
          itemCount: bulkItems.length,
          totalMinutes: bulkItems.reduce(
            (sum: number, it: BulkItem) =>
              sum + it.days.reduce((s: number, d: { minutes: number }) => s + d.minutes, 0),
            0,
          ),
          items: bulkItems.map((it: BulkItem) => ({
            activityId: it.activityId,
            dayCount: it.days.length,
            minutes: it.days.reduce((s: number, d: { minutes: number }) => s + d.minutes, 0),
            authorUserId: it.authorUserId ?? null,
            note: 'REST allows duplicate workDate rows; preview does not guarantee uniqueness.',
          })),
        };
      }

      const results = await mapPool(bulkItems, MAX_BULK_CONCURRENCY, async (item: BulkItem) => {
        try {
          const body: Record<string, unknown> = { days: item.days };
          if (item.description !== undefined) body.description = item.description;
          if (item.authorUserId) body.authorUserId = item.authorUserId;
          const data = await coreFetchJson(
            client,
            `/api/activities/${item.activityId}/worklogs`,
            {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(body),
            },
            authHeader,
          );
          return { activityId: item.activityId, ok: true as const, data };
        } catch (e: any) {
          return {
            activityId: item.activityId,
            ok: false as const,
            error: String(e?.message || e),
          };
        }
      });

      return {
        preview: false,
        itemCount: bulkItems.length,
        successCount: results.filter((r) => r.ok).length,
        failureCount: results.filter((r) => !r.ok).length,
        results,
        note: 'Partial completion possible. Do not retry successful creates blindly.',
      };
    },
  );

  register(
    'getMyTime',
    'Personal My Time calendar/table for the PAT owner (GET /api/activities/my-time). from/to required YYYY-MM-DD. Day/week/month rollups beyond dayTotals/periodTotalMinutes are computed by the MCP client from this payload — not a separate report API.',
    z.object({
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      workspaceId: z.string().uuid().optional(),
    }),
    async ({ from, to, workspaceId }, authHeader) => {
      const qs = new URLSearchParams({ from, to });
      if (workspaceId) qs.set('workspaceId', workspaceId);
      return coreFetchJson(client, `/api/activities/my-time?${qs.toString()}`, undefined, authHeader);
    },
  );

  register(
    'getActivityTimeSummary',
    'Activity estimate and spent rollups (GET /api/activities/:id/time-summary). Use REST totalSpentMinutes/directMinutes/childrenMinutes — do not double-count ancestors.',
    z.object({ activityId: z.string().uuid() }),
    async ({ activityId }, authHeader) =>
      coreFetchJson(client, `/api/activities/${activityId}/time-summary`, undefined, authHeader),
  );

  register(
    'getActivityPendingTimeSuggestions',
    'Read-only pending automatic time suggestions (GET …/sessions/pending-suggestions). Does not confirm sessions — confirmation remains UI/REST-only.',
    z.object({ activityId: z.string().uuid() }),
    async ({ activityId }, authHeader) =>
      coreFetchJson(
        client,
        `/api/activities/${activityId}/sessions/pending-suggestions`,
        undefined,
        authHeader,
      ),
  );

  register(
    'getWorkspaceEstimationDefaults',
    'Read workspace estimation/tracking defaults (GET /api/workspaces/:id/estimation-defaults).',
    z.object({ workspaceId: z.string().uuid() }),
    async ({ workspaceId }, authHeader) =>
      coreFetchJson(
        client,
        `/api/workspaces/${workspaceId}/estimation-defaults`,
        undefined,
        authHeader,
      ),
  );

  register(
    'getSystemWorkingCalendar',
    'Read system working calendar (GET /api/system/settings/working-calendar). Admin-gated by REST — members receive 403.',
    z.object({}),
    async (_args, authHeader) =>
      coreFetchJson(client, '/api/system/settings/working-calendar', undefined, authHeader),
  );
}
