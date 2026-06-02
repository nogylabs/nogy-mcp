# nogira-mcp

MCP protocol adapter for NoGira (**NG-704**).

## What this is

`nogira-mcp` exposes a **remote MCP endpoint** (Streamable HTTP) and forwards requests to NoGira core’s dedicated AI-shaped contract at **`/api/mcp/*`** (**NG-705**).

**Auth is PAT passthrough:** MCP clients send `Authorization: Bearer <ng_pat_*>` and `nogira-mcp` forwards the header unchanged. All validation + RBAC remain in `nogira-core`.

## Configuration

Environment variables:

```text
NOGIRA_CORE_URL
MCP_TRANSPORT=stdio|sse|http
MCP_HOST=0.0.0.0
MCP_PORT=3100
LOG_LEVEL=info
```

## MCP endpoint (HTTP / hosted-first)

- Streamable HTTP endpoint: `GET/POST/DELETE /mcp`
- Health endpoints:
  - `GET /health`
  - `GET /ready` (checks core reachability)

## Tools (MVP1)

- `searchEverything`
- `getWikiPage`
- `updateWikiPage`
- `getActivity`
- `updateActivity`

## Health (HTTP/SSE)

When `MCP_TRANSPORT` is `http` or `sse`:

- `GET /health` — liveness
- `GET /ready` — readiness (checks core reachability)

## Docs

- `docs/user-setup.md`
- `docs/security.md`
- `docs/examples/cursor-mcp.json`

## Notes

- This repo is **Node/TypeScript only** (no UI).
- PATs are forwarded to core; validation and RBAC live in `nogira-core` (**NG-703** / **NG-705**).

