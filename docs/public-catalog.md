# Connect to NoGira MCP

## Endpoints

| Path | Auth | Purpose |
|------|------|---------|
| `GET /` or `GET /mcp.json` | none | Public server metadata + auth requirements |
| `GET /tools.json` | none | Full tool catalog (JSON Schema per tool) |
| `POST/GET /mcp` | PAT | MCP Streamable HTTP protocol (tools/list, tool calls) |
| `GET /mcp/health` | none | Liveness |
| `GET /mcp/ready` | none | Readiness (core reachable) |

Examples:

- Local: `http://localhost:3100/`
- Self-hosted example: `https://mcp.example.com/`

## Authentication

1. Create a **Personal Access Token** in NoGira (Settings).
2. Prefer header: `Authorization: Bearer <ng_pat_…>`.
3. Headerless clients may use `https://…/mcp?pat=<ng_pat_…>` (NG-716). **Never** commit tokens.

## Cursor / client config (example)

```json
{
  "mcpServers": {
    "nogira": {
      "transport": "streamable_http",
      "url": "https://mcp.example.com/mcp",
      "headers": {
        "Authorization": "Bearer <PASTE_PAT>"
      }
    }
  }
}
```

## Regenerating the catalog

Registered tools are the source of truth (`createNogiraMcpServer`).

```bash
cd nogira-mcp
npm run catalog:generate
```

HTTP responses build the same catalog at request time, so a running server stays accurate even before regenerating `public/*.json`.

## Protocol discovery

AI clients that speak MCP should still call **`tools/list`** on `/mcp` after initialize. The public JSON files are for browsers, docs, and CI validation.
