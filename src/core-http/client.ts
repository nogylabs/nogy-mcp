type FetchOptions = {
  method?: string;
  path: string;
  headers?: Record<string, string | undefined>;
  body?: unknown;
  timeoutMs?: number;
};

export class CoreHttpClient {
  constructor(private readonly coreUrl: string) {}

  async getHealth(timeoutMs = 2000): Promise<boolean> {
    try {
      const url = new URL('/api/health', this.coreUrl).toString();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(url, { signal: controller.signal });
        return res.ok;
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      return false;
    }
  }

  async fetchJson<T = unknown>(opts: FetchOptions): Promise<T> {
    const url = new URL(opts.path, this.coreUrl).toString();

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 5000);

    try {
      const res = await fetch(url, {
        method: opts.method ?? 'GET',
        headers: {
          ...(opts.body ? { 'content-type': 'application/json' } : {}),
          ...(opts.headers ?? {}),
        },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        signal: controller.signal,
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`core http ${res.status} ${res.statusText}: ${text.slice(0, 200)}`);
      }
      return (await res.json()) as T;
    } finally {
      clearTimeout(timeout);
    }
  }
}

