[![Nogy](https://raw.githubusercontent.com/nogylabs/nogy/main/docs/assets/nogy-banner.gif)](https://github.com/nogylabs/nogy)

# Nogy MCP Server

[![Install with Docker Compose](https://img.shields.io/badge/install-Docker_Compose-1672C4?logo=docker&logoColor=white)](https://github.com/nogylabs/nogy#quick-start)
[![TypeScript](https://img.shields.io/badge/language-TypeScript-3178C6?logo=typescript&logoColor=white)](tsconfig.json)
[![nogy Community License](https://img.shields.io/badge/license-nogy_Community-7058A3)](LICENSE.md)
[![Last commit](https://img.shields.io/github/last-commit/nogylabs/nogy-mcp)](https://github.com/nogylabs/nogy-mcp/commits/main/)

This Model Context Protocol (MCP) server connects AI assistants to Nogy. It lets them search activities, update the wiki and log time with the permissions of the connected user.

**[Install Nogy Community Edition with Docker Compose →](https://github.com/nogylabs/nogy#quick-start)**

The [Nogy installer](https://github.com/nogylabs/nogy) runs the prebuilt API, web UI, worker and MCP server with PostgreSQL. No local build is required.

## Build from source

Use Node.js 22 with npm. If you already have a checkout, start with `npm ci` in the repository root.

```bash
git clone https://github.com/nogylabs/nogy-mcp.git
cd nogy-mcp
npm ci
npm run build
```

This compiles the TypeScript server to `dist/index.js`. To run it over HTTP with [Nogy Core](https://github.com/nogylabs/nogy-core) on port 4000, enable `MCP_CORE_ROUTES_ENABLED=true` on Core and start the MCP server.

```bash
NOGY_CORE_URL=http://localhost:4000 MCP_TRANSPORT=http MCP_HOST=127.0.0.1 npm start
```

Connect your client to `http://127.0.0.1:3100/mcp`. See the [client setup guide](docs/user-setup.md).

## Authentication

The server forwards requests to Core at `/api/mcp/*`. Core validates the personal access token and checks permissions. Use `Authorization: Bearer <ng_pat_*>` whenever your client supports headers. For clients without header support, the server also accepts `?pat=<ng_pat_*>`. The header takes precedence.

## Configuration

Set `NOGY_CORE_URL` to the Core base URL. `MCP_TRANSPORT` accepts `stdio` (default), `sse` or `http`. These settings run a local HTTP server.

```text
NOGY_CORE_URL=http://localhost:4000
MCP_TRANSPORT=http
MCP_HOST=127.0.0.1
MCP_PORT=3100
LOG_LEVEL=info
```

## HTTP endpoints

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

## License

See the [nogy Community License](LICENSE.md). For commercial licensing enquiries, email NogyLabs Ltd at [licensing@nogylabs.com](mailto:licensing@nogylabs.com).
