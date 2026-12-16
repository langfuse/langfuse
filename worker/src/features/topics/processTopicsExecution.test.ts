import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { LangfuseNotFoundError } from "@langfuse/shared";
import type {
  TopicAssignment,
  TopicEmbeddingConfig,
  TopicExecution,
  TopicFacetVersion,
  TopicFacetRef,
  TopicRun,
  TopicSummary,
  TopicTimeRange,
} from "@langfuse/shared/topics";
import {
  getTopicClusteringSummaries,
  TOPICS_TEXT_VERSION,
} from "@langfuse/shared/topics/server";
import { recordIncrement } from "@langfuse/shared/src/server";
import {
  topicExecutionInputSchema,
  topicFacetLabels,
} from "@langfuse/shared/topics";
import { createRequire } from "node:module";
import { env as sharedEnv } from "@langfuse/shared/src/env";
import { TOPICS_NUMERIC_VERSION } from "./numeric";
import { TopicsProviderUnavailable } from "./provider-error";
const { topicSourceKey } = vi.hoisted(() => ({
  topicSourceKey: (
    row: Pick<
      TopicSummary,
      "projectId" | "facetId" | "facetVersion" | "traceId" | "sessionId"
    >,
  ) =>
    JSON.stringify([
      row.projectId,
      row.facetId,
      row.facetVersion,
      row.traceId ?? row.sessionId,
    ]),
}));
const state = vi.hoisted(() => ({
  windowAssignment: vi.fn(async (_projectId: string, _runId: string) => {}),
  executions: new Map<string, TopicExecution>(),
  summaries: new Map<string, TopicSummary>(),
  runs: new Map<string, TopicRun>(),
  assignments: new Map<string, TopicAssignment>(),
  facets: new Map<string, TopicFacetVersion>(),
  shuttingDown: false,
  visible: true,
  hiddenSources: 0,
  resultReads: vi.fn(),
  assignmentWrites: vi.fn(),
  saveExecution: vi.fn(),
  name: vi.fn(),
  judge: vi.fn(),
  hierarchy: vi.fn(),
  sampleNaming: false,
  numeric: vi.fn(),
  enabled: true,
  blockedAt: null as Date | null,
  ruleDeleted: false,
  ruleLookupError: null as Error | null,
}));
// Replayed refits fail their run with a conditional update on the run row.
vi.mock("@langfuse/shared/src/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/src/db")>()),
  prisma: {
    topicClusteringRun: {
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; status: string };
          data: { status: TopicRun["status"]; error: string; finishedAt: Date };
        }) => {
          const run = state.runs.get(where.id);
          if (run?.status !== where.status) return { count: 0 };
          state.runs.set(where.id, {
            ...run,
            ...data,
            finishedAt: data.finishedAt.toISOString(),
          });
          return { count: 1 };
        },
      ),
      deleteMany: vi.fn(
        async ({
          where,
        }: {
          where: { projectId: string; batchActionId?: string };
        }) => {
          let count = 0;
          for (const [id, run] of state.runs.entries()) {
            if (
              run.projectId === where.projectId &&
              (where.batchActionId === undefined ||
                run.batchActionId === where.batchActionId)
            ) {
              state.runs.delete(id);
              count += 1;
            }
          }
          return { count };
        },
      ),
    },
  },
}));
vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/src/server")>()),
  recordIncrement: vi.fn(),
  recordDistribution: vi.fn(),
}));
const facet: TopicFacetVersion = {
  projectId: "project",
  facetId: "facet",
  version: 1,
  prompt: "Describe the interaction intent.",
  createdAt: "2026-01-01T00:00:00.000Z",
};

vi.mock("@langfuse/shared/topics/server", async (importOriginal) => {
  // The Topics text render is real code, not a dependency to stub.
  const {
    prepareAssembledTopicTranscript,
    renderStoredTopicText,
    TOPICS_TEXT_VERSION,
    facetLabelsEnabled,
  } = await importOriginal<typeof import("@langfuse/shared/topics/server")>();
  return {
    prepareAssembledTopicTranscript,
    renderStoredTopicText,
    TOPICS_TEXT_VERSION,
    facetLabelsEnabled,
    topicAnalysisCohort: async () => ({
      traces: { query: "SELECT '' AS id LIMIT 0", params: {} },
      sample: { seed: "seed", limit: 20_000 },
    }),
    getTopicTextResponseMetadata: () => undefined,
    checkUnsetTopicModelParams: async (models: unknown) => models,
    enqueueTopicWindowAssignment: state.windowAssignment,
    // A refit's rule selects every trace unless the test marks it deleted.
    getTopicRule: async () => {
      if (state.ruleLookupError) throw state.ruleLookupError;
      return state.ruleDeleted ? null : { filter: [] };
    },
    getTopicsModels: async (projectId: string) => {
      const slot = (name: string, model: string) => ({
        slot: name,
        provider: "openai",
        adapter: "openai",
        model,
        connection: { secretKey: "encrypted" },
      });
      return {
        projectId,
        enabled: state.enabled,
        blockedAt: state.blockedAt,
        summary: slot("summary", "gpt-4.1-nano"),
        embedding: {
          ...slot("embedding", "eu.cohere.embed-v4:0"),
          dimensions: 256,
        },
        clustering: slot("clustering", "gpt-5.6-terra"),
      };
    },
    readTopicExecution: async (_project: string, id: string) => {
      const execution = state.executions.get(id);
      return execution ? structuredClone(execution) : null;
    },
    writeTopicExecution: async (execution: TopicExecution) => {
      await state.saveExecution(execution);
      if (!state.executions.has(execution.id))
        throw new LangfuseNotFoundError("Topics execution does not exist.");
      state.executions.set(execution.id, structuredClone(execution));
    },
    getTopicFacetVersion: async (
      _project: string,
      facetId: string,
      version: number,
    ) => state.facets.get(`${facetId}/${version}`) ?? null,
    listTopicFacets: async () =>
      [...state.facets.values()].map((version) => ({
        id: version.facetId,
        projectId: version.projectId,
        name: version.facetId,
        description: "",
        isBuiltIn: false,
        versions: [version],
        outputConfig: {
          clustering: { mode: "per_label" },
          display: { hiddenLabels: [] },
        },
      })),
    createTopicRun: async (
      input: Pick<
        TopicRun,
        | "projectId"
        | "facetId"
        | "facetVersion"
        | "config"
        | "ruleId"
        | "batchActionId"
      >,
    ) => pendingRun({ ...input, id: `generated-run-${state.runs.size}` }),
    getPublishedTopicRun: async (_project: string, facetId: string) =>
      [...state.runs.values()]
        .filter((run) => run.status === "completed" && run.facetId === facetId)
        .sort(
          (a, b) =>
            a.facetVersion - b.facetVersion ||
            a.createdAt.localeCompare(b.createdAt),
        )
        .at(-1) ?? null,
    // Maps written before rules belong to the rule.
    getTopicRuleMap: async (
      projectId: string,
      ruleId: string,
      facetId: string,
    ) =>
      [...state.runs.values()]
        .filter(
          (run) =>
            run.projectId === projectId &&
            run.status === "completed" &&
            run.facetId === facetId &&
            !run.batchActionId &&
            (run.ruleId ?? ruleId) === ruleId,
        )
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .at(-1) ?? null,
    getTopicClusteringSummaries: vi.fn(
      async (
        projectId: string,
        facetId: string,
        facetVersion: number,
        embeddingConfig: TopicEmbeddingConfig,
        timeRange: TopicTimeRange,
      ) =>
        [...state.summaries.values()]
          .filter(
            (row) =>
              row.projectId === projectId &&
              row.facetId === facetId &&
              row.facetVersion === facetVersion &&
              row.traceId !== null &&
              row.state === "complete" &&
              row.embeddingModel === embeddingConfig.embeddingModel &&
              row.embedding.length === embeddingConfig.embeddingDimensions &&
              inTimeRange(row, timeRange),
          )
          .sort((a, b) =>
            a.traceId < b.traceId ? -1 : a.traceId > b.traceId ? 1 : 0,
          ),
    ),
    getSampledTopicClusteringSummaries: async (
      projectId: string,
      facet: TopicFacetRef,
      embeddingConfig: TopicEmbeddingConfig,
      timeRange: TopicTimeRange,
    ) => ({
      timeRange,
      summaries: [...state.summaries.values()]
        .filter(
          (row) =>
            row.projectId === projectId &&
            row.facetId === facet.facetId &&
            row.facetVersion === facet.version &&
            row.traceId !== null &&
            row.state === "complete" &&
            row.embeddingModel === embeddingConfig.embeddingModel &&
            row.embedding.length === embeddingConfig.embeddingDimensions &&
            inTimeRange(row, timeRange),
        )
        .sort((a, b) => b.unitStartTime.localeCompare(a.unitStartTime)),
    }),
    getTopicRun: async (_project: string, id: string) =>
      state.runs.get(id) ?? null,
    readTopicRunTraceIds: async (
      projectId: string,
      facet: TopicFacetRef,
      runId: string,
      timeRange: TopicTimeRange,
    ) =>
      [...state.assignments.values()]
        .filter(
          (row) =>
            row.projectId === projectId &&
            row.facetId === facet.facetId &&
            row.facetVersion === facet.version &&
            row.runId === runId &&
            row.origin === "initial" &&
            row.traceId !== null &&
            inTimeRange(row, timeRange),
        )
        .map((row) => row.traceId),
    readTopicMapAssignments: async (
      projectId: string,
      facet: TopicFacetRef,
      runId: string,
      timeRange: TopicTimeRange,
    ) =>
      [...state.assignments.values()].filter(
        (row) =>
          row.projectId === projectId &&
          row.facetId === facet.facetId &&
          row.facetVersion === facet.version &&
          row.runId === runId &&
          row.origin === "initial" &&
          inTimeRange(row, timeRange),
      ),
    saveTopicRun: async (run: TopicRun) => {
      if (!state.runs.has(run.id))
        throw new LangfuseNotFoundError(
          "Run not found or facet version mismatch.",
        );
      state.runs.set(run.id, structuredClone(run));
      return structuredClone(run);
    },
    writeTopicAssignments: async (rows: TopicAssignment[]) => {
      await state.assignmentWrites(rows);
      rows.forEach((row) =>
        state.assignments.set(
          JSON.stringify([topicSourceKey(row), row.runId, row.origin]),
          row,
        ),
      );
    },
    readUntilVisible: <T>(
      _check: string,
      _context: unknown,
      read: () => Promise<T>,
    ) => read(),
    TopicAssignmentVisibilityError: class extends Error {
      readonly name = "TopicAssignmentVisibilityError";
    },
    countTopicAssignmentSources: async (
      projectId: string,
      facet: TopicFacetRef,
      runId: string,
      timeRange: TopicTimeRange,
    ) => {
      if (!state.visible) return 0;
      const sources = new Set(
        [...state.assignments.values()]
          .filter(
            (row) =>
              row.projectId === projectId &&
              row.facetId === facet.facetId &&
              row.facetVersion === facet.version &&
              row.runId === runId &&
              row.origin === "initial" &&
              inTimeRange(row, timeRange),
          )
          .map(topicSourceKey),
      );
      return Math.max(0, sources.size - state.hiddenSources);
    },
    readTopicAssignments: async (
      projectId: string,
      facet: TopicFacetRef,
      sources: Pick<TopicSummary, "traceId" | "sessionId">[],
      runId: string,
      timeRange: TopicTimeRange,
    ) => {
      state.resultReads("assignments");
      if (!state.visible) return [];
      return [...state.assignments.values()].filter(
        (row) =>
          row.projectId === projectId &&
          row.facetId === facet.facetId &&
          row.facetVersion === facet.version &&
          row.runId === runId &&
          sources.some((source) => source.traceId === row.traceId) &&
          inTimeRange(row, timeRange),
      );
    },
  };
});
vi.mock("./llm/models", () => ({
  prepareTopicNamingGroup: async (
    group: {
      members: { summary: string }[];
      contrasts: { id: string; summary: string }[];
    },
    _seed: string,
    shorterEvidence: boolean,
  ) => {
    const members = state.sampleNaming
      ? group.members
          .toReversed()
          .filter((_, index) => index === 2 || index === 4)
      : group.members;
    return {
      // Citation IDs are opaque to the caller; packing can skip candidates.
      members: members.map((source, index) => ({
        id: state.sampleNaming ? `selected-${index}` : `m${index + 1}`,
        summary: source.summary,
        source,
      })),
      totalMemberCount: group.members.length,
      sampled: state.sampleNaming,
      shorterEvidence,
    };
  },
  nameTopicGroup: (_models: unknown, ...args: unknown[]) => state.name(...args),
  mergeJudgeCall: (_models: unknown, ...args: unknown[]) =>
    state.judge(...args),
  hierarchyCall: (_models: unknown, ...args: unknown[]) =>
    state.hierarchy(...args),
}));
vi.mock("./refitShutdown", () => ({
  topicRefitsStopping: () => state.shuttingDown,
}));
vi.mock("./numeric", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./numeric")>()),
  // Stubs return only the fit; the profile is the runner's concern.
  runTopicClustering: async (...args: unknown[]) => ({
    profile: { steps: {}, wallMs: 0, cpuMs: null, cpuModel: null, cores: 1 },
    ...(await state.numeric(...args)),
  }),
}));

import {
  processTopicRuleRefit,
  processTopicUpdateExecution,
} from "./processTopicsExecution";
import { TopicsFitKilled } from "./numeric";

function inTimeRange(
  row: Pick<TopicSummary, "unitStartTime">,
  timeRange: TopicTimeRange,
) {
  const timestamp = new Date(row.unitStartTime);
  return timestamp >= timeRange.from && timestamp < timeRange.to;
}

/** Stores complete summaries; trace `i` embeds into group 0 below 50 (and at 100), else group 1. */
function seedSummaries(
  count: number,
  traceIds = Array.from({ length: count }, (_, i) => `trace${i}`),
  facets = [facet],
  projectId = "project",
) {
  for (const selected of facets)
    for (const traceId of traceIds) {
      const i = Number(traceId.replace("trace", ""));
      const embedding = Array.from({ length: 256 }, () => 0);
      if (i === 101) embedding[2] = 1;
      else {
        embedding[i < 50 || i === 100 ? 0 : 1] = 1;
        embedding[3] = Math.sin(i) * 0.03;
      }
      const summary: TopicSummary = {
        projectId,
        facetId: selected.facetId,
        facetVersion: selected.version,
        traceId,
        sessionId: "session",
        triggerType: "rule",
        ruleIds: [],
        executionId: null,
        unitStartTime: "2026-01-01T00:00:00.000Z",
        environment: "production",
        traceName: "Customer support",
        state: "complete",
        summary: traceId,
        embedding,
        transcriptId: "revision",
        transcriptVersion: TOPICS_TEXT_VERSION,
        transcriptBytes: 0,
        summaryModel: "gpt-4.1-nano",
        embeddingModel: "eu.cohere.embed-v4:0",
        providedUsageDetails: {},
        usageDetails: {},
        providedCostDetails: {},
        costDetails: {},
        createdAt: new Date().toISOString(),
        metadata: {},
      };
      state.summaries.set(topicSourceKey(summary), summary);
    }
}

function pendingRun(
  input: Pick<
    TopicRun,
    "id" | "projectId" | "facetId" | "facetVersion" | "config"
  > &
    Partial<Pick<TopicRun, "ruleId" | "batchActionId">>,
): TopicRun {
  const run: TopicRun = {
    ...input,
    status: "pending",
    startedAt: null,
    createdAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
    topics: [],
  };
  state.runs.set(run.id, structuredClone(run));
  return run;
}

function execution(
  id: string,
  count: number,
  facets = [facet],
  projectId = "project",
): TopicExecution {
  facets.forEach((selected) =>
    state.facets.set(`${selected.facetId}/${selected.version}`, selected),
  );
  const input = topicExecutionInputSchema.parse({
    projectId,
    requestId: id,
    operation: "update",
    facets: facets.map(({ facetId, version }) => ({ facetId, version })),
    embeddingConfig: {
      embeddingModel: "eu.cohere.embed-v4:0",
      embeddingDimensions: 256,
    },
    timeRange: {
      from: new Date("2026-01-01T00:00:00.000Z"),
      to: new Date("2026-01-08T00:00:00.000Z"),
    },
    analysis: { label: "Snapshot", filter: [], seed: "seed" },
  });
  return {
    id,
    projectId,
    input,
    status: "queued",
    phase: "queued",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    facets: facets.map((selected) => ({
      facetId: selected.facetId,
      facetVersion: selected.version,
      outcome: "pending",
      runId: pendingRun({
        id: `run-${id}-${selected.facetId}-${selected.version}`,
        projectId,
        facetId: selected.facetId,
        facetVersion: selected.version,
        config: {},
      }).id,
      error: null,
      counts: {
        requested: count,
        complete: 0,
        nonApplicable: 0,
        insufficientInput: 0,
        failed: 0,
        assigned: 0,
        outlier: 0,
      },
    })),
    error: null,
  };
}

// Experimental projects also get parent topics once a map has six leaves.
const leaves = (run: TopicRun) =>
  run.topics.filter((topic) => topic.type !== "parent");

async function updateSelection(id: string, projectId = "project") {
  state.executions.set(id, execution(id, 0, [facet], projectId));
  await processTopicUpdateExecution({ projectId, executionId: id });
}

// Only a rule refit continues a map: hand the published maps to the rule, then refit each facet.
async function refitContinuing(
  id: string,
  facets = [facet],
  projectId = "project",
  config: Record<string, unknown> = {},
) {
  for (const run of state.runs.values())
    if (run.projectId === projectId && run.status === "completed")
      Object.assign(run, { ruleId: "rule", batchActionId: null });
  for (const selected of facets) {
    const runId = facets.length > 1 ? `${id}-${selected.facetId}` : id;
    state.runs.set(runId, {
      ...pendingRun({
        id: runId,
        projectId,
        facetId: selected.facetId,
        facetVersion: selected.version,
        config: {
          embeddingModel: "eu.cohere.embed-v4:0",
          dimensions: 256,
          timeRange: {
            from: "2026-01-01T00:00:00.000Z",
            to: "2026-01-08T00:00:00.000Z",
          },
          ...config,
        },
      }),
      ruleId: "rule",
    });
    await processTopicRuleRefit({ projectId, runId });
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  state.executions.clear();
  state.summaries.clear();
  state.runs.clear();
  state.assignments.clear();
  state.facets.clear();
  state.visible = true;
  state.hiddenSources = 0;
  state.sampleNaming = false;
  state.enabled = true;
  state.blockedAt = null;
  state.ruleDeleted = false;
  state.ruleLookupError = null;
  state.numeric.mockImplementation(async (vectors: number[][]) => ({
    status: "complete",
    labels: vectors.map((vector) =>
      vector[0] > 0.5 ? 0 : vector[1] > 0.5 ? 1 : -1,
    ),
    coordinates: vectors.map((vector) => vector.slice(0, 2)),
  }));
  state.name.mockImplementation(
    async (group: { members: { id: string; summary: string }[] }) => ({
      output: {
        name: `Topic ${group.members[0].summary}`,
        description: "Observed member interactions.",
        evidenceSummaryIds: [group.members[0].id],
      },
    }),
  );
});

describe("Topics execution", () => {
  it("honors a pause after enqueue even for small-sample nightly fits, but permits explicit refreshes until blocked", async () => {
    seedSummaries(100);
    state.enabled = false;
    await updateSelection("snapshot");
    expect(state.executions.get("snapshot")?.status).toBe("completed");
    await refitContinuing("nightly", [facet], "project", { refresh: true });
    expect(state.runs.get("nightly")?.status).toBe("skipped");
    expect(recordIncrement).toHaveBeenCalledWith(
      "langfuse.topics.rule_fits",
      1,
      { outcome: "skipped", trigger: "automatic" },
    );

    const manual = { refresh: true, manualRefresh: true };
    await refitContinuing("manual", [facet], "project", manual);
    expect(state.runs.get("manual")?.status).toBe("completed");
    state.blockedAt = new Date();
    await refitContinuing("blocked", [facet], "project", manual);
    expect(state.runs.get("blocked")?.status).toBe("failed");
    await updateSelection("blocked-snapshot");
    expect(state.executions.get("blocked-snapshot")?.status).toBe("failed");
  });

  it("fails the pending discovery run when loading its cohort fails, preserving the published map", async () => {
    seedSummaries(100);
    await updateSelection("published");
    const published = [...state.runs.values()].at(-1)!;
    state.numeric.mockClear();
    state.name.mockClear();
    vi.mocked(getTopicClusteringSummaries).mockRejectedValueOnce(
      new Error("Clustering cohort exceeds capacity"),
    );

    await updateSelection("capacity-failure");

    const failed = state.executions.get("capacity-failure")!;
    expect(failed.status).toBe("completed_with_errors");
    expect(failed.facets[0].outcome).toBe("failed");
    expect(state.runs.get(failed.facets[0].runId!)).toMatchObject({
      status: "failed",
      error: "Clustering cohort exceeds capacity",
      finishedAt: expect.any(String),
    });
    expect(state.runs.get(published.id)).toEqual(published);
    expect(state.numeric).not.toHaveBeenCalled();
    expect(state.name).not.toHaveBeenCalled();
  });

  it("publishes filtered naming groups and later retries their labels without changing membership", async () => {
    const facets = [facet, { ...facet, facetId: "sibling" }];
    seedSummaries(100, undefined, facets);
    state.name.mockImplementationOnce(
      async (_group, _metadata, _conflict, onCost) => {
        onCost?.({ naming_input: 0.001, total: 0.001 });
        throw new TopicsProviderUnavailable(
          "The model filtered this response.",
          "content_filter",
        );
      },
    );
    state.executions.set("filtered", execution("filtered", 0, facets));

    await processTopicUpdateExecution({
      projectId: "project",
      executionId: "filtered",
    });

    const completed = state.executions.get("filtered")!;
    expect(completed).toMatchObject({
      status: "completed_with_errors",
      facets: [
        {
          outcome: "published",
          error: expect.any(String),
          counts: { assigned: 100, outlier: 0, failed: 0 },
        },
        {
          outcome: "published",
          error: null,
          counts: { assigned: 100, outlier: 0, failed: 0 },
        },
      ],
    });
    expect(state.name).toHaveBeenCalledTimes(4);
    const published = state.runs.get(completed.facets[0].runId!)!;
    expect(published.status).toBe("completed");
    expect(published.topics).toHaveLength(2);
    const placeholder = published.topics.find(
      (topic) => topic.metadata.namingFailure === "content_filter",
    )!;
    const named = published.topics.find((topic) => topic !== placeholder)!;
    expect(placeholder).toMatchObject({
      costDetails: { naming_input: 0.001, total: 0.001 },
      name: expect.any(String),
      description: expect.stringMatching(/filter/i),
    });
    expect(placeholder.name).not.toBe(named.name);
    // Definition readback must match after metadata passes through JSON storage.
    expect(JSON.parse(JSON.stringify(placeholder))).toStrictEqual(placeholder);
    const assignments = [...state.assignments.values()].filter(
      (row) => row.runId === published.id,
    );
    expect(assignments).toHaveLength(100);
    for (const topic of published.topics)
      expect(
        assignments.filter((row) => row.topicId === topic.topicId),
      ).toHaveLength(50);

    state.name.mockClear();
    await refitContinuing("retry-label", facets);

    expect(state.name).toHaveBeenCalledOnce();
    const retried = state.runs.get(`retry-label-${facet.facetId}`)!;
    expect(retried.status).toBe("completed");
    expect(retried.topics).toContainEqual(named);
    const relabeled = retried.topics.find(
      (topic) => topic.topicId === placeholder.topicId,
    )!;
    expect(relabeled.metadata.namingFailure).toBeUndefined();
    expect(relabeled.topicVersionId).not.toBe(placeholder.topicVersionId);
    // Same members; the refit recomputes the geometry up to float roundoff.
    relabeled.centroid.forEach((value, index) =>
      expect(value).toBeCloseTo(placeholder.centroid[index], 9),
    );
    expect(relabeled.radius).toBeCloseTo(placeholder.radius, 9);
    const membership = (runId: string) =>
      [...state.assignments.values()]
        .filter((row) => row.runId === runId)
        .map(({ traceId, topicId }) => `${traceId}:${topicId}`)
        .sort();
    expect(membership(retried.id)).toEqual(membership(published.id));
  });

  it("tolerates isolated naming timeouts only in a continued map, where the topic keeps its previous name", async () => {
    // Twelve separate groups, so one failure stays below the outage bound.
    seedSummaries(120);
    for (const [i, summary] of [...state.summaries.values()].entries()) {
      summary.embedding.fill(0);
      summary.embedding[i % 12] = 1;
      summary.embedding[20] = Math.sin(i) * 0.03;
    }
    state.numeric.mockImplementation(async (vectors: number[][]) => ({
      status: "complete",
      labels: vectors.map((vector) => vector.findIndex((value) => value > 0.5)),
      coordinates: vectors.map((vector) => vector.slice(0, 2)),
    }));
    const timeout = () =>
      new TopicsProviderUnavailable("Naming timed out", "timeout");
    const shift = () => {
      for (const summary of state.summaries.values())
        summary.embedding[20] += 0.001;
    };

    // A snapshot is never named again, so one timeout fails it and it stays resumable.
    state.name.mockRejectedValueOnce(timeout());
    await updateSelection("snapshot");
    expect([...state.runs.values()].at(-1)).toMatchObject({
      status: "failed",
      error: "Naming timed out",
    });

    await updateSelection("first");
    const first = [...state.runs.values()].at(-1)!;
    expect(first.topics).toHaveLength(12);

    shift();
    state.name.mockRejectedValueOnce(timeout());
    await refitContinuing("second");
    const second = [...state.runs.values()].at(-1)!;
    expect(second.status).toBe("completed");
    expect(second.error).toBe(
      "Naming failed for 1 topic, which kept the previous name.",
    );
    expect(second.topics).toHaveLength(12);
    expect(
      second.topics.filter(
        (topic) =>
          topic.createdByRunId === second.id &&
          first.topics.some(
            (old) => old.topicId === topic.topicId && old.name === topic.name,
          ),
      ).length,
    ).toBeGreaterThanOrEqual(1);
    expect(second.topics.map((topic) => topic.name)).not.toContainEqual(
      expect.stringMatching(/^Unnamed topic/),
    );

    // More failures than the bound mean the model is down: the published map stays.
    shift();
    state.name
      .mockRejectedValueOnce(timeout())
      .mockRejectedValueOnce(timeout());
    await refitContinuing("third");
    expect([...state.runs.values()].at(-1)).toMatchObject({
      status: "failed",
      error: "Naming timed out",
    });
    expect(state.runs.get(second.id)?.status).toBe("completed");
  });

  it("restarts a failed update with fresh membership and naming while preserving the published map", async () => {
    seedSummaries(100);
    await updateSelection("published");
    const published = [...state.runs.values()].at(-1)!;
    for (const summary of state.summaries.values()) summary.embedding[4] = 0.75;
    const naming = state.name.getMockImplementation()!;
    state.name
      .mockImplementationOnce(naming)
      .mockRejectedValueOnce(
        new TopicsProviderUnavailable("Naming unavailable", "configuration"),
      );
    await updateSelection("retry");
    const failed = [...state.runs.values()].at(-1)!;
    expect(failed.status).toBe("failed");
    expect(state.runs.get(published.id)?.status).toBe("completed");
    seedSummaries(1, ["trace100"]);
    await processTopicUpdateExecution({
      projectId: "project",
      executionId: "retry",
    });
    const retried = [...state.runs.values()].at(-1)!;
    expect(retried.id).not.toBe(failed.id);
    expect(retried.status).toBe("completed");
    expect(
      [...state.assignments.values()].filter(
        (row) => row.runId === retried.id && row.origin === "initial",
      ),
    ).toHaveLength(101);
    expect(state.numeric).toHaveBeenCalledTimes(3);
    expect(state.name).toHaveBeenCalledTimes(6);
  });

  it("keeps discovery and retry membership inside the frozen source-time window", async () => {
    seedSummaries(100);
    const summaries = [...state.summaries.values()];
    summaries[0].unitStartTime = "2025-12-31T23:59:59.999Z";
    summaries[1].unitStartTime = "2026-01-08T00:00:00.000Z";
    const pending = execution("bounded", 0);
    pending.input.minimumTraceCount = 3;
    state.executions.set(pending.id, pending);
    state.assignmentWrites.mockRejectedValueOnce(new Error("Insert failed"));

    await processTopicUpdateExecution({
      projectId: "project",
      executionId: pending.id,
    });
    expect(state.runs.get(pending.facets[0].runId!)?.status).toBe("failed");
    await processTopicUpdateExecution({
      projectId: "project",
      executionId: pending.id,
    });

    const published = [...state.runs.values()].at(-1)!;
    expect(published).toMatchObject({
      status: "completed",
      config: {
        timeRange: {
          from: "2026-01-01T00:00:00.000Z",
          to: "2026-01-08T00:00:00.000Z",
        },
      },
    });
    const assigned = [...state.assignments.values()].filter(
      (row) => row.runId === published.id,
    );
    expect(assigned).toHaveLength(98);
    expect(assigned.some((row) => row.traceId === summaries[0].traceId)).toBe(
      false,
    );
    expect(assigned.some((row) => row.traceId === summaries[1].traceId)).toBe(
      false,
    );
  });

  it.each([false, true])(
    "recovers completed maps after a lost acknowledgement (all outliers: %s)",
    async (outliers) => {
      seedSummaries(100);
      if (outliers)
        state.numeric.mockImplementation(async (vectors: number[][]) => ({
          status: "no_topics",
          labels: vectors.map(() => -1),
          coordinates: vectors.map(() => [0, 0]),
        }));
      state.saveExecution.mockImplementation(
        async (execution: TopicExecution) => {
          if (execution.facets[0].outcome !== "pending")
            throw new Error("Progress acknowledgement lost");
        },
      );
      await expect(updateSelection("published")).rejects.toThrow(
        "Progress acknowledgement lost",
      );
      const interrupted = state.executions.get("published")!.facets[0];
      expect(interrupted.outcome).toBe("pending");
      expect(state.runs.get(interrupted.runId!)?.status).toBe("completed");
      expect(state.assignments.size).toBe(100);
      expect([...state.assignments.values()][0].coordinates).toHaveLength(2);
      state.saveExecution.mockReset();
      await processTopicUpdateExecution({
        projectId: "project",
        executionId: "published",
      });
      expect(state.executions.get("published")?.facets[0]).toMatchObject({
        outcome: outliers ? "no_topics" : "published",
        counts: {
          requested: 100,
          complete: 100,
          assigned: outliers ? 0 : 100,
          outlier: outliers ? 100 : 0,
        },
      });
      expect(state.numeric).toHaveBeenCalledOnce();
      expect(state.name).toHaveBeenCalledTimes(outliers ? 0 : 2);
      expect(state.runs.size).toBe(1);
    },
  );

  it("does not fit or name when persisting the attempt fails", async () => {
    seedSummaries(100);
    state.saveExecution.mockImplementation(
      async (execution: TopicExecution) => {
        if (execution.phase === "clustering")
          throw new Error("Progress unavailable");
      },
    );
    await updateSelection("unregistered");
    expect(state.executions.get("unregistered")?.facets[0]).toMatchObject({
      outcome: "failed",
      error: "Progress unavailable",
    });
    expect([...state.runs.values()][0].status).toBe("pending");
    expect(state.numeric).not.toHaveBeenCalled();
    expect(state.name).not.toHaveBeenCalled();
  });

  it("maps sampled naming citations back to their scoped source references", async () => {
    state.sampleNaming = true;
    seedSummaries(100);
    await updateSelection("named");
    const topics = [...state.runs.values()].at(-1)!.topics;
    expect(topics).toHaveLength(2);
    for (const [index, [group]] of state.name.mock.calls.entries()) {
      const source = [...state.summaries.values()].find(
        (summary) => summary.summary === group.members[0].summary,
      )!;
      expect(topics[index].metadata).toMatchObject({
        effectiveMemberCount: 50,
        selectedMemberCount: 2,
        namingSampled: true,
      });
      expect(topics[index].representativeSummaries).toEqual([
        {
          facetId: source.facetId,
          facetVersion: source.facetVersion,
          traceId: source.traceId,
          sessionId: null,
        },
      ]);
    }
  });

  it("fits each label on its own only for projects with facet labels on", async () => {
    const labeled: TopicFacetVersion = {
      ...facet,
      outputDefinition: {
        labels: {
          options: [{ value: "Negative" }, { value: "Positive" }],
          shouldAllowMultipleMatches: false,
        },
      },
    };
    const labelOf = (traceId: string) =>
      Number(traceId.replace("trace", "")) % 2 ? "Negative" : "Positive";
    seedSummaries(150, undefined, [labeled]);
    for (const summary of state.summaries.values())
      summary.labels = [labelOf(summary.traceId!)];

    // Off: one fit across all summaries, as today.
    state.executions.set("off", execution("off", 0, [labeled]));
    await processTopicUpdateExecution({
      projectId: "project",
      executionId: "off",
    });
    expect(state.numeric).toHaveBeenCalledTimes(1);
    const global = [...state.runs.values()].at(-1)!;
    expect(global.config).not.toHaveProperty("clusteringMode");
    expect(global.topics.every((topic) => topic.labels.length === 0)).toBe(
      true,
    );

    // The gate reads the shared env through the package's CommonJS build.
    const gateEnv = createRequire(import.meta.url)(
      "@langfuse/shared/src/env",
    ).env;
    gateEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      state.numeric.mockClear();
      state.assignments.clear();
      state.executions.set("on", execution("on", 0, [labeled]));
      await processTopicUpdateExecution({
        projectId: "project",
        executionId: "on",
      });
      expect(state.numeric).toHaveBeenCalledTimes(2);
      const run = [...state.runs.values()].at(-1)!;
      expect(run.config.clusteringMode).toBe("per_label");
      expect(new Set(run.topics.map((topic) => topic.labels[0]))).toEqual(
        new Set(["Negative", "Positive"]),
      );
      // Every trace lands on a topic of its own label.
      const labelOfTopic = new Map(
        run.topics.map((topic) => [topic.topicVersionId, topic.labels[0]]),
      );
      const placed = [...state.assignments.values()].filter(
        (row) => row.runId === run.id && row.topicVersionId,
      );
      expect(placed.length).toBeGreaterThan(0);
      for (const row of placed)
        expect(labelOfTopic.get(row.topicVersionId!)).toBe(
          labelOf(row.traceId!),
        );
    } finally {
      gateEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("continues a small label's topics on a per-label refit", async () => {
    const labeled: TopicFacetVersion = {
      ...facet,
      outputDefinition: {
        labels: {
          options: [{ value: "Negative" }, { value: "Positive" }],
          shouldAllowMultipleMatches: false,
        },
      },
    };
    // Negative is a small label: 32 traces, two topics of 16 members each.
    seedSummaries(150, undefined, [labeled]);
    for (const summary of state.summaries.values()) {
      const i = Number(summary.traceId!.replace("trace", ""));
      summary.labels = [
        i < 16 || (i >= 50 && i < 66) ? "Negative" : "Positive",
      ];
    }
    const byLabel = (run: TopicRun, label: string) =>
      run.topics
        .filter((topic) => topic.labels[0] === label)
        .map(({ topicId, name }) => ({ topicId, name }))
        .sort((a, b) => a.topicId.localeCompare(b.topicId));
    topicFacetLabels.enabled = true;
    try {
      state.executions.set("first", execution("first", 0, [labeled]));
      await processTopicUpdateExecution({
        projectId: "project",
        executionId: "first",
      });
      const first = [...state.runs.values()].at(-1)!;
      expect(byLabel(first, "Negative")).toHaveLength(2);
      expect(byLabel(first, "Positive")).toHaveLength(2);
      state.name.mockClear();
      await refitContinuing("refit", [labeled]);
      const refit = state.runs.get("refit")!;
      expect(refit.status).toBe("completed");
      expect(byLabel(refit, "Negative")).toEqual(byLabel(first, "Negative"));
      expect(byLabel(refit, "Positive")).toEqual(byLabel(first, "Positive"));
      expect(state.name).not.toHaveBeenCalled();
    } finally {
      topicFacetLabels.enabled = false;
    }
  });

  it("starts a refit from scratch when the clustering mode changed", async () => {
    const labeled: TopicFacetVersion = {
      ...facet,
      outputDefinition: {
        labels: {
          options: [{ value: "Negative" }, { value: "Positive" }],
          shouldAllowMultipleMatches: false,
        },
      },
    };
    // Labels follow the seeded clusters, so both modes find the same members.
    seedSummaries(150, undefined, [labeled]);
    for (const summary of state.summaries.values())
      summary.labels = [
        Number(summary.traceId!.replace("trace", "")) < 50
          ? "Negative"
          : "Positive",
      ];
    state.executions.set("global", execution("global", 0, [labeled]));
    await processTopicUpdateExecution({
      projectId: "project",
      executionId: "global",
    });
    const topicIds = (id: string) =>
      [...state.runs.values()]
        .filter((run) => run.id === id || (id === "global" && !run.ruleId))
        .at(-1)!
        .topics.map((topic) => topic.topicId);
    const global = topicIds("global");

    topicFacetLabels.enabled = true;
    try {
      await refitContinuing("per-label", [labeled]);
    } finally {
      topicFacetLabels.enabled = false;
    }
    const perLabel = state.runs.get("per-label")!;
    expect(perLabel.status).toBe("completed");
    expect(perLabel.config.clusteringMode).toBe("per_label");
    expect(topicIds("per-label").filter((id) => global.includes(id))).toEqual(
      [],
    );
    expect(
      perLabel.topics.every(
        (topic) => topic.metadata.clusteringMode === "per_label",
      ),
    ).toBe(true);

    await refitContinuing("global-again", [labeled]);
    expect(state.runs.get("global-again")!.status).toBe("completed");
    expect(
      topicIds("global-again").filter((id) =>
        topicIds("per-label").includes(id),
      ),
    ).toEqual([]);
  });

  it("fits a snapshot below the standard minimum as a small sample", async () => {
    seedSummaries(40);
    const snapshot = execution("snapshot", 0);
    snapshot.input.analysis = { label: "Snapshot", filter: [], seed: "seed" };
    state.executions.set("snapshot", snapshot);

    await processTopicUpdateExecution({
      projectId: "project",
      executionId: "snapshot",
    });

    expect(state.numeric).toHaveBeenCalled();
    expect([...state.runs.values()].at(-1)).toMatchObject({
      status: "completed",
      config: { exploratory: true, minimumCount: 10, analysis: true },
    });
  });

  it.each([0, 3])(
    "recovers a skipped cohort of %s after a lost progress acknowledgement",
    async (count) => {
      seedSummaries(count);
      state.saveExecution.mockImplementation(
        async (execution: TopicExecution) => {
          if (execution.facets[0].outcome !== "pending")
            throw new Error("Progress acknowledgement lost");
        },
      );
      await expect(updateSelection("skipped")).rejects.toThrow(
        "Progress acknowledgement lost",
      );
      const interrupted = state.executions.get("skipped")!;
      expect(interrupted.facets[0].runId).toBeTruthy();
      expect(state.runs.get(interrupted.facets[0].runId!)?.status).toBe(
        "skipped",
      );
      state.saveExecution.mockReset();
      await processTopicUpdateExecution({
        projectId: "project",
        executionId: "skipped",
      });
      expect(state.executions.get("skipped")?.facets[0]).toMatchObject({
        outcome: count ? "insufficient_data" : "no_applicable_summaries",
        counts: { requested: count },
      });
      expect(state.numeric).not.toHaveBeenCalled();
      expect(state.runs.size).toBe(1);
    },
  );

  it("reuses stored definitions despite roundoff as membership grows and updates retry", async () => {
    seedSummaries(100);
    for (const summary of state.summaries.values()) summary.embedding[3] = 0;
    await updateSelection("first");
    for (const topic of [...state.runs.values()].at(-1)!.topics) {
      topic.centroid[0] += Number.EPSILON;
      topic.radius += Number.EPSILON;
    }
    const first = structuredClone([...state.runs.values()].at(-1)!);
    seedSummaries(1, ["trace100"]);
    for (const summary of state.summaries.values()) summary.embedding[3] = 0;
    state.assignmentWrites.mockRejectedValueOnce(
      new Error("Temporary failure"),
    );
    await refitContinuing("second");
    expect([...state.runs.values()].at(-1)?.status).toBe("failed");
    await refitContinuing("second-retry");
    const second = [...state.runs.values()].at(-1)!;
    expect(second.status).toBe("completed");
    expect(second.topics).toEqual(first.topics);
    expect(
      second.topics.every((topic) => topic.createdByRunId === first.id),
    ).toBe(true);
    expect(state.name).toHaveBeenCalledTimes(2);
    expect(
      [...state.assignments.values()].find(
        (row) => row.runId === second.id && row.traceId === "trace100",
      )?.topicVersionId,
    ).toBe(
      first.topics.find((topic) => topic.centroid[0] > 0.5)?.topicVersionId,
    );
    expect(state.runs.get(first.id)).toEqual({
      ...first,
      ruleId: "rule",
      batchActionId: null,
    });
  });

  it("retains only populations served by stored geometry when near-tied definitions are reused", async () => {
    seedSummaries(100);
    for (const summary of state.summaries.values()) {
      const second = summary.embedding[1] > 0.5;
      summary.embedding.fill(0);
      summary.embedding[0] = 1;
      summary.embedding[1] = second ? 3e-8 : 0;
    }
    state.numeric.mockImplementation(async (vectors: number[][]) => ({
      status: "complete",
      labels: vectors.map((vector) => (vector[1] ? 1 : 0)),
      coordinates: vectors.map((vector) => vector.slice(0, 2)),
    }));
    await updateSelection("first");
    const first = [...state.runs.values()].at(-1)!;
    expect(first.topics).toHaveLength(2);
    first.topics.find((topic) => topic.centroid[1] === 0)!.centroid[0] -=
      4 * Number.EPSILON;
    const retained = first.topics.find((topic) => topic.centroid[1] > 0)!;
    await refitContinuing("second");
    const second = [...state.runs.values()].at(-1)!;
    expect(second.topics).toEqual([retained]);
    expect(state.name).toHaveBeenCalledTimes(2);
    const assignments = [...state.assignments.values()].filter(
      (row) => row.runId === second.id,
    );
    expect(assignments).toHaveLength(100);
    expect(
      assignments.every(
        (row) => row.topicVersionId === retained.topicVersionId,
      ),
    ).toBe(true);
  });

  it.each(["centroid", "radius"] as const)(
    "creates a new version with the same stable identity, named with its previous name as context, when its %s changes",
    async (changed) => {
      seedSummaries(100);
      const members = [...state.summaries.values()].filter(
        (summary) => Number(summary.traceId?.replace("trace", "")) < 50,
      );
      members.forEach((summary, index) => {
        summary.embedding[3] = index % 2 ? 0.03 : -0.03;
      });
      await updateSelection("first");
      const first = structuredClone([...state.runs.values()].at(-1)!);
      members.forEach((summary, index) => {
        if (changed === "radius")
          summary.embedding[3] = index % 2 ? 0.04 : -0.04;
        else summary.embedding[3] += 0.001;
      });
      await refitContinuing("second");
      const second = [...state.runs.values()].at(-1)!;
      const old = first.topics.find((topic) => topic.centroid[0] > 0.5)!;
      const updated = second.topics.find(
        (topic) => topic.topicId === old.topicId,
      )!;
      expect(updated.topicVersionId).not.toBe(old.topicVersionId);
      expect(updated.createdByRunId).toBe(second.id);
      expect(updated[changed]).not.toEqual(old[changed]);
      if (changed === "radius") expect(updated.centroid).toEqual(old.centroid);
      expect(second.topics.find((topic) => topic.centroid[1] > 0.5)).toEqual(
        first.topics.find((topic) => topic.centroid[1] > 0.5),
      );
      expect(state.name).toHaveBeenCalledTimes(3);
      expect(state.name.mock.calls[2][0]).toMatchObject({
        previousTopic: { name: old.name, description: old.description },
      });
      expect(state.runs.get(first.id)).toEqual({
        ...first,
        ruleId: "rule",
        batchActionId: null,
      });
    },
  );

  it("raises the minimum topic size with the number of fitted summaries", async () => {
    seedSummaries(16_000);
    await updateSelection("large");

    expect(state.numeric).toHaveBeenLastCalledWith(
      expect.any(Array),
      expect.objectContaining({ minClusterSize: 16 }),
    );
  });

  it("with the claim rule, keeps every previous topic and adds only a novel, unclaimed fit topic", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      seedSummaries(100);
      await updateSelection("first");
      const first = structuredClone([...state.runs.values()].at(-1)!);
      expect(first.topics).toHaveLength(2);

      // The refit splits the first group in two and finds a new, separate group.
      seedSummaries(
        20,
        Array.from({ length: 20 }, (_, i) => `trace${102 + i}`),
      );
      for (const [i, summary] of [...state.summaries.values()].entries())
        if (i >= 100) {
          summary.embedding.fill(0);
          summary.embedding[2] = 1;
          summary.embedding[3] = Math.sin(i) * 0.03;
        }
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector) =>
          vector[2] > 0.5 ? 2 : vector[0] > 0.5 ? (vector[3] > 0 ? 0 : 3) : 1,
        ),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      await refitContinuing("second");

      const second = [...state.runs.values()].at(-1)!;
      expect(second.status).toBe("completed");
      expect(second.topics).toHaveLength(3);
      for (const topic of first.topics)
        expect(second.topics).toContainEqual(topic);
      expect(state.windowAssignment).toHaveBeenLastCalledWith(
        "project",
        second.id,
      );
      const added = second.topics.find(
        (topic) => !first.topics.some((old) => old.topicId === topic.topicId),
      )!;
      expect(added.centroid[2]).toBeGreaterThan(0.9);
      expect(state.name).toHaveBeenCalledTimes(3);
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("with the claim rule, publishes a drifted topic as a new version that keeps its traces", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      seedSummaries(100);
      await updateSelection("first");
      const first = structuredClone([...state.runs.values()].at(-1)!);
      const drifted = first.topics.find((topic) => topic.centroid[1] > 0.5)!;
      // The drifting topic is a leaf merged on an earlier refit.
      const merge = { from: ["absorbed"], names: [], score: 5 };
      state.runs
        .get(first.id)!
        .topics.find(
          (topic) => topic.topicId === drifted.topicId,
        )!.metadata.merge = merge;

      // The second group moves outside its frozen radius but stays at least 0.9 similar.
      for (const summary of state.summaries.values())
        if (summary.embedding[1] > 0.5) summary.embedding[5] = 0.4;
      await refitContinuing("second");

      const second = [...state.runs.values()].at(-1)!;
      expect(second.topics).toHaveLength(2);
      expect(second.topics).toContainEqual(
        first.topics.find((topic) => topic.centroid[0] > 0.5),
      );
      const successor = second.topics.find(
        (topic) => topic.topicId === drifted.topicId,
      )!;
      expect(successor.topicVersionId).not.toBe(drifted.topicVersionId);
      expect(successor.metadata.merge).toEqual(merge);
      expect(state.name.mock.calls[2][0]).toMatchObject({
        previousTopic: { name: drifted.name },
      });
      const assignments = [...state.assignments.values()].filter(
        (row) => row.runId === second.id,
      );
      expect(assignments.filter((row) => row.topicVersionId === null)).toEqual(
        [],
      );
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("with the claim rule, retires a topic after three refits whose fit no longer finds its pattern and whose share halved", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      seedSummaries(100);
      await updateSelection("first");
      const first = structuredClone([...state.runs.values()].at(-1)!);
      expect(first.topics).toHaveLength(2);
      // Carried topics track their peak share from the first refit under the rule.
      await refitContinuing("peak");

      // The second pattern stops: its traces move to the first, except three stray rows too few for the fit.
      const second = [...state.summaries.values()].filter(
        (summary) => summary.embedding[1] > 0.5,
      );
      for (const summary of second.slice(3)) {
        summary.embedding[1] = 0;
        summary.embedding[0] = 1;
      }
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector) => (vector[0] > 0.5 ? 0 : -1)),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      // One fit can miss a pattern, so the topic survives two misses and is retired on the third.
      for (const id of ["second", "third"]) {
        await refitContinuing(id);
        expect([...state.runs.values()].at(-1)!.topics).toEqual(first.topics);
      }
      await refitContinuing("fourth");

      const refit = [...state.runs.values()].at(-1)!;
      expect(refit.topics).toEqual([
        first.topics.find((topic) => topic.centroid[0] > 0.5),
      ]);
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("with the claim rule, does not carry a collapsed map", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      // 600 summaries in 2 topics, one holding 91%: a collapsed fit.
      seedSummaries(600);
      await updateSelection("first");
      const first = [...state.runs.values()].at(-1)!;
      expect(first.topics).toHaveLength(2);
      expect(first.config.collapsed).toBe(true);

      // The refit splits the large topic; carried, the halves would count as claimed and be dropped.
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector) =>
          vector[0] > 0.5 ? 0 : vector[3] > 0 ? 1 : 2,
        ),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      await refitContinuing("second");

      const second = [...state.runs.values()].at(-1)!;
      expect(second.topics).toHaveLength(3);
      expect(second.config.claimState).toBeUndefined();
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("with the claim rule, marks a fit of many topics collapsed when one holds 75% of at least 500 summaries", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      // 7 topics: the second group keeps about 85% in one topic and sheds 5 small ones.
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector) =>
          vector[0] > 0.5
            ? 0
            : 1 + Math.max(0, Math.ceil((vector[3] / 0.03 - 0.9) / 0.02)),
        ),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      seedSummaries(400);
      await updateSelection("small");
      expect([...state.runs.values()].at(-1)!.config.collapsed).toBe(false);

      seedSummaries(600);
      await updateSelection("large");
      const large = [...state.runs.values()].at(-1)!;
      expect(leaves(large)).toHaveLength(7);
      expect(large.config.collapsed).toBe(true);

      await refitContinuing("second");
      const second = state.runs.get("second")!;
      expect(second.config.claimState).toBeUndefined();
      expect(recordIncrement).toHaveBeenCalledWith(
        "langfuse.topics.refit_collapsed",
        1,
        { rule: "dominant_share", published: "true", per_label: "false" },
      );
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("with the claim rule, rebases a carried map onto a due fresh fit with a dominant topic and marks it collapsed", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector) =>
          vector[0] > 0.5
            ? 0
            : 1 + Math.max(0, Math.ceil((vector[3] / 0.03 - 0.9) / 0.02)),
        ),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      // Under 500 summaries the dominant topic is not flagged, so the map is carried.
      seedSummaries(300);
      await updateSelection("first");
      await refitContinuing("carried");
      expect(state.runs.get("carried")!.config.claimState).toBeDefined();

      // The cohort doubled: the rebase is due, and a dominant topic that stays in the data must not defer it.
      seedSummaries(700);
      await refitContinuing("grown");
      const grown = state.runs.get("grown")!;
      expect(grown.config.claimBase).toMatchObject({ runId: "grown" });
      expect(grown.config.claimState).toBeUndefined();
      expect(grown.config.collapsed).toBe(true);
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  describe("with the claim rule on a per-label map", () => {
    const labeled: TopicFacetVersion = {
      ...facet,
      outputDefinition: {
        labels: {
          options: [{ value: "Negative" }, { value: "Positive" }],
          shouldAllowMultipleMatches: false,
        },
      },
    };
    const index = (summary: TopicSummary) =>
      Number(summary.traceId!.replace("trace", ""));
    const label = (isNegative: (i: number) => boolean) => {
      for (const summary of state.summaries.values())
        summary.labels = [isNegative(index(summary)) ? "Negative" : "Positive"];
    };
    const firstMap = async () => {
      state.executions.set("first", execution("first", 0, [labeled]));
      await processTopicUpdateExecution({
        projectId: "project",
        executionId: "first",
      });
      return structuredClone([...state.runs.values()].at(-1)!);
    };
    const refit = async (id: string) => {
      await refitContinuing(id, [labeled]);
      return structuredClone(state.runs.get(id)!);
    };
    const of = (run: TopicRun, name: string) =>
      run.topics.filter((topic) => topic.labels[0] === name);
    const entry = (run: TopicRun, key: string, name: string) =>
      (run.config[key] as Record<string, unknown> | undefined)?.[name];
    // The second group split into 5 topics by its fourth dimension.
    const splitSecondGroup = async (vectors: number[][]) => ({
      status: "complete",
      labels: vectors.map((vector) =>
        vector[0] > 0.5
          ? 0
          : 1 + Math.min(4, Math.floor(((vector[3] + 0.03) / 0.06) * 5)),
      ),
      coordinates: vectors.map((vector) => vector.slice(0, 2)),
    });

    beforeEach(() => {
      topicFacetLabels.enabled = true;
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    });
    afterEach(() => {
      topicFacetLabels.enabled = false;
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    });

    it("carries each label's topics and adds a novel group to its label only", async () => {
      seedSummaries(100, undefined, [labeled]);
      label((i) => i % 2 === 1);
      const first = await firstMap();
      expect(of(first, "Negative")).toHaveLength(2);
      expect(of(first, "Positive")).toHaveLength(2);

      state.name.mockClear();
      const same = await refit("same");
      expect(same.topics).toEqual(first.topics);
      expect(state.name).not.toHaveBeenCalled();

      // A new, separate group appears among the Negative summaries.
      seedSummaries(
        20,
        Array.from({ length: 20 }, (_, i) => `trace${102 + i}`),
        [labeled],
      );
      for (const summary of state.summaries.values())
        if (index(summary) >= 102) {
          summary.embedding.fill(0);
          summary.embedding[2] = 1;
          summary.embedding[3] = Math.sin(index(summary)) * 0.03;
          summary.labels = ["Negative"];
        }
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector) =>
          vector[2] > 0.5 ? 2 : vector[0] > 0.5 ? 0 : 1,
        ),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      const grown = await refit("grown");
      expect(of(grown, "Positive")).toEqual(of(first, "Positive"));
      expect(of(grown, "Negative")).toHaveLength(3);
      for (const topic of of(first, "Negative"))
        expect(grown.topics).toContainEqual(topic);
    });

    it("rebases one label whose fresh fit finds far more topics and keeps carrying the other", async () => {
      // Negative: 150 summaries in 2 topics. Positive: 50 summaries in 1 topic.
      seedSummaries(200, undefined, [labeled]);
      label((i) => i < 150);
      const first = await firstMap();
      expect(of(first, "Negative")).toHaveLength(2);

      state.numeric.mockImplementation(splitSecondGroup);
      const lagging = await refit("lagging");
      expect(of(lagging, "Negative").length).toBeGreaterThan(2);
      expect(entry(lagging, "claimBase", "Negative")).toMatchObject({
        runId: "lagging",
      });
      expect(entry(lagging, "claimState", "Negative")).toBeUndefined();
      expect(of(lagging, "Positive")).toEqual(of(first, "Positive"));
      expect(entry(lagging, "claimBase", "Positive")).toMatchObject({
        runId: first.id,
      });
      expect(entry(lagging, "claimState", "Positive")).toBeDefined();
    });

    it("keeps a label under 30 summaries as one topic that continues across refits", async () => {
      // Negative: 10 summaries from both groups, enough for two small-sample topics.
      seedSummaries(100, undefined, [labeled]);
      label((i) => i < 5 || (i >= 50 && i < 55));
      const first = await firstMap();
      expect(state.numeric).toHaveBeenCalledTimes(1);
      expect(of(first, "Negative")).toHaveLength(1);

      const again = await refit("again");
      expect(of(again, "Negative").map((topic) => topic.topicId)).toEqual(
        of(first, "Negative").map((topic) => topic.topicId),
      );
    });

    it("does not carry a label whose partition collapsed", async () => {
      // Negative: 110 summaries, 91% in one of 2 topics. Positive: 40 summaries in 1 topic.
      seedSummaries(150, undefined, [labeled]);
      label((i) => i < 10 || i >= 50);
      const first = await firstMap();
      expect(first.config.collapsedPartitions).toEqual({
        Negative: true,
        Positive: false,
      });

      // The refit splits the large topic; carried, the halves would count as claimed and be dropped.
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector) =>
          vector[0] > 0.5 ? 0 : vector[3] > 0 ? 1 : 2,
        ),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      const second = await refit("second");
      expect(of(second, "Negative")).toHaveLength(3);
      expect(entry(second, "claimState", "Negative")).toBeUndefined();
      expect(of(second, "Positive")).toEqual(of(first, "Positive"));
    });

    it("counts a miss for a label whose summaries left the window and retires its topics after three", async () => {
      // Negative: 40 summaries. Positive: 120, enough for the refit on their own.
      seedSummaries(160, undefined, [labeled]);
      label((i) => i % 4 === 1);
      const first = await firstMap();
      expect(of(first, "Negative")).toHaveLength(2);
      for (const [key, summary] of state.summaries)
        if (summary.labels![0] === "Negative") state.summaries.delete(key);

      for (const misses of [1, 2]) {
        const absent = await refit(`absent-${misses}`);
        expect(of(absent, "Negative")).toEqual(of(first, "Negative"));
        expect(
          Object.values(
            entry(absent, "claimState", "Negative") as Record<
              string,
              { misses: number }
            >,
          ).map((topic) => topic.misses),
        ).toEqual([misses, misses]);
      }
      const retired = await refit("retired");
      expect(of(retired, "Negative")).toEqual([]);
      expect(of(retired, "Positive")).toEqual(of(first, "Positive"));
    });

    it("keeps an absent label's topics on the first refit of a map judged by an older collapse check", async () => {
      seedSummaries(160, undefined, [labeled]);
      label((i) => i % 4 === 1);
      const first = await firstMap();
      delete state.runs.get(first.id)!.config.collapseCheck;
      for (const [key, summary] of state.summaries)
        if (summary.labels![0] === "Negative") state.summaries.delete(key);

      const absent = await refit("absent");
      expect(of(absent, "Negative")).toEqual(of(first, "Negative"));
    });
  });

  it("with the claim rule, keeps the carried map and its state through a collapsed fit and an empty fit", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      // 600 summaries in 6 topics: not collapsed.
      seedSummaries(600);
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector, index) =>
          vector[0] > 0.5 ? 0 : vector[1] > 0.5 ? 1 + (index % 5) : -1,
        ),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      await updateSelection("first");
      const first = structuredClone([...state.runs.values()].at(-1)!);
      expect(first.config.collapsed).toBe(false);

      // A collapsed fit (2 topics, 91%) publishes the carried map, which is not collapsed.
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector) =>
          vector[0] > 0.5 ? 0 : vector[1] > 0.5 ? 1 : -1,
        ),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      await refitContinuing("collapsed");
      const collapsed = [...state.runs.values()].at(-1)!;
      expect(leaves(collapsed)).toEqual(leaves(first));
      expect(collapsed.config.collapsed).toBe(false);

      // An empty fit counts as a miss for every carried topic instead of publishing an empty map.
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "no_topics",
        labels: vectors.map(() => -1),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      await refitContinuing("empty");
      const empty = [...state.runs.values()].at(-1)!;
      expect(empty.topics).toEqual(first.topics);
      expect(
        Object.values(
          empty.config.claimState as Record<string, { misses: number }>,
        ).every(({ misses }) => misses >= 1),
      ).toBe(true);
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("with the claim rule, does not carry a map saved without the collapse marker", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      seedSummaries(100);
      await updateSelection("first");
      const first = [...state.runs.values()].at(-1)!;
      delete first.config.collapsed;
      await refitContinuing("second");
      expect(
        [...state.runs.values()].at(-1)!.config.claimState,
      ).toBeUndefined();
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("with the claim rule, publishes when one of a few newly named topics times out", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      // Twelve topics, then a thirteenth group appears: the only topic the refit names.
      seedSummaries(130);
      for (const [i, summary] of [...state.summaries.values()].entries()) {
        summary.embedding.fill(0);
        summary.embedding[i < 120 ? i % 12 : 12] = 1;
        summary.embedding[20] = Math.sin(i) * 0.03;
      }
      const byDimension = async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector) =>
          vector.findIndex((value) => value > 0.5),
        ),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      });
      state.numeric.mockImplementation(async (vectors: number[][]) =>
        byDimension(vectors.filter((vector) => vector[12] < 0.5)),
      );
      const newGroup = [...state.summaries.entries()].filter(
        ([, summary]) => summary.embedding[12] > 0.5,
      );
      for (const [key] of newGroup) state.summaries.delete(key);
      await updateSelection("first");
      for (const [key, summary] of newGroup) state.summaries.set(key, summary);
      state.numeric.mockImplementation(byDimension);
      state.name.mockRejectedValueOnce(
        new TopicsProviderUnavailable("Naming timed out", "timeout"),
      );
      await refitContinuing("second");
      const second = [...state.runs.values()].at(-1)!;
      expect(second.status).toBe("completed");
      expect(leaves(second)).toHaveLength(13);
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("with the claim rule, adds an outlying group next to a topic the fit still finds and tracks its share", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      seedSummaries(100);
      await updateSelection("first");
      const first = structuredClone([...state.runs.values()].at(-1)!);
      // An outlying group at least 0.9 similar to the second topic, outside its radius; the topic itself stays.
      seedSummaries(
        20,
        Array.from({ length: 20 }, (_, i) => `trace${102 + i}`),
      );
      for (const [i, summary] of [...state.summaries.values()].entries())
        if (i >= 100) {
          summary.embedding.fill(0);
          summary.embedding[1] = 1;
          summary.embedding[5] = 0.4;
          summary.embedding[3] = Math.sin(i) * 0.03;
        }
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector) =>
          vector[0] > 0.5 ? 0 : vector[5] > 0.2 ? 2 : vector[1] > 0.5 ? 1 : -1,
        ),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      await refitContinuing("second");
      const second = [...state.runs.values()].at(-1)!;
      for (const topic of first.topics)
        expect(second.topics).toContainEqual(topic);
      const added = second.topics.find(
        (topic) => !first.topics.some((old) => old.topicId === topic.topicId),
      )!;
      expect(added.centroid[5]).toBeGreaterThan(0.3);
      expect(
        (second.config.claimState as Record<string, { peakShare: number }>)[
          added.topicId
        ].peakShare,
      ).toBeGreaterThan(0);
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("with the claim rule, names a carried topic whose naming failed again under a new version", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      seedSummaries(100);
      state.name.mockRejectedValueOnce(
        new TopicsProviderUnavailable("Filtered.", "content_filter"),
      );
      await updateSelection("first");
      const first = structuredClone([...state.runs.values()].at(-1)!);
      const failed = first.topics.find(
        (topic) => topic.metadata.namingFailure === "content_filter",
      )!;

      await refitContinuing("second");

      const second = [...state.runs.values()].at(-1)!;
      const renamed = second.topics.find(
        (topic) => topic.topicId === failed.topicId,
      )!;
      expect(renamed.topicVersionId).not.toBe(failed.topicVersionId);
      expect(renamed.metadata.namingFailure).toBeUndefined();
      expect(renamed.name).not.toBe(failed.name);
      expect(state.name).toHaveBeenCalledTimes(3);
      // Only the topic whose naming failed is named on shorter evidence.
      expect(
        state.name.mock.calls.map(([group]) => group.shorterEvidence),
      ).toEqual([false, false, true]);
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("with the claim rule, carries below 2x fitted rows and rebases at 2x with a new claimBase and fresh claimState", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      seedSummaries(100);
      await updateSelection("first");
      const first = structuredClone([...state.runs.values()].at(-1)!);
      expect(first.topics).toHaveLength(2);
      expect(first.config.claimBase).toEqual({
        cohort: 100,
        runId: first.id,
        numericVersion: TOPICS_NUMERIC_VERSION,
      });

      // Fit splits group 1 into two subclusters: carried refits drop the split as claimed, a rebase publishes it.
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector) =>
          vector[0] > 0.5 ? 0 : vector[3] > 0 ? 1 : 2,
        ),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));

      // 199 fitted rows (< 2 * 100): keeps carrying and copies claimBase forward.
      seedSummaries(
        99,
        Array.from({ length: 99 }, (_, i) => `trace${200 + i}`),
      );
      await refitContinuing("carried");
      const carried = structuredClone([...state.runs.values()].at(-1)!);
      expect(carried.topics).toEqual(first.topics);
      expect(carried.config.claimBase).toEqual(first.config.claimBase);
      expect(carried.config.claimState).toBeDefined();

      // 200 fitted rows (=== 2 * 100): rebases onto a fresh fit, resets claimState, and writes a new claimBase.
      seedSummaries(1, ["trace299"]);
      await refitContinuing("rebased");
      const rebased = structuredClone([...state.runs.values()].at(-1)!);
      expect(rebased.topics).toHaveLength(3);
      expect(rebased.config.claimState).toBeUndefined();
      expect(rebased.config.claimBase).toEqual({
        cohort: 200,
        runId: rebased.id,
        numericVersion: TOPICS_NUMERIC_VERSION,
      });

      // Next refit below 2 * 200 resumes carrying from the rebased map.
      seedSummaries(
        50,
        Array.from({ length: 50 }, (_, i) => `trace${300 + i}`),
      );
      await refitContinuing("carried-after-rebase");
      const afterRebase = [...state.runs.values()].at(-1)!;
      expect(afterRebase.topics).toEqual(rebased.topics);
      expect(afterRebase.config.claimBase).toEqual(rebased.config.claimBase);
      expect(afterRebase.config.claimState).toBeDefined();
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("with the claim rule, rebases when claimBase numericVersion mismatches and treats maps without claimBase as their own base", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      seedSummaries(100);
      await updateSelection("first");
      const first = [...state.runs.values()].at(-1)!;
      first.config.claimBase = {
        cohort: 100,
        runId: first.id,
        numericVersion: "4-previous-numeric-version",
      };

      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector) =>
          vector[0] > 0.5 ? 0 : vector[3] > 0 ? 1 : 2,
        ),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));

      // Same cohort size (100 < 200), but numericVersion differs: must rebase.
      await refitContinuing("version-rebase");
      const rebased = [...state.runs.values()].at(-1)!;
      expect(rebased.topics).toHaveLength(3);
      expect(rebased.config.claimState).toBeUndefined();
      expect(rebased.config.claimBase).toEqual({
        cohort: 100,
        runId: rebased.id,
        numericVersion: TOPICS_NUMERIC_VERSION,
      });

      // A map saved without claimBase acts as its own base when numericVersion matches.
      delete rebased.config.claimBase;
      await refitContinuing("legacy-carry");
      const legacyCarried = [...state.runs.values()].at(-1)!;
      expect(legacyCarried.topics).toEqual(rebased.topics);
      expect(legacyCarried.config.claimState).toBeDefined();
      expect(legacyCarried.config.claimBase).toEqual({
        cohort: 100,
        runId: rebased.id,
        numericVersion: TOPICS_NUMERIC_VERSION,
      });

      // A fresh map saved without claimBase still rebases if its numericVersion differs.
      delete legacyCarried.config.claimBase;
      delete legacyCarried.config.claimState;
      legacyCarried.config.numericVersion = "4-previous-numeric-version";
      await refitContinuing("legacy-version-rebase");
      const legacyRebased = [...state.runs.values()].at(-1)!;
      expect(legacyRebased.config.claimState).toBeUndefined();
      expect(legacyRebased.config.claimBase).toEqual({
        cohort: 100,
        runId: legacyRebased.id,
        numericVersion: TOPICS_NUMERIC_VERSION,
      });
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("with the claim rule, defers a due rebase through an empty or collapsed fit and rebases on the next publishable fit", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      seedSummaries(300);
      await updateSelection("first");
      const first = structuredClone([...state.runs.values()].at(-1)!);
      expect(first.topics).toHaveLength(2);
      expect(first.config.claimBase).toEqual({
        cohort: 300,
        runId: first.id,
        numericVersion: TOPICS_NUMERIC_VERSION,
      });

      // Double fitted rows to 600: rebase is due and the 500-row collapse check is active.
      seedSummaries(
        300,
        Array.from({ length: 300 }, (_, i) => `trace${300 + i}`),
      );

      // Empty fresh fit: keeps carrying the previous map and leaves claimBase unchanged.
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "no_topics",
        labels: vectors.map(() => -1),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      await refitContinuing("empty-rebase");
      const empty = structuredClone([...state.runs.values()].at(-1)!);
      expect(empty.topics).toEqual(first.topics);
      expect(empty.config.claimBase).toEqual(first.config.claimBase);
      expect(empty.config.claimState).toBeDefined();

      // Collapsed fresh fit (2 topics, >50% in one): keeps carrying and leaves claimBase unchanged.
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector) => {
          if (vector[0] > 0.5) return 0;
          return vector[1] > 0.5 ? 1 : -1;
        }),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      await refitContinuing("collapsed-rebase");
      const collapsedRun = structuredClone([...state.runs.values()].at(-1)!);
      expect(collapsedRun.topics).toEqual(first.topics);
      expect(collapsedRun.config.collapsed).toBe(false);
      expect(collapsedRun.config.claimBase).toEqual(first.config.claimBase);

      // Publishable fresh fit (6 topics, not collapsed): rebases and writes the new claimBase.
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector) => {
          if (vector[0] > 0.5) return 0;
          if (vector[1] > 0.5)
            return 1 + Math.min(4, Math.floor(((vector[3] + 0.03) / 0.06) * 5));
          return -1;
        }),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      await refitContinuing("publishable-rebase");
      const rebased = [...state.runs.values()].at(-1)!;
      expect(leaves(rebased)).toHaveLength(6);
      expect(rebased.config.claimState).toBeUndefined();
      expect(rebased.config.claimBase).toEqual({
        cohort: 600,
        runId: rebased.id,
        numericVersion: TOPICS_NUMERIC_VERSION,
      });
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("with the claim rule, rebases a carried map whose fresh fit finds far more topics, then carries again", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      seedSummaries(300);
      await updateSelection("first");
      const first = structuredClone([...state.runs.values()].at(-1)!);
      expect(first.topics).toHaveLength(2);

      // Same rows, but the fresh fit splits the second group: 6 topics against the map's 2.
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector) => {
          if (vector[0] > 0.5) return 0;
          if (vector[1] > 0.5)
            return 1 + Math.min(4, Math.floor(((vector[3] + 0.03) / 0.06) * 5));
          return -1;
        }),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      await refitContinuing("lagging");
      const rebased = structuredClone([...state.runs.values()].at(-1)!);
      expect(leaves(rebased)).toHaveLength(6);
      expect(rebased.config.claimState).toBeUndefined();
      expect(rebased.config.claimBase).toMatchObject({ runId: rebased.id });

      await refitContinuing("caught-up");
      const carried = [...state.runs.values()].at(-1)!;
      expect(carried.topics).toEqual(rebased.topics);
      expect(carried.config.claimState).toBeDefined();
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("with the claim rule, keeps carrying through a small-sample refit that finds more, smaller topics", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      seedSummaries(300);
      await updateSelection("first");
      const first = structuredClone([...state.runs.values()].at(-1)!);
      expect(first.topics).toHaveLength(2);

      // A small-sample fit clusters with smaller minimum sizes, so its 6 topics don't mean the map lags.
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector) => {
          if (vector[0] > 0.5) return 0;
          if (vector[1] > 0.5)
            return 1 + Math.min(4, Math.floor(((vector[3] + 0.03) / 0.06) * 5));
          return -1;
        }),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      await refitContinuing("small-sample", [facet], "project", {
        exploratory: true,
      });
      const refit = [...state.runs.values()].at(-1)!;
      expect(refit.topics).toEqual(first.topics);
      expect(refit.config.claimState).toBeDefined();
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("with the claim rule, refits a map judged by an older collapse check fresh once, then carries", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      seedSummaries(300);
      await updateSelection("first");
      const first = [...state.runs.values()].at(-1)!;
      expect(first.config.collapseCheck).toBeDefined();
      // As published before the current collapse check: a base and "not collapsed" by the old rule only.
      delete first.config.collapseCheck;

      // The refit splits group 0 in two: a carried map would keep 2 topics.
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector) =>
          vector[0] > 0.5 ? (vector[3] > 0 ? 0 : 2) : 1,
        ),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      await refitContinuing("fresh");
      const fresh = state.runs.get("fresh")!;
      expect(fresh.status).toBe("completed");
      expect(fresh.topics).toHaveLength(3);
      expect(fresh.config.claimState).toBeUndefined();

      await refitContinuing("carried");
      const carried = state.runs.get("carried")!;
      expect(carried.config.claimState).toBeDefined();
      expect(carried.topics.map((topic) => topic.topicId).sort()).toEqual(
        fresh.topics.map((topic) => topic.topicId).sort(),
      );
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("with the claim rule, keeps carrying a map judged by an older collapse check through an empty fit, unchecked", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      seedSummaries(300);
      await updateSelection("first");
      const first = [...state.runs.values()].at(-1)!;
      delete first.config.collapseCheck;

      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "no_topics",
        labels: vectors.map(() => -1),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      await refitContinuing("empty");
      const empty = state.runs.get("empty")!;
      expect(empty.topics.map((topic) => topic.topicId)).toEqual(
        first.topics.map((topic) => topic.topicId),
      );
      // Still unchecked: the next fit with topics is published fresh.
      expect(empty.config.collapseCheck).toBeUndefined();
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("with the claim rule, rebases a legacy carried map without claimBase once and stores a base", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    try {
      seedSummaries(100);
      await updateSelection("first");
      await refitContinuing("carried");
      const carried = [...state.runs.values()].at(-1)!;
      expect(carried.config.claimState).toBeDefined();
      delete carried.config.claimBase;
      const carriedSnapshot = structuredClone(carried);

      // Empty fresh fit defers the missing-base rebase without writing a base yet.
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "no_topics",
        labels: vectors.map(() => -1),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      await refitContinuing("legacy-empty");
      const deferred = [...state.runs.values()].at(-1)!;
      expect(deferred.topics).toEqual(carriedSnapshot.topics);
      expect(deferred.config.claimState).toBeDefined();
      expect(deferred.config.claimBase).toBeUndefined();

      // Next publishable fit rebases once and stores claimBase; subsequent refits carry.
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector) =>
          vector[0] > 0.5 ? 0 : vector[3] > 0 ? 1 : 2,
        ),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      await refitContinuing("legacy-rebase");
      const rebased = structuredClone([...state.runs.values()].at(-1)!);
      expect(rebased.topics).toHaveLength(3);
      expect(rebased.config.claimState).toBeUndefined();
      expect(rebased.config.claimBase).toEqual({
        cohort: 100,
        runId: rebased.id,
        numericVersion: TOPICS_NUMERIC_VERSION,
      });

      await refitContinuing("after-legacy-rebase");
      const carriedAfter = [...state.runs.values()].at(-1)!;
      expect(carriedAfter.topics).toEqual(rebased.topics);
      expect(carriedAfter.config.claimState).toBeDefined();
      expect(carriedAfter.config.claimBase).toEqual(rebased.config.claimBase);
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("for an experimental project, merges leaves the judge calls one topic and keeps carrying the merged map", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    // The judge approves every candidate pair.
    state.judge.mockImplementation(async (_system: string, input: string) => ({
      output: {
        pairs: [...input.matchAll(/^(P\d+):/gm)].map(([, id]) => ({
          id,
          difference: "",
          mergedName: `Merged ${id}`,
          mergedDescription: "One topic.",
          score: 5,
        })),
      },
      usageDetails: {},
    }));
    // The fit splits the second group into five small topics.
    state.numeric.mockImplementation(async (vectors: number[][]) => ({
      status: "complete",
      labels: vectors.map((vector) => {
        if (vector[0] > 0.5) return 0;
        if (vector[1] > 0.5)
          return 1 + Math.min(4, Math.floor(((vector[3] + 0.03) / 0.06) * 5));
        return -1;
      }),
      coordinates: vectors.map((vector) => vector.slice(0, 2)),
    }));
    try {
      seedSummaries(300);
      await updateSelection("first");
      const first = structuredClone([...state.runs.values()].at(-1)!);
      expect(first.status).toBe("completed");
      expect(first.topics.length).toBeLessThan(6);
      expect(
        first.topics.some((topic) => topic.name.startsWith("Merged")),
      ).toBe(true);

      // The same fit again: the merged map is carried, not rebased for lagging the fresh fit's 6 topics.
      await refitContinuing("refit");
      const refit = state.runs.get("refit")!;
      expect(refit.status).toBe("completed");
      expect(refit.config.claimState).toBeDefined();
      expect(refit.config.claimBase).toEqual(first.config.claimBase);
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("for an experimental project, compares a label merged on an earlier refit by its leaves before merging", async () => {
    const labeled: TopicFacetVersion = {
      ...facet,
      outputDefinition: {
        labels: {
          options: [{ value: "Negative" }, { value: "Positive" }],
          shouldAllowMultipleMatches: false,
        },
      },
    };
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    topicFacetLabels.enabled = true;
    state.judge.mockImplementation(async (_system: string, input: string) => ({
      output: {
        pairs: [...input.matchAll(/^(P\d+):/gm)].map(([, id]) => ({
          id,
          difference: "",
          mergedName: `Merged ${id}`,
          mergedDescription: "One topic.",
          score: 5,
        })),
      },
      usageDetails: {},
    }));
    // The fit splits the second group into the given number of topics.
    const split = (parts: number) => async (vectors: number[][]) => ({
      status: "complete",
      labels: vectors.map((vector) =>
        vector[0] > 0.5
          ? 0
          : 1 +
            Math.min(
              parts - 1,
              Math.floor(((vector[3] + 0.03) / 0.06) * parts),
            ),
      ),
      coordinates: vectors.map((vector) => vector.slice(0, 2)),
    });
    const negative = (run: TopicRun) => ({
      topics: run.topics.filter((topic) => topic.labels[0] === "Negative"),
      before: run.topics
        .filter((topic) => topic.labels[0] === "Negative")
        .reduce(
          (count, topic) =>
            count +
            1 +
            ((topic.metadata.merge as { from: string[] } | undefined)?.from
              .length ?? 0),
          0,
        ),
      baseRunId: (run.config.claimBase as Record<string, { runId: string }>)
        .Negative.runId,
    });
    try {
      // Negative: 150 summaries. Positive: 150 summaries in 1 topic.
      seedSummaries(300, undefined, [labeled]);
      for (const summary of state.summaries.values())
        summary.labels = [
          Number(summary.traceId!.replace("trace", "")) < 150
            ? "Negative"
            : "Positive",
        ];
      state.numeric.mockImplementation(split(5));
      state.executions.set("first", execution("first", 0, [labeled]));
      await processTopicUpdateExecution({
        projectId: "project",
        executionId: "first",
      });
      const first = negative(structuredClone([...state.runs.values()].at(-1)!));
      expect(first.topics.some((topic) => topic.metadata.merge)).toBe(true);
      // The fresh fit has about twice the merged label's topics, which would read as granularity lag.
      expect(first.before).toBeGreaterThanOrEqual(2 * first.topics.length - 1);

      await refitContinuing("carried", [labeled]);
      await refitContinuing("carried-again", [labeled]);
      const carried = negative(state.runs.get("carried-again")!);
      expect(carried.topics).toEqual(first.topics);
      expect(carried.before).toBe(first.before);
      expect(carried.baseRunId).toBe(first.baseRunId);

      // The label leaves the window for one refit and returns: still compared by its leaves before merging.
      const all = new Map(state.summaries);
      for (const [key, summary] of state.summaries)
        if (summary.labels![0] === "Negative") state.summaries.delete(key);
      await refitContinuing("absent", [labeled]);
      for (const [key, summary] of all) state.summaries.set(key, summary);
      await refitContinuing("returned", [labeled]);
      const returned = negative(state.runs.get("returned")!);
      expect(returned.topics).toEqual(first.topics);
      expect(returned.baseRunId).toBe(first.baseRunId);

      // A fresh fit well above the count before merging still rebases.
      state.numeric.mockImplementation(split(16));
      await refitContinuing("lagging", [labeled]);
      expect(negative(state.runs.get("lagging")!).baseRunId).toBe("lagging");
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
      topicFacetLabels.enabled = false;
    }
  });

  it("with parent topics on, a refit keeps the previous parents above its leaves and assigns traces only to leaves", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = ["project"];
    state.hierarchy.mockImplementation(
      async (_system: string, input: string) => ({
        output: {
          parents: [...input.matchAll(/^Group (\d+):/gm)].map(([, id]) => ({
            id: Number(id),
            name: `Parent ${id}`,
            description: "",
          })),
        },
      }),
    );
    // Six leaves: the first group, and the second group split in five.
    state.numeric.mockImplementation(async (vectors: number[][]) => ({
      status: "complete",
      labels: vectors.map((vector) => {
        if (vector[0] > 0.5) return 0;
        if (vector[1] > 0.5)
          return 1 + Math.min(4, Math.floor(((vector[3] + 0.03) / 0.06) * 5));
        return -1;
      }),
      coordinates: vectors.map((vector) => vector.slice(0, 2)),
    }));
    const split = (run: TopicRun) => ({
      leaves: run.topics.filter((topic) => topic.type !== "parent"),
      parentIds: run.topics
        .filter((topic) => topic.type === "parent")
        .map((topic) => topic.topicId)
        .sort(),
    });
    try {
      seedSummaries(300);
      await updateSelection("first");
      const first = split([...state.runs.values()].at(-1)!);
      expect(first.leaves).toHaveLength(6);
      expect(first.parentIds).toHaveLength(2);

      await refitContinuing("refit");
      const refit = split(state.runs.get("refit")!);
      expect(refit.parentIds).toEqual(first.parentIds);
      expect(refit.leaves.map((leaf) => leaf.topicId).sort()).toEqual(
        first.leaves.map((leaf) => leaf.topicId).sort(),
      );
      for (const leaf of refit.leaves)
        expect(refit.parentIds).toContain(leaf.parentTopicId);
      const leafVersions = refit.leaves.map((leaf) => leaf.topicVersionId);
      const assigned = [...state.assignments.values()].filter(
        (row) => row.runId === "refit" && row.topicVersionId,
      );
      expect(assigned.length).toBeGreaterThan(0);
      for (const row of assigned)
        expect(leafVersions).toContain(row.topicVersionId);
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it("carries topics for an experimental project and fits fresh for others", async () => {
    sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [
      "project-allowlisted",
    ];
    try {
      for (const projectId of ["project-allowlisted", "project-other"]) {
        seedSummaries(100, undefined, [facet], projectId);
        await updateSelection(`first-${projectId}`, projectId);
      }
      const allowlistedFirst = structuredClone(
        state.runs.get("run-first-project-allowlisted-facet-1")!,
      );
      expect(allowlistedFirst.topics).toHaveLength(2);

      // The refit splits group 0 in two: the allowlisted project carries its 2 topics, while the other fits 3 fresh.
      state.numeric.mockImplementation(async (vectors: number[][]) => ({
        status: "complete",
        labels: vectors.map((vector) =>
          vector[0] > 0.5 ? (vector[3] > 0 ? 0 : 2) : 1,
        ),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      }));
      await refitContinuing(
        "refit-allowlisted",
        [facet],
        "project-allowlisted",
      );
      await refitContinuing("refit-other", [facet], "project-other");

      const allowlistedRefit = state.runs.get("refit-allowlisted")!;
      expect(allowlistedRefit.status).toBe("completed");
      expect(allowlistedRefit.topics).toEqual(allowlistedFirst.topics);
      expect(allowlistedRefit.config.claimState).toBeDefined();

      const otherRefit = state.runs.get("refit-other")!;
      expect(otherRefit.status).toBe("completed");
      expect(otherRefit.topics).toHaveLength(3);
      expect(otherRefit.config.claimState).toBeUndefined();
    } finally {
      sharedEnv.LANGFUSE_TOPICS_EXPERIMENTAL_PROJECT_IDS = [];
    }
  });

  it.each(["renamed", "repeated", "failed"] as const)(
    "publishes a changed definition whose name repeats a reused topic (retry %s)",
    async (retry) => {
      const persists = retry !== "renamed";
      seedSummaries(100);
      await updateSelection("first");
      const first = [...state.runs.values()].at(-1)!;
      const unchanged = first.topics.find((topic) => topic.centroid[1] > 0.5)!;
      for (const summary of state.summaries.values()) {
        if (summary.embedding[0] > 0.5) summary.embedding[4] = 0.75;
      }
      const colliding = {
        output: {
          name: unchanged.name,
          description: "A colliding name.",
          evidenceSummaryIds: ["m1"],
        },
      };
      state.name.mockImplementationOnce(
        async (_group, _metadata, _conflict, onCost) => {
          onCost?.({ naming_input: 0.1, naming_output: 0.02, total: 0.09 });
          return colliding;
        },
      );
      state.name.mockImplementationOnce(
        async (_group, _metadata, _conflict, onCost) => {
          onCost?.({ naming_input: 0.2, naming_cache_read: 0.01, total: 0.25 });
          if (retry === "failed") throw new Error("Invalid naming response");
          return retry === "repeated"
            ? colliding
            : { output: { ...colliding.output, name: "Distinct topic" } };
        },
      );
      const calls = state.name.mock.calls.length;
      await refitContinuing("second");
      const [, conflictCall] = state.name.mock.calls.slice(calls);
      expect(conflictCall[2]).toMatchObject({
        name: unchanged.name,
        description: unchanged.description,
      });
      const second = [...state.runs.values()].at(-1)!;
      expect(second.topics).toContainEqual(unchanged);
      expect(
        second.topics.find((topic) => topic.createdByRunId === second.id)
          ?.costDetails,
      ).toEqual({
        naming_input: 0.3,
        naming_output: 0.02,
        naming_cache_read: 0.01,
        total: 0.34,
      });
      expect(second.status).toBe("completed");
      expect(
        second.topics.filter((topic) => topic.name === unchanged.name),
      ).toHaveLength(persists ? 2 : 1);
    },
  );

  it("fits a rule's first map from its scheduled run without continuing another rule's map", async () => {
    seedSummaries(100);
    await updateSelection("published");
    const published = {
      ...[...state.runs.values()].at(-1)!,
      batchActionId: null,
      ruleId: "other-rule",
    };
    state.runs.set(published.id, published);
    state.runs.set("refit", {
      ...pendingRun({
        id: "refit",
        projectId: "project",
        facetId: facet.facetId,
        facetVersion: facet.version,
        config: {
          embeddingModel: "eu.cohere.embed-v4:0",
          dimensions: 256,
          timeRange: {
            from: "2026-01-01T00:00:00.000Z",
            to: "2026-01-08T00:00:00.000Z",
          },
        },
      }),
      ruleId: "rule",
    });
    state.name.mockClear();

    await processTopicRuleRefit({ projectId: "project", runId: "refit" });

    const refit = state.runs.get("refit")!;
    expect(refit).toMatchObject({ status: "completed", ruleId: "rule" });
    expect(recordIncrement).toHaveBeenCalledWith(
      "langfuse.topics.rule_fits",
      1,
      { outcome: "published", trigger: "automatic" },
    );
    const sameTopics = refit.topics.some((topic) =>
      published.topics.some((other) => other.topicId === topic.topicId),
    );
    expect(sameTopics).toBe(false);
    expect(
      [...state.assignments.values()].filter(
        (row) => row.runId === "refit" && row.origin === "initial",
      ),
    ).toHaveLength(100);
  });

  it("fails a manual refresh replayed after its fit started and counts it as an interrupted manual fit", async () => {
    seedSummaries(100);
    await updateSelection("published");
    state.runs.set("refit", {
      ...pendingRun({
        id: "refit",
        projectId: "project",
        facetId: facet.facetId,
        facetVersion: facet.version,
        config: {
          embeddingModel: "eu.cohere.embed-v4:0",
          dimensions: 256,
          timeRange: {
            from: "2026-01-01T00:00:00.000Z",
            to: "2026-01-08T00:00:00.000Z",
          },
          refresh: true,
          manualRefresh: true,
        },
      }),
      ruleId: "rule",
    });
    // The worker dies during the numerical fit, leaving the row as it was then.
    const fit = state.numeric.getMockImplementation()!;
    let midFit: TopicRun | undefined;
    state.numeric.mockImplementationOnce(async (...args) => {
      midFit = structuredClone(state.runs.get("refit"));
      return fit(...args);
    });
    await processTopicRuleRefit({ projectId: "project", runId: "refit" });
    state.runs.set("refit", midFit!);
    vi.mocked(recordIncrement).mockClear();

    await processTopicRuleRefit({ projectId: "project", runId: "refit" });

    expect(state.runs.get("refit")?.status).toBe("failed");
    expect(recordIncrement).toHaveBeenCalledWith(
      "langfuse.topics.rule_fits",
      1,
      { outcome: "interrupted", trigger: "manual", owner: "platform" },
    );
  });

  it("keeps a refit whose fit process a deploy killed pending, so the replayed job completes it", async () => {
    seedSummaries(100);
    await updateSelection("published");
    state.runs.set("refit", {
      ...pendingRun({
        id: "refit",
        projectId: "project",
        facetId: facet.facetId,
        facetVersion: facet.version,
        config: {
          embeddingModel: "eu.cohere.embed-v4:0",
          dimensions: 256,
          timeRange: {
            from: "2026-01-01T00:00:00.000Z",
            to: "2026-01-08T00:00:00.000Z",
          },
        },
      }),
      ruleId: "rule",
    });
    state.numeric.mockImplementationOnce(async () => {
      state.shuttingDown = true;
      throw new TopicsFitKilled("signal SIGTERM");
    });
    try {
      expect(
        await processTopicRuleRefit({ projectId: "project", runId: "refit" }),
      ).toBe("interrupted");
    } finally {
      state.shuttingDown = false;
    }
    expect(state.runs.get("refit")?.status).toBe("pending");

    await processTopicRuleRefit({ projectId: "project", runId: "refit" });

    expect(state.runs.get("refit")?.status).toBe("completed");
  });

  it("stops a refit between naming calls when the worker shuts down and completes it on the replayed job", async () => {
    seedSummaries(100);
    await updateSelection("published");
    // Another rule's map is not continued, so the refit names its topics.
    const published = [...state.runs.values()].at(-1)!;
    state.runs.set(published.id, { ...published, ruleId: "other-rule" });
    state.runs.set("refit", {
      ...pendingRun({
        id: "refit",
        projectId: "project",
        facetId: facet.facetId,
        facetVersion: facet.version,
        config: {
          embeddingModel: "eu.cohere.embed-v4:0",
          dimensions: 256,
          timeRange: {
            from: "2026-01-01T00:00:00.000Z",
            to: "2026-01-08T00:00:00.000Z",
          },
        },
      }),
      ruleId: "rule",
    });
    const name = state.name.getMockImplementation()!;
    state.name.mockImplementationOnce(async (...args) => {
      state.shuttingDown = true;
      return name(...args);
    });
    try {
      expect(
        await processTopicRuleRefit({ projectId: "project", runId: "refit" }),
      ).toBe("interrupted");
    } finally {
      state.shuttingDown = false;
    }
    expect(state.runs.get("refit")).toMatchObject({
      status: "pending",
      topics: [],
    });

    await processTopicRuleRefit({ projectId: "project", runId: "refit" });

    expect(state.runs.get("refit")?.status).toBe("completed");
  });

  it("counts a refit whose naming output fails validation as a customer failure", async () => {
    seedSummaries(100);
    await updateSelection("published");
    // Another rule's map is not continued, so the refit names its topics.
    const published = [...state.runs.values()].at(-1)!;
    state.runs.set(published.id, { ...published, ruleId: "other-rule" });
    state.runs.set("refit", {
      ...pendingRun({
        id: "refit",
        projectId: "project",
        facetId: facet.facetId,
        facetVersion: facet.version,
        config: {
          embeddingModel: "eu.cohere.embed-v4:0",
          dimensions: 256,
          timeRange: {
            from: "2026-01-01T00:00:00.000Z",
            to: "2026-01-08T00:00:00.000Z",
          },
        },
      }),
      ruleId: "rule",
    });
    // The model's naming response fails our local schema check.
    state.name.mockImplementation(async () =>
      z.object({ name: z.string() }).parse({}),
    );

    await processTopicRuleRefit({ projectId: "project", runId: "refit" });

    expect(state.runs.get("refit")?.status).toBe("failed");
    expect(recordIncrement).toHaveBeenCalledWith(
      "langfuse.topics.rule_fits",
      1,
      { outcome: "failed", trigger: "automatic", owner: "customer" },
    );
  });

  it("publishes a map once 99% of its sources are readable and retries publication below that", async () => {
    seedSummaries(1);
    const template = [...state.summaries.values()][0];
    for (let index = 1; index < 2001; index++) {
      const summary = { ...template, traceId: `trace${index}` };
      state.summaries.set(topicSourceKey(summary), summary);
    }
    state.numeric.mockImplementation(async (vectors: number[][]) => ({
      status: "no_topics",
      labels: vectors.map(() => -1),
      coordinates: vectors.map(() => [0, 0]),
    }));
    // 21 of 2,001 sources unreadable is below 99% coverage, so the map is not published.
    state.hiddenSources = 21;
    await updateSelection("batched");
    expect(
      state.assignmentWrites.mock.calls.map(([rows]) => rows.length),
    ).toEqual([2001]);
    expect([...state.runs.values()].at(-1)?.status).toBe("failed");
    expect(state.executions.get("batched")?.facets[0].error).toContain(
      "not fully visible",
    );
    // 20 unreadable is exactly 99%: published, the rest appear as they become readable.
    state.hiddenSources = 20;
    await processTopicUpdateExecution({
      projectId: "project",
      executionId: "batched",
    });
    expect([...state.runs.values()].at(-1)?.status).toBe("completed");
    expect(state.numeric).toHaveBeenCalledTimes(2);
  });

  it("exits cleanly when a live map rule or snapshot was deleted before processing", async () => {
    await expect(
      processTopicUpdateExecution({
        projectId: "project",
        executionId: "deleted-snapshot",
      }),
    ).resolves.toBeUndefined();

    state.runs.set("refit-deleted-rule", {
      ...pendingRun({
        id: "refit-deleted-rule",
        projectId: "project",
        facetId: facet.facetId,
        facetVersion: facet.version,
        config: {
          embeddingModel: "eu.cohere.embed-v4:0",
          dimensions: 256,
          timeRange: {
            from: "2026-01-01T00:00:00.000Z",
            to: "2026-01-08T00:00:00.000Z",
          },
        },
      }),
      ruleId: "rule",
    });
    state.ruleDeleted = true;
    try {
      await expect(
        processTopicRuleRefit({
          projectId: "project",
          runId: "refit-deleted-rule",
        }),
      ).resolves.toBeUndefined();
      expect(state.numeric).not.toHaveBeenCalled();
    } finally {
      state.ruleDeleted = false;
    }
  });

  it("marks a pending refit run failed when rule lookup throws", async () => {
    state.runs.set("refit-lookup-error", {
      ...pendingRun({
        id: "refit-lookup-error",
        projectId: "project",
        facetId: facet.facetId,
        facetVersion: facet.version,
        config: {
          embeddingModel: "eu.cohere.embed-v4:0",
          dimensions: 256,
          timeRange: {
            from: "2026-01-01T00:00:00.000Z",
            to: "2026-01-08T00:00:00.000Z",
          },
        },
      }),
      ruleId: "rule",
    });
    state.ruleLookupError = new Error("transient prisma error");
    await processTopicRuleRefit({
      projectId: "project",
      runId: "refit-lookup-error",
    });
    expect(state.runs.get("refit-lookup-error")?.status).toBe("failed");
    expect(state.runs.get("refit-lookup-error")?.error).toBe(
      "transient prisma error",
    );
  });

  it("exits cleanly when a live map or snapshot is deleted mid-flight", async () => {
    state.facets.set(`${facet.facetId}/${facet.version}`, facet);
    seedSummaries(100);
    state.runs.set("refit-mid-delete", {
      ...pendingRun({
        id: "refit-mid-delete",
        projectId: "project",
        facetId: facet.facetId,
        facetVersion: facet.version,
        config: {
          embeddingModel: "eu.cohere.embed-v4:0",
          dimensions: 256,
          timeRange: {
            from: "2026-01-01T00:00:00.000Z",
            to: "2026-01-08T00:00:00.000Z",
          },
        },
      }),
      ruleId: "rule",
    });
    state.numeric.mockImplementationOnce(async (vectors: number[][]) => {
      // Simulate deleting the live map while clustering is in flight.
      state.ruleDeleted = true;
      state.runs.delete("refit-mid-delete");
      return {
        status: "complete",
        labels: vectors.map((vector) => (vector[0] > 0.5 ? 0 : 1)),
        coordinates: vectors.map((vector) => vector.slice(0, 2)),
      };
    });
    await expect(
      processTopicRuleRefit({
        projectId: "project",
        runId: "refit-mid-delete",
      }),
    ).resolves.toBeUndefined();
    expect(state.name).not.toHaveBeenCalled();
    expect(state.assignmentWrites).not.toHaveBeenCalled();

    // Simulate deleting a snapshot after createTopicRun runs, before clustering saves.
    const snap = execution("snap-mid-delete", 100);
    state.runs.get(snap.facets[0]!.runId!)!.batchActionId = snap.id;
    state.executions.set(snap.id, snap);
    state.saveExecution.mockImplementation(async (exec: TopicExecution) => {
      if (exec.phase === "clustering") {
        state.executions.delete(exec.id);
      }
    });
    await expect(
      processTopicUpdateExecution({
        projectId: "project",
        executionId: snap.id,
      }),
    ).resolves.toBeUndefined();
    expect(
      [...state.runs.values()].filter((run) => run.batchActionId === snap.id),
    ).toEqual([]);
  });

  it("fails the execution without deleting runs on an unrelated LangfuseNotFoundError", async () => {
    state.facets.set(`${facet.facetId}/${facet.version}`, facet);
    seedSummaries(100);
    const snap = execution("snap-unrelated-404", 100);
    state.runs.get(snap.facets[0]!.runId!)!.batchActionId = snap.id;
    state.executions.set(snap.id, snap);
    state.saveExecution.mockImplementation(async (exec: TopicExecution) => {
      if (exec.phase === "completed") {
        throw new LangfuseNotFoundError("unrelated resource missing");
      }
    });

    await processTopicUpdateExecution({
      projectId: "project",
      executionId: snap.id,
    });

    expect(state.executions.get(snap.id)?.status).toBe("failed");
    expect(state.executions.get(snap.id)?.error).toBe(
      "unrelated resource missing",
    );
    expect(
      [...state.runs.values()].filter((run) => run.batchActionId === snap.id),
    ).toHaveLength(1);
  });
});
