# nogy-mcp

MCP protocol adapter for NoGy (**NG-704**, **NG-716** URL PAT bridge).

## What this is

`nogy-mcp` exposes a **remote MCP endpoint** (Streamable HTTP) and forwards requests to NoGy core’s dedicated AI-shaped contract at **`/api/mcp/*`** (**NG-705**).

**Auth is PAT passthrough:** clients send `Authorization: Bearer <ng_pat_*>` **or** (headerless) `?pat=<ng_pat_*>` on the MCP URL (**NG-716**). Header wins when both are present. All validation + RBAC remain in `nogy-core`.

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

### Creating an activity or Wiki page with files

`createActivity` and `createWikiPage` accept an optional `attachments` array. Add this property to the usual creation arguments.

```json
{
  "attachments": [
    {"fileName": "check.txt", "mimeType": "text/plain", "contentBase64": "SGVsbG8="}
  ]
}
```

Send raw base64 bytes for up to 20 files within the combined upload limit (15 MiB by default). Wiki accepts JPEG, PNG, GIF, WebP, PDF, plain text and Markdown. Files are linked after creation. Wiki markup is returned for the caller to insert if desired.

Use the same `externalSource` and `externalRequestId` for retries. Replays skip uploads. Check each entry in the response's top-level `attachments` array. For failed, unconfirmed or skipped files, first call `listActivityAttachments` or `listWikiPageAttachments`. Upload only missing files with `uploadActivityAttachment` or `uploadWikiAttachment` using the returned parent ID.

### Staff requests, SLA rules and publication

- `searchDeskRequests` defaults to the next five first-response deadlines. Use `clockState: "ANY"` for general searches. Choose a workspace before specifying a queue. Pass the returned workspace ID, portal ID and public reference to `getDeskRequest`. Keep INTERNAL notes private.
- Before calling `addDeskRequestMessage`, confirm the exact request, audience and text. Use a fresh UUID as the idempotency key for each distinct message.
- `testDeskSlaRules` resolves desk labels and returns available options. Use their IDs in `previewDeskSlaRuleChange`. After approval, repeat the proposal with its base revision and fingerprint in `applyDeskSlaRuleChange`. Review again after any conflict.
- Use `getWikiPublicationStatus` to review the page, audience and branch size. After approval, pass its digest and revision to `setWikiPublication`. Subpages are opt-in. Publication alone does not override the portal access policy.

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
- PATs are forwarded to core; validation and RBAC live in `nogy-core` (**NG-703** / **NG-705**).
- **NG-716** is a temporary bridge for headerless MCP clients; OAuth is the long-term path.

## License

See the [nogy Community License](LICENSE.md). For commercial licensing enquiries, email NogyLabs Ltd at [licensing@nogylabs.com](mailto:licensing@nogylabs.com).
