import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type { RequestInfo } from '@modelcontextprotocol/sdk/types.js';
import { resolveAuthHeader } from '../auth/resolve-auth-header.js';

export type McpToolAuthContext = {
  authHeader: string | undefined;
};

export function mcpToolAuthContext(requestInfo: RequestInfo | undefined): McpToolAuthContext {
  return { authHeader: resolveAuthHeader(requestInfo) };
}

export function authContextFromExtra(
  extra: { authInfo?: AuthInfo; requestInfo?: RequestInfo } | undefined,
): McpToolAuthContext {
  if (extra?.authInfo?.token) return { authHeader: `Bearer ${extra.authInfo.token}` };
  return mcpToolAuthContext(extra?.requestInfo);
}
