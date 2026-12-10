import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalCache } from "../../../packages/shared/src/server";

describe("LocalCache", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("should expire entries after ttl", () => {
    // lru-cache holds the original performance object, so spy on it rather than fake it.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
    const cache = new LocalCache<{ value: string }>({
      namespace: "test",
      enabled: true,
      ttlMs: 50,
      max: 10,
    });

    cache.set("entry", { value: "cached" });
    now.mockReturnValue(1_050);
    vi.advanceTimersByTime(50);
    expect(cache.get("entry")).toEqual({ value: "cached" });

    now.mockReturnValue(1_051);
    vi.advanceTimersByTime(1);
    expect(cache.get("entry")).toBeUndefined();
  });

  it("should load and cache uncached values", async () => {
    const cache = new LocalCache<{ value: string }>({
      namespace: "test",
      enabled: true,
      ttlMs: 1000,
      max: 10,
    });

    const loader = vi.fn(async () => ({
      value: { value: "loaded" },
      source: "loader",
    }));

    const result = await cache.getOrLoad("entry", loader);

    expect(result.value).toEqual({ value: "loaded" });
    expect(loader).toHaveBeenCalledTimes(1);
    expect(cache.get("entry")).toEqual({ value: "loaded" });
  });

  it("should bypass reads and writes when disabled", () => {
    const cache = new LocalCache<{ value: string }>({
      namespace: "test",
      enabled: false,
      ttlMs: 1000,
      max: 10,
    });

    cache.set("entry", { value: "cached" });

    expect(cache.get("entry")).toBeUndefined();
  });
});
