import { readRequiredNogy } from './nogy-env.js';
export type McpTransport = 'stdio' | 'http' | 'sse';

export type EnvConfig = {
  coreUrl: string;
  transport: McpTransport;
  host: string;
  port: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  sessionIdleTtlMs: number;
  sessionSweepIntervalMs: number;
  maxSessions: number;
  metricsLogIntervalMs: number;
};

export const DEFAULT_SESSION_IDLE_TTL_MS = 30 * 60 * 1000;
export const DEFAULT_SESSION_SWEEP_INTERVAL_MS = 60 * 1000;
export const DEFAULT_MAX_SESSIONS = 500;
export const DEFAULT_METRICS_LOG_INTERVAL_MS = 5 * 60 * 1000;

function readRequired(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value;
}

function readPositiveInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`Invalid ${name}: ${raw}`);
  }
  return Math.floor(n);
}

function readNonNegativeInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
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
  const coreUrl = readRequiredNogy('CORE_URL').replace(/\/+$/, '');
  const transport = readTransport(process.env.MCP_TRANSPORT);
  const host = process.env.MCP_HOST || '0.0.0.0';
  const port = readPositiveInt('MCP_PORT', 3100);
  const logLevel = readLogLevel(process.env.LOG_LEVEL);
  const sessionIdleTtlMs = readPositiveInt('MCP_SESSION_IDLE_TTL_MS', DEFAULT_SESSION_IDLE_TTL_MS);
  const sessionSweepIntervalMs = readPositiveInt(
    'MCP_SESSION_SWEEP_INTERVAL_MS',
    DEFAULT_SESSION_SWEEP_INTERVAL_MS,
  );
  const maxSessions = readPositiveInt('MCP_MAX_SESSIONS', DEFAULT_MAX_SESSIONS);
  const metricsLogIntervalMs = readNonNegativeInt(
    'MCP_METRICS_LOG_INTERVAL_MS',
    DEFAULT_METRICS_LOG_INTERVAL_MS,
  );

  return {
    coreUrl,
    transport,
    host,
    port,
    logLevel,
    sessionIdleTtlMs,
    sessionSweepIntervalMs,
    maxSessions,
    metricsLogIntervalMs,
  };
}
