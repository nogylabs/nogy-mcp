import type { RequestInfo } from '@modelcontextprotocol/sdk/types.js';

function getHeaderValue(raw: string | string[] | undefined): string | undefined {
  if (raw === undefined) return undefined;
  return Array.isArray(raw) ? raw[0] : raw;
}

function normalizePatQueryValue(pat: string): string | undefined {
  const trimmed = pat.trim();
  if (!trimmed) return undefined;
  if (/^bearer\s+/i.test(trimmed)) return trimmed;
  return `Bearer ${trimmed}`;
}

/**
 * Resolve Authorization for an MCP HTTP request.
 * Header wins over ?pat= query param (NG-716).
 */
export function resolveAuthHeader(requestInfo: RequestInfo | undefined): string | undefined {
  if (!requestInfo) return undefined;

  const headerAuth =
    getHeaderValue(requestInfo.headers?.authorization) ??
    getHeaderValue((requestInfo.headers as Record<string, string | string[] | undefined>)?.Authorization);

  if (headerAuth) return headerAuth;

  const pat = requestInfo.url?.searchParams.get('pat');
  if (!pat) return undefined;

  return normalizePatQueryValue(pat);
}
