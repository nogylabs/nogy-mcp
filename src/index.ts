import { loadEnv } from './config/env.js';
import { startMcpStdioServer } from './mcp/mcp-server.js';
import { startMcpHttpServer } from './mcp/http-server.js';
import { envNogy } from './config/nogy-env.js';

async function main() {
  const env = loadEnv();

  if (env.transport === 'stdio') {
    if (envNogy(process.env, 'MCP_ENABLED') !== 'true') {
      process.stdout.write('nogy-mcp: disabled (set NOGY_MCP_ENABLED=true)\n');
      return;
    }
    // Developer-only transport. For product/remote path use HTTP.
    await startMcpStdioServer();
    return;
  }

  if (envNogy(process.env, 'MCP_ENABLED') !== 'true') {
    process.stdout.write('nogy-mcp: disabled (set NOGY_MCP_ENABLED=true)\n');
    return;
  }

  // Primary transport: Streamable HTTP endpoint on /mcp.
  // Auth is per-request via passthrough Authorization header.
  const handle = await startMcpHttpServer({
    host: env.host,
    port: env.port,
    coreUrl: env.coreUrl,
    sessionIdleTtlMs: env.sessionIdleTtlMs,
    sessionSweepIntervalMs: env.sessionSweepIntervalMs,
    maxSessions: env.maxSessions,
    metricsLogIntervalMs: env.metricsLogIntervalMs,
  });

  const shutdown = (signal: string) => {
    void handle
      .close()
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        process.stderr.write(`nogira-mcp: shutdown error (${signal}): ${msg}\n`);
      })
      .finally(() => {
        process.exit(0);
      });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  // Never log secrets. Keep errors concise.
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`nogira-mcp: fatal: ${message}\n`);
  process.exit(1);
});
