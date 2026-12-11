## NoGira MCP — Security notes (MVP1)

> **NG-716:** URL `?pat=` auth is a **temporary interoperability bridge** for headerless MCP clients (e.g. ChatGPT). Prefer `Authorization: Bearer` when the client supports it. Future OAuth should replace URL PAT in primary docs without changing MCP tools or core APIs.

### Threat model (simple)

- MCP clients are untrusted by default.
- `nogira-mcp` is an adapter; **`nogira-core` remains the authority** for:
  - PAT validation
  - RBAC/permission checks
  - domain rule enforcement

### Authentication (locked)

**Preferred:** MCP clients send `Authorization: Bearer <ng_pat_*>` on each MCP request.

**Headerless fallback (NG-716):** clients that cannot set headers may use `https://<mcp-host>/mcp?pat=<ng_pat_*>`. Header wins when both are present.

- `nogira-mcp` forwards the resolved `Authorization` value to `nogira-core`.
- `nogira-mcp` stores **no** user PATs (no session exchange, no cache, no DB).

### PAT hygiene

- Treat PATs like passwords.
- Revoke tokens you no longer need.
- Prefer short-lived / task-scoped tokens (when supported by product policy).
- Never paste PATs into issues, PRs, docs, or screenshots.

### Logging

- Do not log `Authorization` headers or `?pat=` values in **`nogira-mcp`** application logs.
- **Reverse proxies** (nginx, Traefik, Caddy, ALB, Cloudflare) must **not log `pat` query values** — configure access-log redaction or omit query strings on MCP routes. Primary leak risk: proxy access logs, not browser history.
- When debugging protocol failures, log only request ids / session ids (transport-level) and high-level error codes.

### Operator checklist (self-hosted / hosted)

- [ ] MCP access logs redact or omit `pat` query parameter
- [ ] `/mcp/health` and `/mcp/ready` documented without `?pat=`
- [ ] Primary docs recommend header auth; URL PAT documented as secondary
