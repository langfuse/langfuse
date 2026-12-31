import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * In-memory stand-in for the parts of Redis that RedisLock uses: `SET ... EX
 * <ttl> NX`, `GET`, and the check-and-delete / check-and-expire Lua scripts.
 * Owners must match for a release or an extend to succeed, exactly like the
 * scripts.
 */
class FakeRedis {
  readonly entries = new Map<string, { value: string; ttlSeconds: number }>();
  setError: Error | null = null;
  evalError: Error | null = null;

  async set(
    key: string,
    value: string,
    _ex: "EX",
    ttlSeconds: number,
    _nx: "NX",
  ): Promise<"OK" | null> {
    if (this.setError) throw this.setError;
    if (this.entries.has(key)) return null;
    this.entries.set(key, { value, ttlSeconds });
    return "OK";
  }

  async get(key: string): Promise<string | null> {
    return this.entries.get(key)?.value ?? null;
  }

  async eval(
    _script: string,
    _numKeys: number,
    key: string,
    owner: string,
    ttlSeconds?: string,
  ): Promise<number> {
    if (this.evalError) throw this.evalError;
    const entry = this.entries.get(key);
    if (!entry || entry.value !== owner) return 0;
    if (ttlSeconds === undefined) {
      this.entries.delete(key);
      return 1;
    }
    entry.ttlSeconds = Number(ttlSeconds);
    return 1;
  }
}

const state = vi.hoisted(() => ({
  redis: null as FakeRedis | null,
}));

vi.mock("@langfuse/shared/src/server", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  get redis() {
    return state.redis;
  },
}));

import { RedisLock } from "./RedisLock";

describe("RedisLock", () => {
  let redis: FakeRedis;

  beforeEach(() => {
    redis = new FakeRedis();
    state.redis = redis;
    // Lock acquisition waits up to 10ms of contention jitter.
    vi.spyOn(Math, "random").mockReturnValue(0);
  });

  afterEach(() => {
    state.redis = null;
    vi.restoreAllMocks();
  });

  it("acquires the lock with its TTL and refuses a second instance", async () => {
    const first = new RedisLock("lock", { ttlSeconds: 30 });
    const second = new RedisLock("lock", { ttlSeconds: 30 });

    await expect(first.acquire()).resolves.toBe("acquired");
    await expect(second.acquire()).resolves.toBe("held_by_other");

    expect([...redis.entries.keys()]).toEqual(["lock"]);
    expect(redis.entries.get("lock")?.ttlSeconds).toBe(30);
  });

  it("releases only the lock it still owns", async () => {
    const previous = new RedisLock("lock", { ttlSeconds: 30 });
    await previous.acquire();

    // Simulate the previous lease expiring and another worker taking over.
    redis.entries.delete("lock");
    const current = new RedisLock("lock", { ttlSeconds: 30 });
    await current.acquire();

    const onError = vi.fn();
    const stale = new RedisLock("lock", { ttlSeconds: 30, onError });
    await expect(stale.release()).resolves.toBe(false);
    expect(onError).toHaveBeenCalledWith(expect.any(Error));
    await expect(current.isHeldByCurrentProcess()).resolves.toBe(true);
    await expect(current.release()).resolves.toBe(true);
    expect(redis.entries.size).toBe(0);
  });

  it("runs the callback while holding the lock and releases afterwards", async () => {
    const lock = new RedisLock("lock", { ttlSeconds: 30 });
    const result = await lock.withLock(async () => "done");

    expect(result).toBe("done");
    expect(redis.entries.size).toBe(0);
    await expect(lock.isHeldByCurrentProcess()).resolves.toBe(false);
  });

  it("releases the lock when the callback throws", async () => {
    const lock = new RedisLock("lock", { ttlSeconds: 30 });

    await expect(
      lock.withLock(async () => {
        throw new Error("callback failed");
      }),
    ).rejects.toThrow("callback failed");

    expect(redis.entries.size).toBe(0);
  });

  it("returns null and skips the callback when another worker holds the lock", async () => {
    const holder = new RedisLock("lock", { ttlSeconds: 30 });
    await holder.acquire();

    const waiter = new RedisLock("lock", { ttlSeconds: 30 });
    const fn = vi.fn(async () => "ran");
    await expect(waiter.withLock(fn)).resolves.toBeNull();
    expect(fn).not.toHaveBeenCalled();
    expect(redis.entries.size).toBe(1);
  });

  it("proceeds without a lock when Redis is unavailable and configured to proceed", async () => {
    state.redis = null;
    const lock = new RedisLock("lock", {
      ttlSeconds: 30,
      onUnavailable: "proceed",
    });

    await expect(lock.acquire()).resolves.toBe("skipped");
    await expect(lock.withLock(async () => "ran")).resolves.toBe("ran");
    await expect(lock.isHeldByCurrentProcess()).resolves.toBe(true);
  });

  it("fails when Redis is unavailable and configured to fail", async () => {
    state.redis = null;
    const onError = vi.fn();
    const lock = new RedisLock("lock", {
      ttlSeconds: 30,
      onUnavailable: "fail",
      onError,
    });
    const fn = vi.fn(async () => "ran");

    await expect(lock.withLock(fn)).resolves.toBeNull();
    expect(fn).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(expect.any(Error));
    await expect(lock.isHeldByCurrentProcess()).resolves.toBe(false);
  });

  it("treats an acquisition error as skipped and leaves other leases alone", async () => {
    const holder = new RedisLock("lock", { ttlSeconds: 30 });
    await holder.acquire();
    redis.setError = new Error("connection lost");

    const onError = vi.fn();
    const lock = new RedisLock("lock", {
      ttlSeconds: 30,
      onUnavailable: "proceed",
      onError,
    });

    await expect(lock.acquire()).resolves.toBe("skipped");
    expect(onError).toHaveBeenCalledWith(redis.setError);
    await expect(lock.withLock(async () => "ran")).resolves.toBe("ran");
    await expect(holder.isHeldByCurrentProcess()).resolves.toBe(true);
  });

  it("extends only while it owns the lock", async () => {
    const lock = new RedisLock("lock", { ttlSeconds: 30 });
    await lock.acquire();

    await expect(lock.extend()).resolves.toBe(true);
    expect(redis.entries.get("lock")?.ttlSeconds).toBe(30);

    redis.entries.delete("lock");
    await expect(lock.extend()).resolves.toBe(false);
  });
});
