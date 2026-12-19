import { beforeEach, describe, expect, it, vi } from "vitest";
import { LangfuseNotFoundError, type FilterState } from "@langfuse/shared";

const mocks = vi.hoisted(() => ({
  listTopicFacets: vi.fn(),
  listTopicRules: vi.fn(),
  getTopicRule: vi.fn(),
  listTopicAnalysisExecutions: vi.fn(),
  listTopicAnalysisHeaders: vi.fn(),
  readTopicExecution: vi.fn(),
  getCurrentTopicMapRows: vi.fn(),
  getTopicRuns: vi.fn(),
  getTopicRunRows: vi.fn(),
  getTopicTraceUnitTimeRange: vi.fn(),
  getTopicCreatorRunIds: vi.fn(),
}));
vi.mock("@langfuse/shared/topics/server", () => mocks);
const readers = vi.hoisted(() => ({
  listCurrentTopicSummaries: vi.fn(),
  listCurrentTopicAssignments: vi.fn(),
  getTopicResultCounts: vi.fn(),
}));
vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...readers,
}));

import {
  getPublicTopic,
  getPublicTopicFacet,
  getPublicTopicMap,
  listPublicTopicAssignments,
  listPublicTopicFacets,
  listPublicTopicMaps,
  listPublicTopics,
  listPublicTopicSummaries,
} from "@/src/features/topics/server/publicApi";
import { StructuredPublicApiError } from "@/src/features/public-api/types/structuredPublicApiError";

const projectId = "project-a";
const window = {
  fromTimestamp: new Date("2026-10-13T00:00:00Z"),
  toTimestamp: new Date("2026-10-20T00:00:00Z"),
};

const facet = (id: string, name: string, isBuiltIn = true) => ({
  id,
  projectId,
  name,
  description: `${name} facet`,
  isBuiltIn,
  versions: [
    {
      projectId,
      facetId: id,
      version: 2,
      prompt: `${name} prompt`,
      createdAt: "2026-10-01T00:00:00.000Z",
    },
  ],
});

const definition = (topicId: string, name: string, runId: string) => ({
  topicVersionId: `${topicId}-${runId}`,
  projectId,
  topicId,
  createdByRunId: runId,
  createdAt: "2026-10-18T00:00:00.000Z",
  labels: [],
  name,
  description: `${name} description`,
  centroid: [],
  radius: 0,
  representativeSummaries: [],
});

const issuesRun = {
  id: "run-2",
  projectId,
  facetId: "issues",
  facetVersion: 2,
  status: "completed",
  createdAt: "2026-10-18T00:00:00.000Z",
  startedAt: null,
  finishedAt: "2026-10-18T03:00:00.000Z",
  config: {},
  error: null,
  topics: [
    definition("timeouts", "Tool call timeouts", "run-2"),
    // Reused unchanged from the previous run.
    definition("refunds", "Refund loops", "run-1"),
  ],
};
const oldRun = {
  ...issuesRun,
  id: "run-1",
  topics: [definition("retired", "Retired topic", "run-1")],
};

// The stored row: topic ids without definitions.
const runRow = ({ topics, finishedAt, ...run }: typeof issuesRun) => ({
  ...run,
  finishedAt: new Date(finishedAt),
  topicVersionIds: topics.map(({ topicVersionId }) => topicVersionId),
});

const makeRule = (overrides: Record<string, unknown> = {}) => ({
  id: "rule-1",
  projectId,
  name: "Support",
  enabled: true,
  filter: [],
  sampling: 1,
  facetIds: ["issues"],
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-02T00:00:00.000Z",
  ...overrides,
});

const makeSnapshot = (
  id: string,
  label: string,
  opts: {
    from?: Date;
    to?: Date;
    status?: string;
    runId?: string | null;
    facetIds?: string[];
    nonApplicable?: number;
    insufficientInput?: number;
  } = {},
) => {
  const facetIds = opts.facetIds ?? ["issues"];
  return {
    id,
    projectId,
    status: opts.status ?? "completed",
    phase: "done",
    createdAt: "2026-10-10T00:00:00.000Z",
    updatedAt: "2026-10-10T01:00:00.000Z",
    error: null,
    input: {
      operation: "update" as const,
      projectId,
      requestId: `req-${id}`,
      facets: facetIds.map((facetId) => ({ facetId, version: 2 })),
      embeddingConfig: { embeddingDimensions: 1024 },
      timeRange: {
        from: opts.from ?? new Date("2026-09-01T00:00:00Z"),
        to: opts.to ?? new Date("2026-09-08T00:00:00Z"),
      },
      exploratory: false,
      analysis: {
        label,
        filter: [],
        seed: "topics-analysis",
        summarize: { limit: 500, selection: "latest" as const },
      },
    },
    facets: facetIds.map((facetId) => ({
      facetId,
      facetVersion: 2,
      outcome: "published" as const,
      runId: opts.runId === undefined ? `snap-run-${id}` : opts.runId,
      error: null,
      counts: {
        requested: 10,
        complete: 8,
        nonApplicable: opts.nonApplicable ?? 1,
        insufficientInput: opts.insufficientInput ?? 1,
        failed: 0,
        assigned: 6,
        outlier: 2,
      },
    })),
  };
};

describe("unstable Topics public API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listTopicFacets.mockResolvedValue([
      facet("issues", "Issues"),
      facet("custom", "Custom Facet", false),
    ]);
    mocks.listTopicRules.mockResolvedValue([makeRule()]);
    mocks.getTopicRule.mockImplementation(async (_, id: string) =>
      id === "rule-1" ? makeRule() : null,
    );
    mocks.listTopicAnalysisExecutions.mockResolvedValue([]);
    // Headers mirror whatever executions a test stores.
    mocks.listTopicAnalysisHeaders.mockImplementation(async () =>
      (await mocks.listTopicAnalysisExecutions(projectId)).map(
        (execution: ReturnType<typeof makeSnapshot>) => ({
          id: execution.id,
          label: execution.input.analysis.label,
          status: execution.status,
        }),
      ),
    );
    mocks.readTopicExecution.mockResolvedValue(null);
    mocks.getTopicRuns.mockImplementation(async (_, ids: string[]) =>
      [oldRun, issuesRun].filter((run) => ids.includes(run.id)),
    );
    mocks.getTopicRunRows.mockImplementation(async (_, ids: string[]) =>
      ids.map((id) => ({
        id,
        status: "completed",
        facetVersion: 2,
        finishedAt: null,
        topicVersionIds: [],
      })),
    );
    mocks.getCurrentTopicMapRows.mockResolvedValue([
      { ruleId: "rule-1", run: runRow(issuesRun) },
    ]);
    readers.getTopicResultCounts.mockImplementation(async ({ facets }) =>
      facets.map(
        ({ facetId, runId }: { facetId: string; runId: string | null }) => ({
          facetId,
          total: facetId === "issues" ? 7 : 0,
          usable: 0,
          awaiting: facetId === "issues" ? 1 : 0,
          assigned: facetId === "issues" ? 3 : 0,
          outliers: facetId === "issues" ? 1 : 0,
          notApplicable: facetId === "issues" ? 1 : 0,
          insufficientInput: facetId === "issues" ? 1 : 0,
          emptyInput: facetId === "issues" ? 2 : 0,
          inputTooLarge: facetId === "issues" ? 1 : 0,
          topics:
            facetId === "issues" && runId === "run-2"
              ? [
                  {
                    topicId: "timeouts",
                    topicVersionId: "timeouts-run-2",
                    runId: "run-2",
                    count: 2,
                  },
                ]
              : [],
        }),
      ),
    );
  });

  it("leaves parent topics out of the topic list, the topic lookup and the map's topic count", async () => {
    const run = {
      ...issuesRun,
      config: { hierarchy: { parents: 1 } },
      topics: [
        ...issuesRun.topics,
        { ...definition("group", "Tooling", "run-2"), type: "parent" },
      ],
    };
    mocks.getTopicRuns.mockResolvedValue([run]);
    mocks.getCurrentTopicMapRows.mockResolvedValue([
      { ruleId: "rule-1", run: runRow(run) },
    ]);
    mocks.getTopicCreatorRunIds.mockResolvedValue([]);

    const topics = await listPublicTopics({
      projectId,
      ...window,
      orderBy: "traceCount.desc",
      page: 1,
      limit: 50,
    });
    expect(topics.data.map(({ stableId }) => stableId).sort()).toEqual([
      "refunds",
      "timeouts",
    ]);
    await expect(
      getPublicTopic({ projectId, topicStableId: "group", ...window }),
    ).rejects.toThrow(LangfuseNotFoundError);
    const maps = await listPublicTopicMaps({ projectId, page: 1, limit: 50 });
    expect(maps.data[0].facets[0].topicCount).toBe(2);
  });

  it("lists unified live maps and snapshots with top-level filters", async () => {
    const snap = makeSnapshot("exec-1", "Gold tier customers");
    mocks.listTopicAnalysisExecutions.mockImplementation(
      async (_, ids?: string[]) =>
        !ids || ids.includes(snap.id) ? [snap] : [],
    );
    mocks.readTopicExecution.mockImplementation(async (_, id: string) =>
      id === "exec-1" ? snap : null,
    );

    const all = await listPublicTopicMaps({
      projectId,
      page: 1,
      limit: 50,
    });
    expect(all.data).toEqual([
      {
        id: "live_rule-1",
        kind: "live",
        name: "Support",
        enabled: true,
        status: null,
        filter: [],
        sampling: 1,
        window: null,
        facetIds: ["issues"],
        lastRefitAt: new Date("2026-10-18T03:00:00.000Z"),
        createdAt: new Date("2026-10-01T00:00:00.000Z"),
        updatedAt: new Date("2026-10-02T00:00:00.000Z"),
        facets: [
          {
            facetId: "issues",
            facetName: "Issues",
            facetVersion: 2,
            clusteringRunId: "run-2",
            outcome: null,
            completedAt: new Date("2026-10-18T03:00:00.000Z"),
            topicCount: 2,
          },
        ],
      },
      {
        id: "snapshot_exec-1",
        kind: "snapshot",
        name: "Gold tier customers",
        enabled: null,
        status: "completed",
        filter: [],
        sampling: null,
        window: {
          from: new Date("2026-09-01T00:00:00Z"),
          to: new Date("2026-09-08T00:00:00Z"),
        },
        facetIds: ["issues"],
        lastRefitAt: null,
        createdAt: new Date("2026-10-10T00:00:00.000Z"),
        updatedAt: new Date("2026-10-10T01:00:00.000Z"),
        facets: [
          {
            facetId: "issues",
            facetName: "Issues",
            facetVersion: 2,
            clusteringRunId: "snap-run-exec-1",
            outcome: "published",
            completedAt: null,
            topicCount: 0,
          },
        ],
      },
    ]);

    // A missing definition cannot fail the listing: it reads none.
    expect(mocks.getTopicRuns).not.toHaveBeenCalled();

    // An unfinished snapshot run reports no run yet.
    mocks.getTopicRunRows.mockResolvedValueOnce([
      { ...runRow(issuesRun), id: "snap-run-exec-1", status: "running" },
    ]);
    const running = await listPublicTopicMaps({
      projectId,
      page: 1,
      limit: 50,
    });
    expect(running.data[1].facets[0]).toMatchObject({
      clusteringRunId: null,
      completedAt: null,
      topicCount: 0,
    });

    const onlySnapshots = await listPublicTopicMaps({
      projectId,
      kind: "snapshot",
      name: "gold tier customers",
      page: 1,
      limit: 50,
    });
    expect(onlySnapshots.data.map(({ id }) => id)).toEqual(["snapshot_exec-1"]);

    const enabledLive = await listPublicTopicMaps({
      projectId,
      enabled: true,
      page: 1,
      limit: 50,
    });
    expect(enabledLive.data.map(({ id }) => id)).toEqual(["live_rule-1"]);

    await expect(
      getPublicTopicMap({ projectId, mapId: "live_rule-1" }),
    ).resolves.toMatchObject({ id: "live_rule-1", kind: "live" });
    await expect(
      getPublicTopicMap({ projectId, mapId: "snapshot_exec-1" }),
    ).resolves.toMatchObject({ id: "snapshot_exec-1", kind: "snapshot" });
    await expect(
      getPublicTopicMap({ projectId, mapId: "rule-1" }),
    ).rejects.toThrow(LangfuseNotFoundError);
  });

  it("lists active facets by default with liveMapIds and filters case-insensitively", async () => {
    const active = await listPublicTopicFacets({
      projectId,
      page: 1,
      limit: 50,
    });
    expect(active.data).toEqual([
      {
        id: "issues",
        name: "Issues",
        description: "Issues facet",
        isBuiltIn: true,
        active: true,
        liveMapIds: ["live_rule-1"],
        version: 2,
        prompt: "Issues prompt",
      },
    ]);
    expect(active.meta).toEqual({
      page: 1,
      limit: 50,
      totalItems: 1,
      totalPages: 1,
    });

    const inactive = await listPublicTopicFacets({
      projectId,
      active: false,
      page: 1,
      limit: 50,
      filter: [
        {
          type: "string",
          column: "name",
          operator: "contains",
          value: "FACET",
        },
      ],
    });
    expect(inactive.data.map(({ id, active }) => ({ id, active }))).toEqual([
      { id: "custom", active: false },
    ]);

    await expect(
      getPublicTopicFacet({ projectId, facetId: "custom" }),
    ).resolves.toMatchObject({ id: "custom", active: false, liveMapIds: [] });
    await expect(
      getPublicTopicFacet({ projectId, facetId: "missing" }),
    ).rejects.toThrow(LangfuseNotFoundError);
  });

  it("lists no active facets or topics when the project has no live maps", async () => {
    mocks.listTopicRules.mockResolvedValue([]);
    mocks.getCurrentTopicMapRows.mockResolvedValue([
      { ruleId: null, run: runRow(issuesRun) },
    ]);
    const facets = await listPublicTopicFacets({
      projectId,
      page: 1,
      limit: 50,
    });
    expect(facets.data).toEqual([]);
    const topics = await listPublicTopics({
      projectId,
      ...window,
      orderBy: "traceCount.desc",
      page: 1,
      limit: 50,
    });
    expect(topics).toMatchObject({ facets: [], data: [] });
  });

  it("rejects unknown filter columns with the allowed columns", async () => {
    const error = await listPublicTopicFacets({
      projectId,
      page: 1,
      limit: 50,
      filter: [
        { type: "string", column: "constructor", operator: "=", value: "x" },
      ],
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StructuredPublicApiError);
    expect(error).toMatchObject({
      httpCode: 400,
      code: "invalid_query",
      details: {
        column: "constructor",
        allowedValues: ["id", "name", "description", "isBuiltIn", "active"],
      },
    });
  });

  it("lists current-map topics with serving clusteringRunId, trace counts, and per-status facet counts", async () => {
    const result = await listPublicTopics({
      projectId,
      ...window,
      orderBy: "traceCount.desc",
      page: 1,
      limit: 50,
    });
    expect(readers.getTopicResultCounts).toHaveBeenCalledExactlyOnceWith({
      projectId,
      window: { from: window.fromTimestamp, to: window.toTimestamp },
      // A single live map is rule-scoped too: snapshots summarize its facets as well.
      facets: [
        {
          facetId: "issues",
          version: 2,
          runId: issuesRun.id,
          ruleId: "rule-1",
        },
      ],
    });
    expect(result.window).toEqual({
      from: window.fromTimestamp,
      to: window.toTimestamp,
    });
    expect(result.data).toEqual([
      {
        stableId: "timeouts",
        versionId: "timeouts-run-2",
        name: "Tool call timeouts",
        description: "Tool call timeouts description",
        facet: { id: "issues", name: "Issues", version: 2 },
        mapId: "live_rule-1",
        mapKind: "live",
        mapName: "Support",
        clusteringRunId: "run-2",
        traceCount: 2,
      },
      // Reused topic carries the current serving run's clusteringRunId ("run-2"), not createdByRunId ("run-1").
      expect.objectContaining({
        stableId: "refunds",
        mapId: "live_rule-1",
        mapKind: "live",
        mapName: "Support",
        clusteringRunId: "run-2",
        traceCount: 0,
      }),
    ]);
    expect(result.facets).toEqual([
      {
        facet: { id: "issues", name: "Issues", version: 2 },
        mapId: "live_rule-1",
        mapKind: "live",
        mapName: "Support",
        clusteringRunId: "run-2",
        window: { from: window.fromTimestamp, to: window.toTimestamp },
        counts: {
          assigned: 3,
          outlier: 1,
          awaitingMap: 1,
          notApplicable: 1,
          insufficientInput: 1,
          emptyInput: 2,
          inputTooLarge: 1,
        },
      },
    ]);

    const byStableId = await listPublicTopics({
      projectId,
      ...window,
      orderBy: "name.asc",
      page: 1,
      limit: 50,
      filter: [
        {
          type: "stringOptions",
          column: "stableId",
          operator: "any of",
          value: ["refunds"],
        },
      ],
    });
    expect(byStableId.data.map(({ stableId }) => stableId)).toEqual([
      "refunds",
    ]);

    const filtered = await listPublicTopics({
      projectId,
      ...window,
      orderBy: "name.asc",
      page: 1,
      limit: 50,
      filter: [
        {
          type: "stringOptions",
          column: "facetName",
          operator: "none of",
          value: ["issues"],
        },
      ],
    });
    expect(filtered.data).toEqual([]);
    expect(filtered.facets).toEqual([]);
    expect(readers.getTopicResultCounts).toHaveBeenCalledTimes(2);
  });

  it("returns topics and rule-scoped counts for every live map sharing a facet", async () => {
    const billingRun = {
      ...issuesRun,
      id: "run-billing",
      topics: [definition("invoices", "Invoice disputes", "run-billing")],
    };
    mocks.listTopicRules.mockResolvedValue([
      makeRule({ id: "rule-1", name: "Support", facetIds: ["issues"] }),
      makeRule({ id: "rule-2", name: "Billing", facetIds: ["issues"] }),
    ]);
    mocks.getCurrentTopicMapRows.mockResolvedValue([
      { ruleId: "rule-1", run: issuesRun },
      { ruleId: "rule-2", run: billingRun },
    ]);
    mocks.getTopicRuns.mockResolvedValue([issuesRun, billingRun]);
    readers.getTopicResultCounts.mockImplementation(async ({ facets }) =>
      facets.map(
        ({ facetId, runId }: { facetId: string; runId: string | null }) => ({
          facetId,
          total: 5,
          usable: 4,
          awaiting: runId === "run-2" ? 1 : 0,
          assigned: runId === "run-2" ? 2 : 5,
          outliers: 0,
          notApplicable: 0,
          insufficientInput: 0,
          emptyInput: 0,
          inputTooLarge: 0,
          topics:
            runId === "run-2"
              ? [
                  {
                    topicId: "timeouts",
                    topicVersionId: "timeouts-run-2",
                    runId: "run-2",
                    count: 2,
                  },
                ]
              : [
                  {
                    topicId: "invoices",
                    topicVersionId: "invoices-run-billing",
                    runId: "run-billing",
                    count: 5,
                  },
                ],
        }),
      ),
    );

    const all = await listPublicTopics({
      projectId,
      ...window,
      orderBy: "traceCount.desc",
      page: 1,
      limit: 50,
    });
    expect(readers.getTopicResultCounts).toHaveBeenCalledWith({
      projectId,
      window: { from: window.fromTimestamp, to: window.toTimestamp },
      facets: [
        { facetId: "issues", version: 2, runId: "run-2", ruleId: "rule-1" },
        {
          facetId: "issues",
          version: 2,
          runId: "run-billing",
          ruleId: "rule-2",
        },
      ],
    });
    expect(
      all.data.map(({ stableId, mapId, mapName, traceCount }) => ({
        stableId,
        mapId,
        mapName,
        traceCount,
      })),
    ).toEqual([
      {
        stableId: "invoices",
        mapId: "live_rule-2",
        mapName: "Billing",
        traceCount: 5,
      },
      {
        stableId: "timeouts",
        mapId: "live_rule-1",
        mapName: "Support",
        traceCount: 2,
      },
      {
        stableId: "refunds",
        mapId: "live_rule-1",
        mapName: "Support",
        traceCount: 0,
      },
    ]);
    expect(
      all.facets.map(({ mapId, clusteringRunId }) => [mapId, clusteringRunId]),
    ).toEqual([
      ["live_rule-1", "run-2"],
      ["live_rule-2", "run-billing"],
    ]);

    const onlyBilling = await listPublicTopics({
      projectId,
      ...window,
      mapName: "billing",
      orderBy: "traceCount.desc",
      page: 1,
      limit: 50,
    });
    expect(
      onlyBilling.data.map(({ stableId, mapId }) => [stableId, mapId]),
    ).toEqual([["invoices", "live_rule-2"]]);
  });

  it("excludes snapshots by default and resolves snapshots with their fixed windows on mapId/mapName/mapKind", async () => {
    const snap1Window = {
      from: new Date("2026-09-01T00:00:00Z"),
      to: new Date("2026-09-08T00:00:00Z"),
    };
    const snap2Window = {
      from: new Date("2026-09-08T00:00:00Z"),
      to: new Date("2026-09-15T00:00:00Z"),
    };
    const snap1 = makeSnapshot("exec-1", "Weekly review", {
      ...snap1Window,
      runId: "snap-run-1",
      nonApplicable: 3,
      insufficientInput: 2,
    });
    const snap2 = makeSnapshot("exec-2", "Weekly review", {
      ...snap2Window,
      runId: "snap-run-2",
    });
    const snapRun1 = {
      ...issuesRun,
      id: "snap-run-1",
      topics: [definition("snap-t1", "Enterprise onboarding", "snap-run-1")],
    };
    const snapRun2 = {
      ...issuesRun,
      id: "snap-run-2",
      topics: [definition("snap-t2", "SSO errors", "snap-run-2")],
    };
    mocks.listTopicAnalysisExecutions.mockResolvedValue([snap1, snap2]);
    mocks.getTopicRuns.mockImplementation(async (_, ids: string[]) =>
      [issuesRun, snapRun1, snapRun2].filter((run) => ids.includes(run.id)),
    );
    readers.getTopicResultCounts.mockImplementation(async ({ facets }) =>
      facets.map(
        ({ facetId, runId }: { facetId: string; runId: string | null }) => {
          const topicsByRun: Record<
            string,
            {
              topicId: string;
              topicVersionId: string;
              runId: string;
              count: number;
            }[]
          > = {
            "snap-run-1": [
              {
                topicId: "snap-t1",
                topicVersionId: "snap-t1-snap-run-1",
                runId: "snap-run-1",
                count: 9,
              },
            ],
            "snap-run-2": [
              {
                topicId: "snap-t2",
                topicVersionId: "snap-t2-snap-run-2",
                runId: "snap-run-2",
                count: 4,
              },
            ],
          };
          return {
            facetId,
            total: 0,
            usable: 0,
            awaiting: 0,
            assigned: runId === "snap-run-1" ? 9 : 4,
            outliers: 1,
            notApplicable: 0,
            insufficientInput: 0,
            emptyInput: 0,
            inputTooLarge: 0,
            topics: (runId && topicsByRun[runId]) || [],
          };
        },
      ),
    );

    // Default (no map params): live maps only, snapshots not loaded.
    const defaultResult = await listPublicTopics({
      projectId,
      ...window,
      orderBy: "traceCount.desc",
      page: 1,
      limit: 50,
    });
    expect(mocks.listTopicAnalysisExecutions).not.toHaveBeenCalled();
    expect(defaultResult.facets.every((f) => f.mapKind === "live")).toBe(true);

    // Single snapshot by a case-insensitive mapId: auto-defaults to its fixed window and skips summary counts.
    const singleSnap = await listPublicTopics({
      projectId,
      mapId: "SNAPSHOT_exec-1",
      orderBy: "traceCount.desc",
      page: 1,
      limit: 50,
    });
    expect(singleSnap.window).toEqual(snap1Window);
    expect(readers.getTopicResultCounts).toHaveBeenLastCalledWith({
      projectId,
      window: snap1Window,
      facets: [
        {
          facetId: "issues",
          version: 2,
          runId: "snap-run-1",
          skipSummaryCounts: true,
        },
      ],
    });
    expect(singleSnap.facets[0]).toMatchObject({
      mapId: "snapshot_exec-1",
      mapKind: "snapshot",
      mapName: "Weekly review",
      clusteringRunId: "snap-run-1",
      window: snap1Window,
      counts: {
        assigned: 9,
        outlier: 1,
        awaitingMap: 0,
        notApplicable: 3,
        insufficientInput: 2,
        emptyInput: 0,
        inputTooLarge: 0,
      },
    });

    // Duplicate mapName spanning 2 distinct windows: returns both maps with top-level window: null.
    const duplicateName = await listPublicTopics({
      projectId,
      mapName: "weekly review",
      orderBy: "traceCount.desc",
      page: 1,
      limit: 50,
    });
    expect(duplicateName.window).toBeNull();
    expect(
      duplicateName.data.map(({ stableId, mapId, traceCount }) => [
        stableId,
        mapId,
        traceCount,
      ]),
    ).toEqual([
      ["snap-t1", "snapshot_exec-1", 9],
      ["snap-t2", "snapshot_exec-2", 4],
    ]);
    expect(duplicateName.facets.map((f) => [f.mapId, f.window])).toEqual([
      ["snapshot_exec-1", snap1Window],
      ["snapshot_exec-2", snap2Window],
    ]);

    // getPublicTopic finds the snapshot through the run that created the topic, even past the newest 100.
    mocks.listTopicAnalysisHeaders.mockResolvedValue([]);
    mocks.getTopicCreatorRunIds.mockResolvedValue(["snap-run-1"]);
    mocks.getTopicRunRows.mockImplementation(async (_, ids: string[]) =>
      ids.map((id) => ({
        id,
        status: "completed",
        batchActionId: id === "snap-run-1" ? "exec-1" : null,
        facetVersion: 2,
        finishedAt: null,
        topicVersionIds: [],
      })),
    );
    const resolvedSnapTopic = await getPublicTopic({
      projectId,
      topicStableId: "snap-t1",
    });
    expect(resolvedSnapTopic).toMatchObject({
      stableId: "snap-t1",
      mapId: "snapshot_exec-1",
      mapKind: "snapshot",
      inCurrentMap: true,
      window: snap1Window,
    });
  });

  it("resolves a named snapshot outside the newest 200 and clips it to a single bound", async () => {
    const snap = makeSnapshot("exec-old", "Old review", { runId: "run-2" });
    // The capped listing no longer holds it; the by-id read and the uncapped headers do.
    mocks.listTopicAnalysisExecutions.mockImplementation(
      async (_, ids?: string[]) => (ids?.includes("exec-old") ? [snap] : []),
    );
    mocks.listTopicAnalysisHeaders.mockResolvedValue([
      { id: "exec-old", label: "Old review", status: "completed" },
    ]);
    const read = (bounds: { fromTimestamp?: Date; toTimestamp?: Date }) =>
      listPublicTopics({
        projectId,
        mapId: "snapshot_exec-old",
        ...bounds,
        orderBy: "traceCount.desc",
        page: 1,
        limit: 50,
      });

    const clipped = await read({
      fromTimestamp: new Date("2026-09-05T00:00:00Z"),
    });
    const clippedWindow = {
      from: new Date("2026-09-05T00:00:00Z"),
      to: new Date("2026-09-08T00:00:00Z"),
    };
    expect(clipped.window).toEqual(clippedWindow);
    expect(clipped.data.map(({ stableId }) => stableId)).toContain("timeouts");

    // A bound outside the snapshot matches nothing instead of failing.
    const outside = await read({
      toTimestamp: new Date("2026-08-01T00:00:00Z"),
    });
    expect(outside).toMatchObject({ window: null, facets: [], data: [] });

    // Bounds covering the whole snapshot keep its stored skip counts.
    const whole = await read({
      fromTimestamp: new Date("2026-08-25T00:00:00Z"),
      toTimestamp: new Date("2026-09-10T00:00:00Z"),
    });
    expect(whole.facets[0].counts).toMatchObject({
      notApplicable: 1,
      insufficientInput: 1,
    });

    // Found by name too, and result lists clip it to a single bound.
    readers.listCurrentTopicSummaries.mockResolvedValue({ rows: [] });
    const summaries = await listPublicTopicSummaries({
      projectId,
      plan: null,
      orderBy: "timestamp.desc",
      limit: 10,
      truncateSummaries: false,
      mapName: "old review",
      fromTimestamp: new Date("2026-09-05T00:00:00Z"),
    });
    expect(summaries.window).toEqual(clippedWindow);

    // A snapshot scope matching nothing reads nothing, without the live window's cap.
    const missing = { mapName: "missing", plan: null, limit: 10 };
    await expect(
      listPublicTopicSummaries({
        projectId,
        ...missing,
        orderBy: "timestamp.desc",
        truncateSummaries: false,
        fromTimestamp: new Date("2026-08-01T00:00:00Z"),
      }),
    ).resolves.toMatchObject({ data: [] });
    expect(
      (
        await listPublicTopics({
          projectId,
          mapName: "missing",
          orderBy: "traceCount.desc",
          page: 1,
          limit: 50,
        })
      ).window,
    ).toBeNull();

    // A failed run's partial topics stay hidden, without hydrating its definitions.
    mocks.getTopicRunRows.mockResolvedValue([
      { ...runRow(issuesRun), status: "failed" },
    ]);
    mocks.getTopicRuns.mockImplementation(async (_, ids: string[]) => {
      if (ids.length > 0) throw new Error("missing topic definitions");
      return [];
    });
    expect((await read({})).data).toEqual([]);
    // Nor do its partial summaries.
    await listPublicTopicSummaries({
      projectId,
      plan: null,
      orderBy: "timestamp.desc",
      limit: 10,
      truncateSummaries: false,
      mapId: "snapshot_exec-old",
    });
    expect(readers.listCurrentTopicSummaries).toHaveBeenLastCalledWith(
      expect.objectContaining({
        summaryScope: { ruleIds: [], executionIds: [] },
      }),
    );
  });

  it("rejects windows longer than 30 days", async () => {
    await expect(
      listPublicTopics({
        projectId,
        fromTimestamp: new Date("2026-01-01T00:00:00Z"),
        toTimestamp: new Date("2026-10-01T00:00:00Z"),
        orderBy: "traceCount.desc",
        page: 1,
        limit: 50,
      }),
    ).rejects.toMatchObject({ httpCode: 400, code: "invalid_query" });
    await expect(
      listPublicTopics({
        projectId,
        fromTimestamp: new Date(Date.now() - 31 * 86_400_000),
        orderBy: "traceCount.desc",
        page: 1,
        limit: 50,
      }),
    ).rejects.toMatchObject({ httpCode: 400, code: "invalid_query" });
  });

  it("gets topics of the current map by stable id", async () => {
    await expect(
      getPublicTopic({ projectId, topicStableId: "timeouts", ...window }),
    ).resolves.toMatchObject({
      stableId: "timeouts",
      mapId: "live_rule-1",
      clusteringRunId: "run-2",
      inCurrentMap: true,
      traceCount: 2,
    });
    for (const topicStableId of ["retired", "unknown"])
      await expect(
        getPublicTopic({ projectId, topicStableId, ...window }),
      ).rejects.toThrow(LangfuseNotFoundError);
  });

  describe("summaries and assignments", () => {
    const listQuery = {
      projectId,
      plan: null,
      ...window,
      orderBy: "timestamp.desc" as const,
      limit: 2,
    };
    const timestamp = new Date("2026-10-19T10:00:00.000Z");
    const createdAt = new Date("2026-10-19T12:00:00.000Z");
    const next = { timestamp, traceId: "t1", facetId: "issues" };

    beforeEach(() => {
      readers.listCurrentTopicSummaries.mockResolvedValue({
        rows: [
          {
            traceId: "t1",
            facetId: "issues",
            facetVersion: 2,
            traceName: "agent",
            environment: "production",
            timestamp,
            state: "complete",
            summary: "t1 summary",
            summaryTruncated: false,
            createdAt,
          },
        ],
        next,
      });
      readers.listCurrentTopicAssignments.mockResolvedValue({
        rows: [
          {
            traceId: "t1",
            facetId: "issues",
            facetVersion: 2,
            timestamp,
            status: "assigned",
            topicId: "refunds",
            topicVersionId: "refunds-run-1",
            runId: "run-2",
            createdAt,
          },
        ],
      });
    });

    it("translates a topic name that only another live map has", async () => {
      const billingRun = {
        ...issuesRun,
        id: "run-3",
        topics: [definition("invoices", "Invoice disputes", "run-3")],
      };
      mocks.listTopicRules.mockResolvedValue([
        makeRule({ id: "rule-1", name: "Support" }),
        makeRule({ id: "rule-2", name: "Billing" }),
      ]);
      mocks.getCurrentTopicMapRows.mockResolvedValue([
        { ruleId: "rule-1", run: issuesRun },
        { ruleId: "rule-2", run: billingRun },
      ]);
      mocks.getTopicRuns.mockResolvedValue([issuesRun, billingRun]);
      await listPublicTopicAssignments({
        ...listQuery,
        topicName: "Invoice disputes",
      });
      expect(readers.listCurrentTopicAssignments).toHaveBeenCalledWith(
        expect.objectContaining({
          conditions: [
            {
              column: "topicId",
              match: { operator: "any of", values: ["invoices"] },
            },
          ],
        }),
      );
    });

    it("reports each assignment's map metadata and narrows by mapId or mapName", async () => {
      mocks.listTopicRules.mockResolvedValue([
        makeRule({ id: "rule-1", name: "Support" }),
        makeRule({ id: "rule-2", name: "Billing" }),
      ]);
      mocks.getCurrentTopicMapRows.mockResolvedValue([
        { ruleId: "rule-1", run: { id: "run-1", facetId: "issues" } },
        { ruleId: "rule-2", run: { id: "run-2", facetId: "issues" } },
      ]);
      const assigned = {
        traceId: "t1",
        facetId: "issues",
        facetVersion: 2,
        timestamp,
        status: "outlier",
        topicId: null,
        topicVersionId: null,
        createdAt,
      };
      readers.listCurrentTopicAssignments.mockResolvedValue({
        rows: [
          { ...assigned, runId: "run-1" },
          { ...assigned, runId: "run-2" },
        ],
      });
      const all = await listPublicTopicAssignments(listQuery);
      expect(
        all.data.map(({ mapId, mapKind, mapName, clusteringRunId }) => [
          mapId,
          mapKind,
          mapName,
          clusteringRunId,
        ]),
      ).toEqual([
        ["live_rule-1", "live", "Support", "run-1"],
        ["live_rule-2", "live", "Billing", "run-2"],
      ]);

      await listPublicTopicAssignments({
        ...listQuery,
        mapId: "live_rule-2",
      });
      expect(readers.listCurrentTopicAssignments).toHaveBeenLastCalledWith(
        expect.objectContaining({ publishedRunIds: ["run-2"] }),
      );
    });

    it("reads several live maps in one default window while the clock ticks", async () => {
      mocks.listTopicRules.mockResolvedValue([
        makeRule({ id: "rule-1", name: "Support" }),
        makeRule({ id: "rule-2", name: "Billing" }),
      ]);
      // Every `new Date()` lands a millisecond later.
      const RealDate = Date;
      let tick = RealDate.now();
      vi.stubGlobal(
        "Date",
        class extends RealDate {
          constructor(value?: number | string | Date) {
            super(value ?? tick++);
          }
        },
      );
      try {
        await expect(
          listPublicTopicSummaries({
            projectId,
            plan: null,
            orderBy: "timestamp.desc",
            limit: 10,
            truncateSummaries: false,
          }),
        ).resolves.toMatchObject({ data: expect.any(Array) });
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("requires a mapId or timestamps when matched maps cover different windows", async () => {
      const snaps = Array.from({ length: 2 }, (_, idx) =>
        makeSnapshot(`exec-${idx + 1}`, "Weekly review", {
          from: new Date(`2026-09-0${idx + 1}T00:00:00Z`),
          to: new Date(`2026-09-0${idx + 2}T00:00:00Z`),
          runId: `snap-run-${idx + 1}`,
        }),
      );
      mocks.listTopicAnalysisExecutions.mockResolvedValue(snaps);
      const list = (bounds: { fromTimestamp?: Date; toTimestamp?: Date }) =>
        listPublicTopicAssignments({
          projectId,
          plan: null,
          mapName: "Weekly review",
          orderBy: "timestamp.desc",
          limit: 10,
          ...bounds,
        });

      await expect(list({})).rejects.toMatchObject({
        httpCode: 400,
        code: "invalid_query",
        details: {
          column: "mapId",
          allowedValues: ["snapshot_exec-1", "snapshot_exec-2"],
        },
      });
      const bounded = {
        from: new Date("2026-09-01T00:00:00Z"),
        to: new Date("2026-09-03T00:00:00Z"),
      };
      await expect(
        list({ fromTimestamp: bounded.from, toTimestamp: bounded.to }),
      ).resolves.toMatchObject({ window: bounded });
      expect(readers.listCurrentTopicAssignments).toHaveBeenCalledWith(
        expect.objectContaining({
          window: bounded,
          publishedRunIds: ["snap-run-1", "snap-run-2"],
        }),
      );
    });

    it("translates map, topic, and facet filters and passes summaryScope on summaries", async () => {
      const result = await listPublicTopicSummaries({
        ...listQuery,
        mapId: "live_rule-1",
        topicName: "TOOL CALL TIMEOUTS",
        assignmentStatus: "assigned",
        truncateSummaries: true,
        filter: [
          {
            type: "datetime",
            column: "createdAt",
            operator: ">=",
            value: createdAt,
          },
          {
            type: "stringOptions",
            column: "state",
            operator: "any of",
            value: ["complete", "empty_input", "input_too_large"],
          },
        ],
      });
      expect(readers.listCurrentTopicSummaries).toHaveBeenCalledWith({
        projectId,
        window: { from: window.fromTimestamp, to: window.toTimestamp },
        facetIds: ["issues"],
        conditions: [
          {
            column: "createdAt",
            match: { operator: ">=", value: createdAt },
          },
          {
            column: "state",
            match: {
              operator: "any of",
              values: ["complete", "empty_input", "input_too_large"],
            },
          },
          {
            column: "topicId",
            match: { operator: "any of", values: ["timeouts"] },
          },
          {
            column: "assignmentStatus",
            match: { operator: "any of", values: ["assigned"] },
          },
        ],
        orderBy: "timestamp.desc",
        limit: 2,
        cursor: undefined,
        publishedRunIds: ["run-2"],
        summaryScope: { ruleIds: ["rule-1"], executionIds: [] },
        windowScopes: undefined,
        truncateSummaries: true,
      });
      expect(result.data).toEqual([
        {
          traceId: "t1",
          traceName: "agent",
          environment: "production",
          timestamp,
          facetId: "issues",
          facetName: "Issues",
          facetVersion: 2,
          state: "complete",
          summary: "t1 summary",
          summaryTruncated: false,
          createdAt,
        },
      ]);
      expect(result.meta.cursor).toEqual(expect.any(String));
    });

    it("names an assignment's topic from the run that assigned it and accepts createdAt and topicStableId filters", async () => {
      mocks.getTopicRuns.mockResolvedValue([issuesRun]);
      const result = await listPublicTopicAssignments({
        ...listQuery,
        topicStableId: "refunds",
        filter: [
          {
            type: "datetime",
            column: "createdAt",
            operator: ">=",
            value: createdAt,
          },
        ],
      });
      expect(readers.listCurrentTopicAssignments).toHaveBeenCalledWith(
        expect.objectContaining({
          conditions: [
            {
              column: "createdAt",
              match: { operator: ">=", value: createdAt },
            },
            {
              column: "topicId",
              match: { operator: "any of", values: ["refunds"] },
            },
          ],
        }),
      );
      expect(result.data).toEqual([
        {
          traceId: "t1",
          timestamp,
          facetId: "issues",
          facetName: "Issues",
          facetVersion: 2,
          mapId: "live_rule-1",
          mapKind: "live",
          mapName: "Support",
          clusteringRunId: "run-2",
          status: "assigned",
          topic: {
            stableId: "refunds",
            versionId: "refunds-run-1",
            name: "Refund loops",
          },
          createdAt,
        },
      ]);
      expect(result.meta).toEqual({ cursor: null });
    });

    it("reads a trace id lookup without a window at the traces' own time", async () => {
      const now = new Date("2026-10-20T00:00:00Z");
      vi.useFakeTimers({ now, toFake: ["Date"] });
      const traceRange = {
        from: new Date("2026-08-01T10:00:00Z"),
        to: new Date("2026-08-01T10:00:00.001Z"),
      };
      mocks.getTopicTraceUnitTimeRange.mockResolvedValue(traceRange);
      try {
        const result = await listPublicTopicAssignments({
          ...listQuery,
          fromTimestamp: undefined,
          toTimestamp: undefined,
          traceId: "old-trace",
        });
        expect(mocks.getTopicTraceUnitTimeRange).toHaveBeenCalledWith(
          projectId,
          ["old-trace"],
          { from: new Date(now.getTime() - 93 * 86_400_000), to: now },
        );
        expect(readers.listCurrentTopicAssignments).toHaveBeenCalledWith(
          expect.objectContaining({ window: traceRange }),
        );
        expect(result.window).toEqual(traceRange);
      } finally {
        vi.useRealTimers();
      }
    });

    it("caps the window at 30 days and floors it at the plan's data access", async () => {
      const now = new Date("2026-10-20T00:00:00Z");
      vi.useFakeTimers({ now, toFake: ["Date"] });
      try {
        await expect(
          listPublicTopicAssignments({
            ...listQuery,
            fromTimestamp: new Date("2026-09-19T00:00:00Z"),
            toTimestamp: now,
          }),
        ).rejects.toMatchObject({ httpCode: 400, code: "invalid_query" });

        const to = new Date("2026-10-01T00:00:00Z");
        const result = await listPublicTopicAssignments({
          ...listQuery,
          plan: "cloud:hobby",
          fromTimestamp: new Date("2026-09-10T00:00:00Z"),
          toTimestamp: to,
        });
        const hobbyFloor = new Date(now.getTime() - 30 * 86_400_000);
        expect(result.window).toEqual({ from: hobbyFloor, to });
        expect(readers.listCurrentTopicAssignments).toHaveBeenCalledWith(
          expect.objectContaining({ window: { from: hobbyFloor, to } }),
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("rejects too many trace ids before looking up their time range", async () => {
      await expect(
        listPublicTopicSummaries({
          ...listQuery,
          fromTimestamp: undefined,
          toTimestamp: undefined,
          truncateSummaries: false,
          filter: [
            {
              type: "stringOptions",
              column: "traceId",
              operator: "any of",
              value: Array.from({ length: 101 }, (_, i) => `t${i}`),
            },
          ],
        }),
      ).rejects.toMatchObject({ httpCode: 400, code: "invalid_query" });
      expect(mocks.getTopicTraceUnitTimeRange).not.toHaveBeenCalled();
    });

    it("returns nothing without reading when a topic name matches nothing", async () => {
      const result = await listPublicTopicAssignments({
        ...listQuery,
        topicName: "No such topic",
      });
      expect(result).toEqual({
        window: { from: window.fromTimestamp, to: window.toTimestamp },
        data: [],
        meta: { cursor: null },
      });
      expect(readers.listCurrentTopicAssignments).not.toHaveBeenCalled();
    });

    const condition = (
      column: string,
      operator: "any of" | "none of",
      value: string[],
    ): FilterState[number] => ({
      type: "stringOptions",
      column,
      operator,
      value,
    });

    it.each<[string, FilterState]>([
      ["an unknown column", [condition("tags", "any of", [])]],
      ["an unknown state", [condition("state", "any of", ["summarized"])]],
      [
        "a negated assignment status",
        [condition("assignmentStatus", "none of", ["assigned"])],
      ],
      [
        "an unsupported type for the column",
        [{ type: "string", column: "traceId", operator: "=", value: "t1" }],
      ],
      [
        "the dropped summary text filter",
        [
          {
            type: "string",
            column: "summary",
            operator: "contains",
            value: "x",
          },
        ],
      ],
      [
        "more than 100 trace ids",
        [
          condition(
            "traceId",
            "any of",
            Array.from({ length: 101 }, (_, i) => `t${i}`),
          ),
        ],
      ],
      [
        "too many conditions",
        Array.from({ length: 21 }, () =>
          condition("traceId", "any of", ["t1"]),
        ),
      ],
    ])("rejects %s", async (_, filter) => {
      await expect(
        listPublicTopicSummaries({
          ...listQuery,
          truncateSummaries: false,
          filter,
        }),
      ).rejects.toMatchObject({ httpCode: 400, code: "invalid_query" });
      expect(readers.listCurrentTopicSummaries).not.toHaveBeenCalled();
    });
  });
});
