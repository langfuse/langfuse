import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  policy: vi.fn(),
  lock: vi.fn(),
  facetCount: vi.fn(),
  findFirst: vi.fn(),
  findRules: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  deleteRule: vi.fn(),
  deleteRuns: vi.fn(),
  invalidate: vi.fn(),
  clearSetup: vi.fn(),
  clearRefresh: vi.fn(),
}));

vi.mock("./organization-settings", () => ({
  getProjectTopicsPolicy: mocks.policy,
}));

vi.mock("../evalJobConfigCache", () => ({
  invalidateProjectEvalConfigCaches: mocks.invalidate,
}));

vi.mock("./rule-setup", () => ({
  clearTopicRuleSetup: mocks.clearSetup,
}));

vi.mock("./rule-refresh", () => ({
  clearTopicRuleRefreshCooldown: mocks.clearRefresh,
}));

vi.mock("./clickhouse", () => ({
  getTopicDefinitions: vi.fn(),
  writeTopicDefinitions: vi.fn(),
}));
vi.mock("../../db", () => ({
  Prisma: {},
  JobConfigState: { ACTIVE: "ACTIVE" },
  prisma: {
    evaluationRule: { findFirst: mocks.findFirst, findMany: mocks.findRules },
    $transaction: (callback: (tx: unknown) => Promise<unknown>) =>
      callback({
        $executeRaw: mocks.lock,
        evaluator: { count: mocks.facetCount },
        evaluationRule: {
          findFirst: mocks.findFirst,
          findMany: mocks.findRules,
          create: mocks.create,
          update: mocks.update,
          delete: mocks.deleteRule,
        },
        topicClusteringRun: {
          deleteMany: mocks.deleteRuns,
        },
      }),
  },
}));

import {
  deleteTopicRule,
  getTopicRuleForProcessing,
  listTopicRules,
  saveTopicRule,
  setTopicRuleEnabled,
} from "./postgres";

const projectId = "project-a";
const savedRow = {
  id: "rule-a",
  projectId,
  name: "Topics",
  filter: [],
  sampling: 0.25,
  status: "ACTIVE",
  updatedAt: new Date("2026-10-08T00:00:00Z"),
  createdAt: new Date("2026-10-01T00:00:00Z"),
  assignments: [{ evaluatorId: "intent" }],
};

describe("saveTopicRule", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.policy.mockResolvedValue({ requireFilter: false, maxSampling: null });
    mocks.facetCount.mockResolvedValue(1);
    mocks.findRules.mockResolvedValue([]);
    mocks.create.mockResolvedValue(savedRow);
    mocks.update.mockResolvedValue(savedRow);
  });

  it("applies organization constraints to default, explicit and inherited rule settings", async () => {
    mocks.policy.mockResolvedValue({ requireFilter: true, maxSampling: 0.1 });
    const input = {
      projectId,
      facetIds: ["intent"],
      filter: [
        { column: "name", type: "string", operator: "=", value: "billing" },
      ],
    } satisfies Parameters<typeof saveTopicRule>[0];
    await expect(saveTopicRule({ ...input, sampling: 0.2 })).rejects.toThrow(
      /sampling/i,
    );
    await saveTopicRule(input);
    expect(mocks.create.mock.calls[0][0].data.sampling).toBe(0.1);

    mocks.findRules.mockResolvedValue([savedRow]);
    await expect(
      saveTopicRule({
        projectId,
        id: savedRow.id,
        facetIds: ["intent"],
        sampling: 0.1,
      }),
    ).rejects.toThrow(/filter/i);
  });

  it("keeps an unfiltered map editable but excludes it from processing when policy changes", async () => {
    mocks.findFirst.mockResolvedValue(savedRow);
    mocks.findRules.mockResolvedValue([savedRow]);
    await expect(
      listTopicRules(projectId, { activeOnly: true }),
    ).resolves.toHaveLength(1);

    mocks.policy.mockResolvedValue({ requireFilter: true, maxSampling: null });
    await expect(listTopicRules(projectId)).resolves.toHaveLength(1);
    await expect(
      listTopicRules(projectId, { activeOnly: true }),
    ).resolves.toHaveLength(0);
    await expect(
      getTopicRuleForProcessing(projectId, savedRow.id),
    ).resolves.toMatchObject({ enabled: false });
    await expect(
      setTopicRuleEnabled(projectId, savedRow.id, true),
    ).rejects.toThrow(/filter/i);
  });

  it("stores the sampling rate on the rule", async () => {
    const rule = await saveTopicRule({
      projectId,
      name: "Topics",
      filter: [],
      facetIds: ["intent"],
      sampling: 0.25,
    });

    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sampling: 0.25,
          projectId,
        }),
      }),
    );
    expect(mocks.invalidate).toHaveBeenCalledExactlyOnceWith(projectId);
    expect(rule).toMatchObject({
      sampling: 0.25,
      facetIds: ["intent"],
    });
  });

  it("creates another rule without an id and updates a rule by id", async () => {
    mocks.findRules.mockResolvedValue([savedRow]);
    const input = {
      projectId,
      filter: [],
      facetIds: ["intent"],
      sampling: 0.5,
    };

    await saveTopicRule(input);
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ name: "Default", status: "ACTIVE" }),
      }),
    );
    expect(mocks.lock.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.findRules.mock.invocationCallOrder[0],
    );

    await saveTopicRule({ ...input, id: "rule-a" });
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "rule-a" }),
        data: expect.objectContaining({
          name: "Topics",
          sampling: 0.5,
        }),
      }),
    );
    expect(mocks.update.mock.calls[0][0].data).not.toHaveProperty("status");
  });

  it("rejects another project's rule id and a sixth rule", async () => {
    mocks.findRules.mockResolvedValue([{ id: "rule-a", name: "Topics" }]);
    await expect(
      saveTopicRule({
        id: "rule-b",
        projectId,
        filter: [],
        facetIds: ["intent"],
      }),
    ).rejects.toThrow("Topic rule not found in this project.");

    mocks.findRules.mockResolvedValue(
      Array.from({ length: 5 }, (_, index) => ({
        id: `rule-${index}`,
        name: `Rule ${index}`,
      })),
    );
    await expect(
      saveTopicRule({ projectId, filter: [], facetIds: ["intent"] }),
    ).rejects.toThrow("at most 5 Topics rules");
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });
});

describe("deleteTopicRule", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.deleteRule.mockResolvedValue(savedRow);
    mocks.deleteRuns.mockResolvedValue({ count: 2 });
    mocks.clearSetup.mockResolvedValue(undefined);
    mocks.clearRefresh.mockResolvedValue(undefined);
  });

  it("deletes the rule and its runs under the project lock, and clears caches", async () => {
    mocks.findFirst.mockResolvedValueOnce(savedRow);

    const deleted = await deleteTopicRule(projectId, "rule-a");

    expect(mocks.lock.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.findFirst.mock.invocationCallOrder[0],
    );
    expect(mocks.deleteRule).toHaveBeenCalledWith({
      where: { projectId, id: "rule-a" },
    });
    expect(mocks.deleteRuns).toHaveBeenCalledWith({
      where: { projectId, ruleId: "rule-a" },
    });
    expect(mocks.invalidate).toHaveBeenCalledExactlyOnceWith(projectId);
    expect(mocks.clearSetup).toHaveBeenCalledExactlyOnceWith(
      projectId,
      "rule-a",
    );
    expect(mocks.clearRefresh).toHaveBeenCalledExactlyOnceWith(
      projectId,
      "rule-a",
    );
    expect(deleted.id).toBe("rule-a");
  });

  it("leaves legacy runs intact when deleting a newer rule", async () => {
    const newerRow = { ...savedRow, id: "rule-b" };
    mocks.findFirst
      .mockResolvedValueOnce(newerRow)
      .mockResolvedValueOnce({ id: "rule-a" });
    mocks.deleteRule.mockResolvedValue(newerRow);

    const deleted = await deleteTopicRule(projectId, "rule-b");

    expect(mocks.deleteRuns).toHaveBeenCalledWith({
      where: { projectId, ruleId: "rule-b" },
    });
    expect(deleted.id).toBe("rule-b");
  });

  it("throws when the rule does not exist in the project", async () => {
    mocks.findFirst.mockResolvedValue(null);

    await expect(deleteTopicRule(projectId, "missing")).rejects.toThrow(
      "Topic rule not found in this project.",
    );
    expect(mocks.deleteRule).not.toHaveBeenCalled();
    expect(mocks.deleteRuns).not.toHaveBeenCalled();
    expect(mocks.invalidate).not.toHaveBeenCalled();
  });
});
