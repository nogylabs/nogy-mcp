import type { RequestInfo } from '@modelcontextprotocol/sdk/types.js';
import { resolveAuthHeader } from '../auth/resolve-auth-header.js';

export type McpToolAuthContext = {
  authHeader: string | undefined;
};

export function mcpToolAuthContext(requestInfo: RequestInfo | undefined): McpToolAuthContext {
  return { authHeader: resolveAuthHeader(requestInfo) };
}

export function authContextFromExtra(extra: { requestInfo?: RequestInfo } | undefined): McpToolAuthContext {
  return mcpToolAuthContext(extra?.requestInfo);
}
