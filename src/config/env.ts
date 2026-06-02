export type McpTransport = 'stdio' | 'http' | 'sse';

type EnvConfig = {
  coreUrl: string;
  transport: McpTransport;
  host: string;
  port: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
};

function readRequired(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value;
}

function readInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`Invalid ${name}: ${raw}`);
  }
  return Math.floor(n);
}

function readTransport(raw: string | undefined): McpTransport {
  if (!raw) return 'stdio';
  const v = raw.toLowerCase();
  if (v === 'stdio' || v === 'http' || v === 'sse') return v;
  throw new Error(`Invalid MCP_TRANSPORT: ${raw} (expected stdio|http|sse)`);
}

function readLogLevel(raw: string | undefined): EnvConfig['logLevel'] {
  if (!raw) return 'info';
  const v = raw.toLowerCase();
  if (v === 'debug' || v === 'info' || v === 'warn' || v === 'error') return v;
  throw new Error(`Invalid LOG_LEVEL: ${raw} (expected debug|info|warn|error)`);
}

export function loadEnv(): EnvConfig {
  const coreUrl = readRequired('NOGIRA_CORE_URL').replace(/\/+$/, '');
  const transport = readTransport(process.env.MCP_TRANSPORT);
  const host = process.env.MCP_HOST || '0.0.0.0';
  const port = readInt('MCP_PORT', 3100);
  const logLevel = readLogLevel(process.env.LOG_LEVEL);

  return { coreUrl, transport, host, port, logLevel };
}

