import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createSessionCache,
  FAILURE_BACKOFF_MS,
  MIN_REMAINING_MS,
  REFRESH_MARGIN_MS,
} from "./createSessionCache";

const credentials = (expiresInMs: number) => ({
  accessKeyId: `key-${expiresInMs}`,
  secretAccessKey: "secret",
  expiration: new Date(Date.now() + expiresInMs),
});

describe("createSessionCache", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps a still-valid session when its refresh fails", async () => {
    const cache = createSessionCache();
    const expiring = credentials((REFRESH_MARGIN_MS + MIN_REMAINING_MS) / 2);
    await cache("key", "v1", async () => expiring);

    const failingRefresh = vi.fn().mockRejectedValue(new Error("Throttling"));
    await expect(cache("key", "v1", failingRefresh)).resolves.toBe(expiring);
    await vi.waitFor(() => expect(failingRefresh).toHaveBeenCalledTimes(1));
    await expect(cache("key", "v1", failingRefresh)).resolves.toBe(expiring);
    expect(failingRefresh).toHaveBeenCalledTimes(1);
  });

  it("waits for the refresh instead of serving a session about to expire", async () => {
    const cache = createSessionCache();
    await cache("key", "v1", async () => credentials(MIN_REMAINING_MS / 2));

    const refreshed = credentials(REFRESH_MARGIN_MS * 6);
    await expect(cache("key", "v1", async () => refreshed)).resolves.toBe(
      refreshed,
    );
  });

  it("backs off after a failure when no valid session exists", async () => {
    const cache = createSessionCache();
    const assume = vi.fn().mockRejectedValue(new Error("AccessDenied"));

    await expect(cache("key", "v1", assume)).rejects.toThrow("AccessDenied");
    await expect(cache("key", "v1", assume)).rejects.toThrow("AccessDenied");
    expect(assume).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(FAILURE_BACKOFF_MS + 1000);
    await expect(cache("key", "v1", assume)).rejects.toThrow("AccessDenied");
    expect(assume).toHaveBeenCalledTimes(2);

    const fixed = credentials(REFRESH_MARGIN_MS * 6);
    await expect(cache("key", "v2", async () => fixed)).resolves.toBe(fixed);
  });

  it("backs off on timeout without stacking lookups and adopts late credentials", async () => {
    const cache = createSessionCache<ReturnType<typeof credentials>>();
    let resolveLate!: (value: ReturnType<typeof credentials>) => void;
    const assume = vi.fn(
      () =>
        new Promise<ReturnType<typeof credentials>>((resolve) => {
          resolveLate = resolve;
        }),
    );

    const first = cache("key", "v1", assume, {
      backoffWithoutValidCredentials: false,
      timeoutMs: 1_000,
    });
    const firstExpectation = expect(first).rejects.toThrow("Timed out");
    await vi.advanceTimersByTimeAsync(1_000);
    await firstExpectation;

    // Backoff prevents stacking a second hung lookup while the first is still running.
    await expect(
      cache("key", "v1", assume, {
        backoffWithoutValidCredentials: false,
        timeoutMs: 1_000,
      }),
    ).rejects.toThrow("Timed out");
    expect(assume).toHaveBeenCalledTimes(1);

    // Late credentials from the timed-out lookup are adopted and clear backoff.
    const late = credentials(REFRESH_MARGIN_MS * 6);
    resolveLate(late);
    await vi.advanceTimersByTimeAsync(0);

    await expect(
      cache("key", "v1", assume, {
        backoffWithoutValidCredentials: false,
        timeoutMs: 1_000,
      }),
    ).resolves.toBe(late);
    expect(assume).toHaveBeenCalledTimes(1);
  });
});
