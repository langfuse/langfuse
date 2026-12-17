import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getTopicsProcessingSampling,
  invalidateTopicsProcessingActive,
  isTopicsProcessingActive,
} from "./processing-gate";

const mocks = vi.hoisted(() => ({
  configFind: vi.fn(),
  ruleFind: vi.fn(),
  redis: { get: vi.fn(), set: vi.fn(), del: vi.fn() },
}));
vi.mock("../redis/redis", () => ({ redis: mocks.redis }));
vi.mock("../../db", () => ({
  JobConfigState: { ACTIVE: "ACTIVE" },
  prisma: {
    topicConfig: { findFirst: mocks.configFind },
    evaluationRule: { findMany: mocks.ruleFind },
  },
}));

const key = "langfuse:topics:processing-active:project-a";

describe("isTopicsProcessingActive", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.redis.get.mockResolvedValue(null);
    mocks.configFind.mockResolvedValue({ id: "config-a" });
    mocks.ruleFind.mockResolvedValue([{ id: "rule-a", sampling: 1 }]);
  });

  it.each([
    ["1", true],
    ["0", false],
  ])("returns the cached answer %s without Postgres", async (cached, want) => {
    mocks.redis.get.mockResolvedValue(cached);

    await expect(isTopicsProcessingActive("project-a")).resolves.toBe(want);
    expect(mocks.configFind).not.toHaveBeenCalled();
    expect(mocks.ruleFind).not.toHaveBeenCalled();
  });

  it("requires an enabled, fully configured Topics config and an active facet rule", async () => {
    await expect(isTopicsProcessingActive("project-a")).resolves.toBe(true);

    expect(mocks.configFind.mock.calls[0][0].where).toMatchObject({
      projectId: "project-a",
      enabled: true,
      summaryModel: { not: null },
      embeddingLlmApiKeyId: { not: null },
      clusteringModel: { not: null },
    });
    expect(mocks.ruleFind.mock.calls[0][0].where.AND[1]).toEqual({
      status: "ACTIVE",
      assignments: {
        some: { evaluator: { type: "FACET", blockedAt: null } },
      },
    });
    expect(mocks.redis.set).toHaveBeenCalledWith(key, "1", "EX", 300);
  });

  it.each([
    ["Topics is disabled or a model is missing", "config"],
    ["no active facet rule exists", "rule"],
  ])("caches a negative answer when %s", async (_case, missing) => {
    (missing === "config"
      ? mocks.configFind
      : mocks.ruleFind
    ).mockResolvedValue(missing === "config" ? null : []);

    await expect(isTopicsProcessingActive("project-a")).resolves.toBe(false);
    expect(mocks.redis.set).toHaveBeenCalledWith(key, "0", "EX", 300);
  });

  it("returns the largest active rule sampling rate and caches it", async () => {
    mocks.ruleFind.mockResolvedValue([
      { id: "rule-a", sampling: 0.1 },
      { id: "rule-b", sampling: 0.25 },
    ]);

    await expect(getTopicsProcessingSampling("project-a")).resolves.toBe(0.25);
    expect(mocks.redis.set).toHaveBeenCalledWith(key, "0.25", "EX", 300);

    mocks.redis.get.mockResolvedValue("0.25");
    await expect(isTopicsProcessingActive("project-a")).resolves.toBe(true);
    expect(mocks.ruleFind).toHaveBeenCalledTimes(1);
  });

  it("propagates a Postgres error and briefly caches that nothing is admitted", async () => {
    mocks.ruleFind.mockRejectedValue(new Error("postgres down"));

    await expect(isTopicsProcessingActive("project-a")).rejects.toThrow(
      "postgres down",
    );
    expect(mocks.redis.set).toHaveBeenCalledWith(key, "0", "EX", 30);
  });

  it("keeps the last known sampling rate when the lookup fails, and forgets it on invalidation", async () => {
    await expect(getTopicsProcessingSampling("project-a")).resolves.toBe(1);
    const lastKnown = "langfuse:topics:processing-active:last-known:project-a";
    expect(mocks.redis.set).toHaveBeenCalledWith(lastKnown, "1", "EX", 14_400);
    mocks.redis.get.mockImplementation(async (k: string) =>
      k === lastKnown ? "1" : null,
    );
    mocks.ruleFind.mockRejectedValue(new Error("postgres down"));

    await expect(getTopicsProcessingSampling("project-a")).resolves.toBe(1);
    expect(mocks.redis.set).toHaveBeenCalledWith(key, "1", "EX", 30);

    // A failed delete of the cached answer must not keep the last known rate.
    mocks.redis.del.mockRejectedValueOnce(new Error("redis down"));
    await invalidateTopicsProcessingActive("project-a");
    expect(mocks.redis.del).toHaveBeenCalledWith(lastKnown);
  });

  it("stops waiting on a hung Postgres lookup after the deadline", async () => {
    vi.useFakeTimers();
    try {
      mocks.configFind.mockReturnValue(new Promise(() => {}));
      const lookup = isTopicsProcessingActive("project-a");
      const assertion = expect(lookup).rejects.toThrow("timed out");

      await vi.advanceTimersByTimeAsync(2_000);
      await assertion;
      expect(mocks.redis.set).toHaveBeenCalledWith(key, "0", "EX", 30);
    } finally {
      vi.useRealTimers();
    }
  });

  it("invalidation deletes the cached answer", async () => {
    await invalidateTopicsProcessingActive("project-a");

    expect(mocks.redis.del).toHaveBeenCalledWith(key);
  });
});
