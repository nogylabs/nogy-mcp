## NoGira MCP — User setup (local + hosted)

This document is for NoGira engineers/operators validating MCP end-to-end.

### What you need

- A running NoGira stack (UI + core + mcp).
- A **Personal Access Token** (PAT) starting with `ng_pat_`.

### Create a PAT

1. Open NoGira UI: `http://localhost:3003`
2. Go to **Account → Personal Access Tokens**
3. Create a token and copy it (you can revoke it later)

### Connect from Cursor (Streamable HTTP)

Add to `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "nogira": {
      "transport": "streamable_http",
      "url": "http://localhost:3100/mcp",
      "headers": {
        "Authorization": "Bearer <PASTE_PAT>"
      }
    }
  }
}
```

Reload Cursor. In chat, ask:

- “List tools from the `nogira` MCP server.”
- “Use `nogira.searchEverything` with q=`work`, limit=5.”

### CLI smoke test (recommended)

```bash
cd nogira-mcp
MCP_AUTHORIZATION="Bearer <PASTE_PAT>" node dist/smoke/smoke-http.js
```

Expected output:

- tool list includes: `searchEverything`, `getWikiPage`, `updateWikiPage`, `getActivity`, `updateActivity`
- a `searchEverything` result with `success: true`

