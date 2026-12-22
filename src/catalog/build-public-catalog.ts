import { zodToJsonSchema } from 'zod-to-json-schema';
import type { ZodTypeAny } from 'zod';
import { createNogyMcpServer } from '../mcp/mcp-server.js';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type ToolOperation = 'read' | 'write';
export type ToolCategory =
  | 'workspaces'
  | 'activities'
  | 'wiki'
  | 'search'
  | 'catalog'
  | 'links'
  | 'other';

export type PublicToolEntry = {
  name: string;
  description: string;
  category: ToolCategory;
  operation: ToolOperation;
  inputSchema: Record<string, unknown>;
  required: string[];
  optional: string[];
};

export type PublicToolsCatalog = {
  schemaVersion: 1;
  generatedAt: string;
  toolCount: number;
  tools: PublicToolEntry[];
};

export type PublicMcpMetadata = {
  schemaVersion: 1;
  name: string;
  version: string;
  description: string;
  generatedAt: string;
  transport: {
    type: 'streamable_http';
    endpointPath: '/mcp';
    /** Public base URL when known (no secrets). */
    publicBaseUrlHint?: string;
  };
  authentication: {
    type: 'bearer_pat';
    header: 'Authorization';
    tokenPrefix: 'ng_pat_';
    queryParamBridge: 'pat';
    notes: string[];
  };
  discovery: {
    mcpProtocol: string;
    catalogPaths: string[];
  };
  healthPaths: string[];
  toolCount: number;
  toolsCatalogPath: '/tools.json';
};

export type PublicCatalogBundle = {
  mcp: PublicMcpMetadata;
  tools: PublicToolsCatalog;
};

type RegisteredTool = {
  description?: string;
  inputSchema?: ZodTypeAny | Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
};

const WRITE_NAME_RE =
  /^(setWikiPublication|applyDeskSlaRuleChange|create|update|change|transition|add|link|unlink|attach|detach|archive|restore|upload|replace|delete|rename|move|log|bulkLog)/i;

let cachedPackageVersion: string | undefined;

function packageVersion(): string {
  if (cachedPackageVersion) return cachedPackageVersion;
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const pkgPath = join(here, '..', '..', 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: string };
    cachedPackageVersion = pkg.version || '0.1.0';
    return cachedPackageVersion;
  } catch {
    cachedPackageVersion = '0.1.0';
    return cachedPackageVersion;
  }
}

export function categorizeTool(name: string): ToolCategory {
  if (name === 'searchEverything' || name === 'searchActivities') return 'search';
  if (name === 'getActivityCatalog' || name === 'getActivitySearchSchema') return 'catalog';
  if (
    name.startsWith('listCatalogue') ||
    name.startsWith('getCatalogue') ||
    name.startsWith('createCatalogue') ||
    name.startsWith('updateCatalogue') ||
    name.startsWith('linkCatalogue') ||
    name.startsWith('unlinkCatalogue') ||
    name.startsWith('attachCatalogue') ||
    name.startsWith('detachCatalogue') ||
    name === 'listProductVersions' ||
    name === 'createProductVersion' ||
    name === 'updateProductVersion'
  ) {
    return 'catalog';
  }
  if (
    name === 'listActivityLinks' ||
    name.startsWith('linkActivity') ||
    name.startsWith('unlinkActivity') ||
    name === 'unlinkActivityRelation'
  ) {
    return 'links';
  }
  if (/Wiki/.test(name)) return 'wiki';
  if (/listMove|moveActivities/.test(name)) return 'activities';
  if (/Workspace/.test(name) || name === 'createWorkspace') return 'workspaces';
  if (
    /Activity|Comment|transitionActivity|listActivityTransitions|archiveActivity|restoreActivity|Worklog|MyTime|TimeSummary|PendingTime|EstimationDefaults|WorkingCalendar|bulkLogActivityTime|logActivityTime/.test(
      name,
    )
  ) {
    return 'activities';
  }
  return 'other';
}

export function operationForTool(name: string, tool: RegisteredTool): ToolOperation {
  if (tool.annotations?.readOnlyHint === true) return 'read';
  if (tool.annotations?.destructiveHint === true) return 'write';
  if (WRITE_NAME_RE.test(name)) return 'write';
  return 'read';
}

function zodInputToJsonSchema(input: ZodTypeAny | Record<string, unknown> | undefined): Record<string, unknown> {
  if (!input) {
    return { type: 'object', properties: {}, additionalProperties: false };
  }
  // Already a plain JSON Schema object
  if (typeof (input as any).safeParse !== 'function' && typeof (input as any).parse !== 'function') {
    return input as Record<string, unknown>;
  }
  const schema = zodToJsonSchema(input as ZodTypeAny, {
    $refStrategy: 'none',
    target: 'jsonSchema7',
  }) as Record<string, unknown>;
  // Drop heavy $schema noise for consumers who embed; keep draft-07 if present.
  return schema;
}

function requiredOptionalFromSchema(schema: Record<string, unknown>): {
  required: string[];
  optional: string[];
} {
  const props =
    schema && typeof schema.properties === 'object' && schema.properties
      ? Object.keys(schema.properties as Record<string, unknown>)
      : [];
  const required = Array.isArray(schema.required)
    ? (schema.required as unknown[]).filter((k): k is string => typeof k === 'string')
    : [];
  const reqSet = new Set(required);
  const optional = props.filter((p) => !reqSet.has(p));
  return { required, optional };
}

/** List registered tool names from a live McpServer instance (source of truth). */
export function listRegisteredToolNames(server: ReturnType<typeof createNogyMcpServer>): string[] {
  const tools = (server as any)._registeredTools as Record<string, RegisteredTool> | undefined;
  return Object.keys(tools || {}).sort();
}

let cachedPublicTools: PublicToolEntry[] | undefined;

function getCachedPublicTools(): PublicToolEntry[] {
  if (cachedPublicTools) return cachedPublicTools;

  const server = createNogyMcpServer();
  const registered = (server as any)._registeredTools as Record<string, RegisteredTool>;
  const names = Object.keys(registered || {}).sort();

  cachedPublicTools = names.map((name) => {
    const tool = registered[name] || {};
    const inputSchema = zodInputToJsonSchema(tool.inputSchema);
    const { required, optional } = requiredOptionalFromSchema(inputSchema);
    return {
      name,
      description: typeof tool.description === 'string' ? tool.description : '',
      category: categorizeTool(name),
      operation: operationForTool(name, tool),
      inputSchema,
      required,
      optional,
    };
  });

  return cachedPublicTools;
}

export function buildPublicCatalog(options?: {
  publicBaseUrlHint?: string;
  now?: Date;
}): PublicCatalogBundle {
  const generatedAt = (options?.now ?? new Date()).toISOString();
  const tools = getCachedPublicTools();

  const toolsCatalog: PublicToolsCatalog = {
    schemaVersion: 1,
    generatedAt,
    toolCount: tools.length,
    tools,
  };

  const mcp: PublicMcpMetadata = {
    schemaVersion: 1,
    name: 'nogy-mcp',
    version: packageVersion(),
    description:
      'NoGy MCP adapter (Streamable HTTP). Tools forward to nogy-core /api/mcp/* with PAT auth.',
    generatedAt,
    transport: {
      type: 'streamable_http',
      endpointPath: '/mcp',
      ...(options?.publicBaseUrlHint
        ? { publicBaseUrlHint: options.publicBaseUrlHint.replace(/\/+$/, '') }
        : {}),
    },
    authentication: {
      type: 'bearer_pat',
      header: 'Authorization',
      tokenPrefix: 'ng_pat_',
      queryParamBridge: 'pat',
      notes: [
        'Create a Personal Access Token in NoGy (Settings). Prefer Authorization: Bearer <token>.',
        'Headerless clients may use ?pat=<token> on the /mcp URL (NG-716 bridge). Do not commit tokens.',
        'All authorization and RBAC are enforced by nogy-core — this node only forwards the PAT.',
      ],
    },
    discovery: {
      mcpProtocol: 'Initialize a Streamable HTTP session on /mcp, then use standard MCP tools/list.',
      catalogPaths: ['/', '/mcp.json', '/tools.json'],
    },
    healthPaths: ['/mcp/health', '/mcp/ready'],
    toolCount: tools.length,
    toolsCatalogPath: '/tools.json',
  };

  return { mcp, tools: toolsCatalog };
}
