const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

/** fetch with exponential backoff on network errors and retryable statuses. */
export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  opts: { attempts?: number; baseDelayMs?: number; timeoutMs?: number } = {},
): Promise<Response> {
  const attempts = opts.attempts ?? 6;
  const baseDelay = opts.baseDelayMs ?? 500;
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
      });
      if (!RETRYABLE.has(res.status) || i === attempts - 1) return res;
      lastError = new Error(
        `${res.status} ${await res.text().catch(() => "")}`,
      );
    } catch (err) {
      lastError = err;
      if (i === attempts - 1) break;
    }
    await sleep(baseDelay * 2 ** i);
  }
  throw new Error(`Request to ${url} failed: ${String(lastError)}`);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
