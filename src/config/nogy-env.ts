/**
 * Prefer NOGY_* process env keys, with legacy NOGIRA_* fallback (one-release dual-read).
 */
export function envNogy(env: NodeJS.ProcessEnv, suffix: string): string | undefined {
  const primary = env[`NOGY_${suffix}`];
  if (primary !== undefined) return primary;
  return env[`NOGIRA_${suffix}`];
}

export function readRequiredNogy(suffix: string, env: NodeJS.ProcessEnv = process.env): string {
  const value = envNogy(env, suffix);
  if (!value) {
    throw new Error(`Missing required env var: NOGY_${suffix}`);
  }
  return value;
}
