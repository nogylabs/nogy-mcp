## NoGira MCP — Security notes (MVP1)

### Threat model (simple)

- MCP clients are untrusted by default.
- `nogira-mcp` is an adapter; **`nogira-core` remains the authority** for:
  - PAT validation
  - RBAC/permission checks
  - domain rule enforcement

### Authentication (locked)

- MCP clients must send `Authorization: Bearer <ng_pat_*>` on every request.
- `nogira-mcp` forwards the Authorization header unchanged to `nogira-core`.
- `nogira-mcp` stores **no** user PATs (no session exchange, no cache, no DB).

### PAT hygiene

- Treat PATs like passwords.
- Revoke tokens you no longer need.
- Prefer short-lived / task-scoped tokens (when supported by product policy).
- Never paste PATs into issues, PRs, docs, or screenshots.

### Logging

- Do not log Authorization headers.
- When debugging protocol failures, log only request ids / session ids (transport-level) and high-level error codes.

