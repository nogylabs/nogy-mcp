## NoGira MCP — User setup (local + hosted)

This document is for NoGira engineers/operators validating MCP end-to-end.

> **NG-716:** URL `?pat=` is a temporary bridge for headerless clients (ChatGPT). Prefer header auth when supported.

### What you need

- A running NoGira stack (UI + core + mcp).
- A **Personal Access Token** (PAT) starting with `ng_pat_`.

### Create a PAT

1. Open NoGira UI: `http://localhost:3003`
2. Go to **Account → Personal Access Tokens**
3. Create a token and copy it (you can revoke it later)

### Deployment URL patterns

| Variable | Meaning |
|----------|---------|
| `<tenant>` | Customer / environment identifier |
| `<domain>` | DNS root (e.g. `nogira.io`, `nogira.eu`) |
| `<mcp-host>` | Operator MCP hostname (self-hosted) |

| Service | Pattern |
|---------|---------|
| UI | `https://<tenant>.<domain>` |
| API | `https://<tenant>.api.<domain>` |
| MCP | `https://<tenant>.mcp.<domain>/mcp` |

| Model | Headerless MCP URL |
|-------|-------------------|
| Local | `http://localhost:3100/mcp?pat=<ng_pat_*>` |
| NoGira deployment | `https://<tenant>.mcp.<domain>/mcp?pat=<ng_pat_*>` |
| Customer self-hosted | `https://<mcp-host>/mcp?pat=<ng_pat_*>` |

Valid `<mcp-host>` examples: `acme.mcp.nogira.eu`, `uat.mcp.nogira.io`, `mcp.company.com`, `acme.mcp.company.com`.

### Connect from Cursor (header auth — preferred)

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

See `docs/examples/cursor-mcp.json`.

### Connect from ChatGPT (URL `?pat=` — headerless)

```json
{
  "mcpServers": {
    "nogira": {
      "transport": "streamable_http",
      "url": "https://<tenant>.mcp.<domain>/mcp?pat=<PASTE_PAT>"
    }
  }
}
```

See `docs/examples/chatgpt-mcp-url.json`.

### CLI smoke test (recommended)

**Header mode:**

```bash
cd nogira-mcp
MCP_AUTHORIZATION="Bearer <PASTE_PAT>" node dist/smoke/smoke-http.js
```

**URL `?pat=` mode:**

```bash
cd nogira-mcp
MCP_PAT="<PASTE_PAT>" node dist/smoke/smoke-http.js
```

Expected output:

- tool list includes: `searchEverything`, `getWikiPage`, `updateWikiPage`, `getActivity`, `updateActivity`
- a `searchEverything` result with `success: true`
