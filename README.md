# nogira-mcp

MCP protocol adapter for NoGira (**NG-704**, **NG-716** URL PAT bridge).

## What this is

`nogira-mcp` exposes a **remote MCP endpoint** (Streamable HTTP) and forwards requests to NoGira core’s dedicated AI-shaped contract at **`/api/mcp/*`** (**NG-705**).

**Auth is PAT passthrough:** clients send `Authorization: Bearer <ng_pat_*>` **or** (headerless) `?pat=<ng_pat_*>` on the MCP URL (**NG-716**). Header wins when both are present. All validation + RBAC remain in `nogira-core`.

## Configuration

Environment variables:

```text
NOGY_CORE_URL
MCP_TRANSPORT=stdio|sse|http
MCP_HOST=0.0.0.0
MCP_PORT=3100
LOG_LEVEL=info
```

## MCP endpoint (HTTP / hosted-first)

- Streamable HTTP endpoint: `/mcp`
- **Public catalog** (no auth — open in a browser):
  - `GET /` or `GET /mcp.json` — server metadata + auth requirements
  - `GET /tools.json` — all registered tools + JSON Schema
- Health endpoints:
  - `GET /mcp/health`
  - `GET /mcp/ready` (checks core reachability)

Regenerate committed snapshots: `npm run catalog:generate` → `public/mcp.json`, `public/tools.json`.

## Tools

The live list is always in `GET /tools.json` (built from registered MCP tools). See `docs/public-catalog.md`.

## Docs

- `docs/public-catalog.md` — how to connect
- `docs/user-setup.md`
- `docs/security.md`
- `docs/examples/cursor-mcp.json`
- `docs/examples/chatgpt-mcp-url.json`

## Tests

```bash
npm test
```

## Notes

- This repo is **Node/TypeScript only** (no UI).
- PATs are forwarded to core; validation and RBAC live in `nogira-core` (**NG-703** / **NG-705**).
- **NG-716** is a temporary bridge for headerless MCP clients; OAuth is the long-term path.
