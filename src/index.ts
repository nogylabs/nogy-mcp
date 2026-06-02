import express from 'express';
import { loadEnv } from './config/env.js';
import { CoreHttpClient } from './core-http/client.js';
import { registerHealthRoutes } from './http/health.routes.js';
import { startMcpStdioServer } from './mcp/mcp-server.js';
import { startMcpHttpServer } from './mcp/http-server.js';

async function main() {
  const env = loadEnv();
  const core = new CoreHttpClient(env.coreUrl);

  if (env.transport === 'stdio') {
    if (process.env.NOGIRA_MCP_ENABLED !== 'true') {
      process.stdout.write('nogira-mcp: disabled (set NOGIRA_MCP_ENABLED=true)\n');
      return;
    }
    // Developer-only transport. For product/remote path use HTTP.
    await startMcpStdioServer();
    return;
  }

  if (process.env.NOGIRA_MCP_ENABLED !== 'true') {
    process.stdout.write('nogira-mcp: disabled (set NOGIRA_MCP_ENABLED=true)\n');
    return;
  }

  // Primary transport (NG-705): HTTP Streamable HTTP endpoint on /mcp.
  // Auth is per-request via passthrough Authorization header.
  await startMcpHttpServer({ host: env.host, port: env.port });

  // Health server is handled by the MCP Express app.
}

main().catch((err) => {
  // Never log secrets. Keep errors concise.
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`nogira-mcp: fatal: ${message}\n`);
  process.exit(1);
});

