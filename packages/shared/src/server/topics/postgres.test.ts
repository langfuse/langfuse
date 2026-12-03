import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getPublishedTopicRun,
  getTopicRuleRefits,
  getTopicRun,
  getTopicRuns,
  saveTopicRun,
} from "./postgres";
import { logger } from "../logger";

const mocks = vi.hoisted(() => ({
  lock: vi.fn(),
  runFind: vi.fn(),
  runFindMany: vi.fn(),
  runUpdate: vi.fn(),
  ruleFind: vi.fn(),
  ruleFindMany: vi.fn(),
  topicFind: vi.fn(),
  topicWrite: vi.fn(),
}));
vi.mock("./clickhouse", () => ({
  getTopicDefinitions: mocks.topicFind,
  writeTopicDefinitions: mocks.topicWrite,
}));
vi.mock("../../db", () => {
  const db = {
    $queryRaw: mocks.lock,
    topicClusteringRun: {
      findFirst: mocks.runFind,
      findMany: mocks.runFindMany,
      update: mocks.runUpdate,
    },
    evaluationRule: {
      findFirst: mocks.ruleFind,
      findMany: mocks.ruleFindMany,
    },
  };
  return {
    JobConfigState: { ACTIVE: "ACTIVE", INACTIVE: "INACTIVE" },
    Prisma: {},
    prisma: {
      ...db,
      $transaction: (callback: (tx: typeof db) => Promise<unknown>) =>
        callback(db),
    },
  };
});

const runRow = (overrides: Record<string, unknown> = {}) => ({
  id: "run-a",
  projectId: "project-a",
  facetId: "facet-a",
  facetVersion: 1,
  status: "pending",
  config: {
    definitionTimeRange: {
      from: "2026-09-01T00:00:00.000Z",
      to: "2026-10-01T00:00:00.000Z",
    },
  },
  error: null,
  topicVersionIds: [] as string[],
  createdAt: new Date("2026-09-16T00:00:00Z"),
  startedAt: null as Date | null,
  finishedAt: null as Date | null,
  ...overrides,
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.topicFind.mockResolvedValue([]);
});

describe("Topics clustering attempts", () => {
  it("preserves the first start time through resume and completion of an empty map", async () => {
    let stored = runRow();
    mocks.runFind.mockImplementation(async () => stored);
    mocks.runUpdate.mockImplementation(async ({ data }) => {
      stored = { ...stored, ...data };
      return stored;
    });
    const pending = (await getTopicRun("project-a", "run-a"))!;
    const firstStart = "2026-09-16T00:01:00.000Z";
    const running = await saveTopicRun({
      ...pending,
      status: "running",
      startedAt: firstStart,
    });
    expect(running.startedAt).toBe(firstStart);
    const resumed = await saveTopicRun({
      ...running,
      startedAt: "2026-09-16T00:02:00.000Z",
    });
    expect(resumed.startedAt).toBe(firstStart);
    const cleared = await saveTopicRun({ ...resumed, startedAt: null });
    expect(cleared.startedAt).toBe(firstStart);
    expect(
      await saveTopicRun({
        ...cleared,
        status: "completed",
        finishedAt: "2026-09-16T00:03:00.000Z",
      }),
    ).toMatchObject({ status: "completed", topics: [], startedAt: firstStart });
  });
});

describe("Topics serving maps", () => {
  it("serves a snapshot only until the facet version has a continuous map", async () => {
    const snapshot = runRow({
      id: "snapshot",
      ruleId: null,
      batchActionId: "action-a",
    });
    const map = runRow({ id: "map", ruleId: "rule-a" });
    // The newest run of the facet, then the map of its facet version.
    mocks.runFind.mockResolvedValueOnce(snapshot).mockResolvedValueOnce(null);
    expect(await getPublishedTopicRun("project-a", "facet-a")).toMatchObject({
      id: "snapshot",
    });
    mocks.runFind.mockResolvedValueOnce(snapshot).mockResolvedValueOnce(map);
    expect(await getPublishedTopicRun("project-a", "facet-a")).toMatchObject({
      id: "map",
    });
    expect(mocks.runFind).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          facetVersion: snapshot.facetVersion,
          ruleId: { not: null },
        }),
      }),
    );
  });

  it.each(["completed", "skipped"])(
    "preserves a %s run when stale work saves another state",
    async (status) => {
      const row = runRow({
        status,
        finishedAt: new Date("2026-09-16T00:01:00.000Z"),
      });
      mocks.runFind.mockResolvedValue(row);
      const terminal = (await getTopicRun("project-a", "run-a"))!;
      expect(
        await saveTopicRun({
          ...terminal,
          status: "failed",
          error: "Stale attempt",
          finishedAt: null,
        }),
      ).toEqual(terminal);
      expect(mocks.runUpdate).not.toHaveBeenCalled();
      expect(mocks.topicWrite).not.toHaveBeenCalled();
    },
  );
});

describe("Topics immutable definitions and run membership", () => {
  const topic = {
    topicVersionId: "topic-a",
    topicId: "stable-a",
    projectId: "project-a",
    createdByRunId: "run-a",
    createdAt: "2026-09-16T00:00:00.000Z",
    labels: [],
    name: "Billing",
    description: "Invoice requests",
    centroid: [1, 0],
    radius: 0.1,
    representativeSummaries: [],
    metadata: { count: 0 },
  };

  it("hydrates a run completed by another worker while acquiring its write lock", async () => {
    const row = runRow();
    mocks.runFind.mockResolvedValueOnce(row);
    const pending = (await getTopicRun("project-a", "run-a"))!;
    mocks.runFind.mockResolvedValueOnce(row).mockResolvedValue({
      ...row,
      status: "completed",
      topicVersionIds: [topic.topicVersionId],
    });
    mocks.topicFind.mockResolvedValue([topic]);
    const saved = await saveTopicRun({
      ...pending,
      status: "failed",
      error: "Stale attempt",
    });
    expect(saved.status).toBe("completed");
    expect(saved.error).toBeNull();
    expect(saved.topics).toEqual([topic]);
    expect(mocks.runUpdate).not.toHaveBeenCalled();
  });

  it("hydrates historical runs together using their original definition dates", async () => {
    const laterTopic = {
      ...topic,
      topicVersionId: "topic-b",
      createdAt: "2026-10-01T00:00:00.000Z",
    };
    const definitions = [topic, laterTopic];
    mocks.runFindMany.mockResolvedValue(
      definitions.map((definition, index) =>
        runRow({
          id: `run-${index}`,
          topicVersionIds: [definition.topicVersionId],
          config: {
            definitionTimeRange: {
              from: definition.createdAt,
              to: new Date(Date.parse(definition.createdAt) + 1).toISOString(),
            },
          },
        }),
      ),
    );
    mocks.topicFind.mockResolvedValue(definitions);

    const runs = await getTopicRuns("project-a", ["run-0", "run-1"]);

    expect(runs.map((run) => run.topics)).toEqual([[topic], [laterTopic]]);
    expect(mocks.runFindMany).toHaveBeenCalledExactlyOnceWith({
      where: { projectId: "project-a", id: { in: ["run-0", "run-1"] } },
    });
    expect(mocks.topicFind).toHaveBeenCalledExactlyOnceWith(
      "project-a",
      ["topic-a", "topic-b"],
      {
        from: new Date(topic.createdAt),
        to: new Date(Date.parse(laterTopic.createdAt) + 1),
      },
    );
  });

  it("reuses a definition across runs and preserves the historical set when removing current membership", async () => {
    const rows = new Map([
      [
        "run-a",
        runRow({ id: "run-a", topicVersionIds: [topic.topicVersionId] }),
      ],
      ["run-b", runRow({ id: "run-b" })],
    ]);
    mocks.runFind.mockImplementation(async ({ where }) => {
      const row = rows.get(where.id);
      return row?.projectId === where.projectId ? row : null;
    });
    mocks.topicFind.mockImplementation(async (_project, ids: string[]) =>
      ids.includes(topic.topicVersionId) ? [topic] : [],
    );
    mocks.runUpdate.mockImplementation(async ({ where, data }) => {
      const updated = { ...rows.get(where.id), ...data };
      rows.set(updated.id, updated);
      return updated;
    });
    const run = (await getTopicRun("project-a", "run-b"))!;
    const saved = await saveTopicRun({
      ...run,
      topics: [
        {
          ...topic,
          centroid: topic.centroid.map((value) => value + Number.EPSILON),
          radius: topic.radius + Number.EPSILON,
        },
      ],
    });
    expect(saved).toMatchObject({
      id: "run-b",
      projectId: "project-a",
      facetId: "facet-a",
      facetVersion: 1,
      topics: [topic],
    });
    expect(await getTopicRun("other-project", "run-b")).toBeNull();
    expect(saved.topics[0].createdByRunId).toBe("run-a");
    expect(saved.config.definitionTimeRange).toEqual({
      from: topic.createdAt,
      to: "2026-09-16T00:00:00.001Z",
    });
    expect(mocks.topicFind).toHaveBeenCalledWith(
      "project-a",
      [topic.topicVersionId],
      {
        from: new Date(topic.createdAt),
        to: new Date("2026-09-16T00:00:00.001Z"),
      },
    );
    expect(mocks.topicWrite).not.toHaveBeenCalled();
    expect((await getTopicRun("project-a", "run-a"))!.topics).toEqual([topic]);

    await saveTopicRun({ ...saved, topics: [] });
    expect((await getTopicRun("project-a", "run-b"))!.topics).toEqual([]);
    expect((await getTopicRun("project-a", "run-a"))!.topics).toEqual([topic]);
    expect(mocks.topicWrite).not.toHaveBeenCalled();
  });

  it("verifies a new definition despite numeric roundoff and returns stored geometry before publishing membership", async () => {
    const row = runRow({ id: "run-b" });
    const created = {
      ...topic,
      createdByRunId: row.id,
      centroid: [-0.003662027125082599, 1],
    };
    const persisted = {
      ...created,
      centroid: [-0.0036620271250825988, 1],
      radius: created.radius + Number.EPSILON,
    };
    mocks.runFind.mockResolvedValue(row);
    let definitionInserted = false;
    mocks.topicWrite.mockImplementation(async () => {
      definitionInserted = true;
    });
    mocks.topicFind.mockImplementation(async (_project, ids: string[]) =>
      definitionInserted && ids.includes(created.topicVersionId)
        ? [persisted]
        : [],
    );
    mocks.runUpdate.mockImplementation(async ({ data }) => ({
      ...row,
      ...data,
    }));
    const run = (await getTopicRun("project-a", row.id))!;
    const saved = await saveTopicRun({
      ...run,
      topics: [created],
      status: "completed",
    });
    expect(saved.topics).toEqual([persisted]);
    expect(mocks.topicWrite).toHaveBeenCalledWith([created]);
    expect(mocks.runUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          topicVersionIds: [created.topicVersionId],
        }),
      }),
    );
    expect(mocks.topicWrite.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.lock.mock.invocationCallOrder[0],
    );
    expect(mocks.topicFind.mock.invocationCallOrder[1]).toBeLessThan(
      mocks.runUpdate.mock.invocationCallOrder[0],
    );
  });

  it.each([
    "missing",
    "changed-name",
    "changed-metadata",
    "changed-centroid",
    "changed-radius",
    "changed-dimensions",
    "nonfinite-centroid",
    "nonfinite-radius",
    "empty-centroid",
    "sparse-centroid",
    "wrong-project",
    "insert-failed",
    "readback-missing",
  ])("does not publish a run when its definition is %s", async (failure) => {
    const row = runRow({ id: "run-b" });
    mocks.runFind.mockResolvedValue(row);
    const changes: Record<string, Partial<typeof topic>> = {
      "changed-name": { name: "Changed" },
      "changed-metadata": { metadata: { count: Number.EPSILON } },
      "changed-centroid": { centroid: [1, 1e-8] },
      "changed-radius": { radius: topic.radius + 1e-8 },
      "changed-dimensions": { centroid: [1] },
      "nonfinite-centroid": { centroid: [1, Number.NaN] },
      "nonfinite-radius": { radius: Number.POSITIVE_INFINITY },
      "empty-centroid": { centroid: [] },
      "sparse-centroid": { centroid: new Array<number>(2) },
    };
    const candidate = {
      ...topic,
      ...changes[failure],
      projectId:
        failure === "wrong-project" ? "other-project" : topic.projectId,
      createdByRunId:
        failure.startsWith("insert") || failure.startsWith("readback")
          ? row.id
          : topic.createdByRunId,
    };
    if (failure.startsWith("changed")) {
      mocks.topicFind.mockResolvedValue([topic]);
    } else {
      mocks.topicFind.mockResolvedValue(changes[failure] ? [candidate] : []);
    }
    mocks.topicWrite.mockImplementation(async () => {
      if (failure === "insert-failed") throw new Error("Insert failed");
    });
    const run = (await getTopicRun("project-a", row.id))!;
    vi.useFakeTimers();
    try {
      const saving = expect(
        saveTopicRun({
          ...run,
          topics: [candidate],
          status: "completed",
        }),
      ).rejects.toThrow();
      await vi.runAllTimersAsync();
      await saving;
    } finally {
      vi.useRealTimers();
    }
    expect(mocks.runUpdate).not.toHaveBeenCalled();
  });

  it("publishes a new definition that a lagging replica returns only on a later read", async () => {
    const row = runRow({ id: "run-b" });
    const created = { ...topic, createdByRunId: row.id };
    mocks.runFind.mockResolvedValue(row);
    mocks.topicFind
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValue([created]);
    mocks.runUpdate.mockImplementation(async ({ data }) => ({
      ...row,
      ...data,
    }));
    const run = (await getTopicRun("project-a", row.id))!;
    vi.useFakeTimers();
    try {
      const saving = saveTopicRun({
        ...run,
        topics: [created],
        status: "completed",
      });
      await vi.runAllTimersAsync();
      expect((await saving).topics).toEqual([created]);
    } finally {
      vi.useRealTimers();
    }
    expect(mocks.topicFind).toHaveBeenCalledTimes(3);
    expect(mocks.runUpdate).toHaveBeenCalled();
  });

  it("fails hydration on a definition it cannot read and reports which one", async () => {
    mocks.runFind.mockResolvedValue(
      runRow({
        id: "run-b",
        topicVersionIds: [topic.topicVersionId, "missing"],
      }),
    );
    mocks.topicFind.mockResolvedValue([topic]);
    const error = vi.spyOn(logger, "error").mockImplementation(() => logger);
    await expect(getTopicRun("project-a", "run-b")).rejects.toThrow(
      "missing definition",
    );
    expect(error).toHaveBeenCalledWith(
      "Topics run references definitions that cannot be read",
      expect.objectContaining({
        runId: "run-b",
        missingTopicVersionIds: ["missing"],
      }),
    );
  });
});

describe("getTopicRuleRefits", () => {
  it("returns per-facet last completed timestamps and latest failures while keeping rule max freshness", async () => {
    const yesterday = new Date("2026-11-16T04:15:00Z");
    const today = new Date("2026-11-17T04:15:00Z");
    const todayFailed = new Date("2026-11-17T04:18:00Z");

    mocks.ruleFindMany.mockResolvedValue([
      {
        id: "rule-oldest",
        projectId: "project-a",
        name: "Default",
        filter: [],
        sampling: 1,
        status: "ACTIVE",
        createdAt: new Date("2026-10-01T00:00:00Z"),
        updatedAt: new Date("2026-10-01T00:00:00Z"),
        assignments: [
          { evaluatorId: "intent" },
          { evaluatorId: "issues" },
          { evaluatorId: "quality" },
        ],
      },
      {
        id: "rule-second",
        projectId: "project-a",
        name: "Checkout",
        filter: [],
        sampling: 1,
        status: "ACTIVE",
        createdAt: new Date("2026-10-05T00:00:00Z"),
        updatedAt: new Date("2026-10-05T00:00:00Z"),
        assignments: [{ evaluatorId: "intent" }],
      },
    ]);

    // rule-oldest completed, rule-oldest latest terminal, rule-second completed, rule-second latest terminal
    mocks.runFindMany
      .mockResolvedValueOnce([
        { facetId: "intent", finishedAt: today },
        { facetId: "issues", finishedAt: yesterday },
      ])
      .mockResolvedValueOnce([
        {
          facetId: "intent",
          status: "completed",
          finishedAt: today,
          error: null,
        },
        {
          facetId: "issues",
          status: "failed",
          finishedAt: todayFailed,
          error: "The model returned no usable structured output.",
        },
        {
          facetId: "quality",
          status: "skipped",
          finishedAt: today,
          error: null,
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          facetId: "intent",
          status: "failed",
          finishedAt: todayFailed,
          error: "Provider rate limit reached.",
        },
      ]);

    const refits = await getTopicRuleRefits("project-a");

    expect(refits.get("rule-oldest")).toEqual({
      lastRefitAt: today,
      facets: {
        intent: { lastRefitAt: today, lastFailure: null },
        issues: {
          lastRefitAt: yesterday,
          lastFailure: {
            failedAt: todayFailed,
            error: "The model returned no usable structured output.",
          },
        },
        quality: { lastRefitAt: null, lastFailure: null },
      },
    });
    expect(refits.get("rule-second")).toEqual({
      lastRefitAt: null,
      facets: {
        intent: {
          lastRefitAt: null,
          lastFailure: {
            failedAt: todayFailed,
            error: "Provider rate limit reached.",
          },
        },
      },
    });

    // Oldest rule includes legacy runs (ruleId: null, batchActionId: null); newer rules do not.
    expect(mocks.runFindMany.mock.calls[0][0].where).toMatchObject({
      OR: [{ ruleId: "rule-oldest" }, { ruleId: null, batchActionId: null }],
    });
    expect(mocks.runFindMany.mock.calls[2][0].where).toMatchObject({
      ruleId: "rule-second",
    });
    expect(mocks.runFindMany.mock.calls[2][0].where.OR).toBeUndefined();
  });
});
