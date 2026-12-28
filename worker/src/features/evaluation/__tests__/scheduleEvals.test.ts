import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  EvalTargetObject,
  EvalTemplateType,
  LangfuseInternalTraceEnvironment,
} from "@langfuse/shared";
import { Prisma } from "@langfuse/shared/src/db";
import { logger, recordIncrement } from "@langfuse/shared/src/server";
import { createEvalSchedulerDeps, scheduleEvals } from "../scheduleEvals";
import { prepareTraceDispatchRules } from "../../traceDispatch/traceDispatchRules";
import type { EvalRules } from "../fetchEvalRules";
import {
  createMockSchedulerDeps,
  createTestEvalConfig,
  createTestObservation,
} from "../observationEval/__tests__/fixtures";

const mocks = vi.hoisted(() => ({
  env: {},
  topicsSampling: vi.fn(),
  createObservationDeps: vi.fn(),
  record: vi.fn(),
}));

vi.mock("../../../env", () => ({ env: mocks.env }));
vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/src/server")>()),
  recordIncrement: vi.fn(),
  isTraceEvalsProcessingActive: async () => true,
}));
vi.mock("@langfuse/shared/topics/server", () => ({
  getTopicsProcessingSampling: mocks.topicsSampling,
}));
vi.mock("../observationEval/createSchedulerDeps", () => ({
  createObservationEvalSchedulerDeps: mocks.createObservationDeps,
}));
vi.mock("../../traceDispatch/traceRuleRecording", () => ({
  recordTraceActivity: async (projectId: string, events: unknown) =>
    mocks.record(projectId, structuredClone(events)),
}));

const projectId = "test-project-123";
const startTimeISO = "2026-11-02T08:00:00.000Z";
/** What a caller that holds the full observation hands the scheduler. */
const loaded = (observation: ReturnType<typeof createTestObservation>) => ({
  observation,
  loadSnapshot: () => observation,
});
const createTraceActivity = (
  traceId: string,
  spanStartTimeISO = startTimeISO,
) => ({
  traceId,
  spanStartTimeISO,
});
const facetRule: EvalRules["traceTranscriptRules"][number] = {
  id: "facet-rule",
  ruleId: "facet-rule",
  projectId,
  targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
  status: "ACTIVE",
  sampling: new Prisma.Decimal(1),
  filter: [
    { column: "name", type: "string", operator: "=", value: "selected" },
  ],
  assignments: [
    {
      id: "facet-assignment",
      evaluatorId: "facet",
      variableMapping: null,
      evaluator: { id: "facet", projectId, type: EvalTemplateType.FACET },
    },
  ],
};

describe("scheduleEvals", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.topicsSampling.mockResolvedValue(1);
    mocks.record.mockResolvedValue(undefined);
  });

  it("caps each live Topics rule independently of higher-rate transcript evals", async () => {
    mocks.topicsSampling.mockResolvedValue(0.2);
    const rules = await prepareTraceDispatchRules(projectId, [
      facetRule,
      { ...facetRule, id: "lower", sampling: new Prisma.Decimal(0.1) },
      { ...facetRule, id: "unfiltered", filter: [] },
      {
        ...facetRule,
        id: "judge",
        filter: [],
        assignments: facetRule.assignments.map((assignment) => ({
          ...assignment,
          evaluator: {
            ...assignment.evaluator,
            type: EvalTemplateType.LLM_AS_JUDGE,
          },
        })),
      },
    ]);
    expect(rules.map(({ id, sampling }) => [id, sampling])).toEqual([
      [facetRule.id, 0.2],
      ["lower", 0.1],
      ["unfiltered", 0.2],
      ["judge", 1],
    ]);
  });

  it.each([true, false])(
    "preserves observation scheduling with trace recording=%s",
    async (recordTraces) => {
      const observationDeps = createMockSchedulerDeps();
      mocks.createObservationDeps.mockReturnValue(observationDeps);
      const rules: EvalRules = {
        observationRules: [createTestEvalConfig()],
        traceTranscriptRules: recordTraces ? [facetRule] : [],
        sessionTranscriptRules: [],
      };
      const schedulerDeps = createEvalSchedulerDeps(projectId, rules);
      const observation = createTestObservation({ name: "selected" });
      const buildFailureContext = () => ({
        projectId,
        observationId: observation.span_id,
      });
      const selected = await scheduleEvals({
        buildFailureContext,
        parseObservation: () => loaded(observation),
        environment: observation.environment,
        traceActivity: recordTraces
          ? Object.freeze(createTraceActivity(observation.trace_id))
          : undefined,
        rules,
        schedulerDeps,
      });
      const unmatched = await scheduleEvals({
        buildFailureContext: () => ({ projectId, observationId: "child" }),
        parseObservation: () =>
          loaded({ ...observation, span_id: "child", name: "unmatched" }),
        environment: observation.environment,
        traceActivity: recordTraces
          ? createTraceActivity(
              observation.trace_id,
              "2026-11-02T08:01:00.000Z",
            )
          : undefined,
        rules,
        schedulerDeps,
      });
      await schedulerDeps.flushTraceActivity();

      expect(observationDeps.enqueueEvalJob).toHaveBeenCalledTimes(2);
      observationDeps.uploadObservationToS3.mockRejectedValueOnce(
        new Error("Observation upload unavailable"),
      );
      await expect(
        scheduleEvals({
          buildFailureContext,
          parseObservation: () => loaded(observation),
          environment: observation.environment,
          traceActivity: recordTraces
            ? createTraceActivity(observation.trace_id)
            : undefined,
          rules,
          schedulerDeps,
        }),
      ).resolves.toEqual(selected);
      // Matching holds rule IDs. It does not buffer them for Redis.
      expect(mocks.record).not.toHaveBeenCalled();
      if (recordTraces) {
        expect(selected.traceRuleIds).toEqual([facetRule.id]);
        expect(unmatched.traceRuleIds).toEqual([]);
      } else {
        expect(selected.traceRuleIds).toBeUndefined();
        expect(unmatched.traceRuleIds).toBeUndefined();
        expect(mocks.topicsSampling).not.toHaveBeenCalled();
      }
    },
  );

  it("records sampled traces without converting payloads when no rules need them", async () => {
    const rules = {
      observationRules: [],
      traceTranscriptRules: [],
      sessionTranscriptRules: [],
    };
    const parseObservation = vi.fn(() => loaded(createTestObservation()));
    const buildFailureContext = vi.fn();
    const matched = await scheduleEvals({
      buildFailureContext,
      parseObservation,
      environment: "production",
      traceActivity: createTraceActivity("trace"),
      rules,
      schedulerDeps: createEvalSchedulerDeps(projectId, rules),
    });
    expect(matched.traceRuleIds).toEqual([]);
    expect(parseObservation).not.toHaveBeenCalled();
    expect(buildFailureContext).not.toHaveBeenCalled();
  });

  it.each(["error", "warn"] as const)(
    "keeps project and observation IDs when conversion fails (%s)",
    async (level) => {
      const error = new Error("Invalid observation");
      const log = vi.spyOn(logger, level).mockImplementation(() => logger);
      const rules: EvalRules = {
        observationRules: level === "error" ? [createTestEvalConfig()] : [],
        traceTranscriptRules: [facetRule],
        sessionTranscriptRules: [],
      };
      try {
        await scheduleEvals({
          parseObservation: () => {
            throw error;
          },
          buildFailureContext: () => ({
            projectId,
            observationId: "invalid-span",
            fileKey: "batch.json",
          }),
          environment: "production",
          traceActivity: createTraceActivity("trace"),
          rules,
          schedulerDeps: createEvalSchedulerDeps(projectId, rules),
        });
        expect(log).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
          error,
          fileKey: "batch.json",
          projectId,
          observationId: "invalid-span",
        });
      } finally {
        log.mockRestore();
      }
    },
  );

  it("keeps activity local to each ingestion batch until that batch flushes", async () => {
    mocks.createObservationDeps.mockImplementation(createMockSchedulerDeps);
    const rules: EvalRules = {
      observationRules: [],
      traceTranscriptRules: [facetRule],
      sessionTranscriptRules: [],
    };
    const firstBatch = createEvalSchedulerDeps(projectId, rules);
    const secondBatch = createEvalSchedulerDeps(projectId, rules);
    const observation = createTestObservation({ name: "selected" });
    const matched = await Promise.all(
      [firstBatch, secondBatch].map((schedulerDeps, index) =>
        scheduleEvals({
          buildFailureContext: () => ({
            projectId,
            observationId: observation.span_id,
          }),
          parseObservation: () =>
            loaded({ ...observation, trace_id: `trace-${index}` }),
          environment: observation.environment,
          traceActivity: createTraceActivity(`trace-${index}`),
          rules,
          schedulerDeps,
        }),
      ),
    );
    expect(mocks.record).not.toHaveBeenCalled();
    firstBatch.collectTraceActivity({
      ...createTraceActivity("trace-0"),
      ruleIds: matched[0].traceRuleIds ?? [],
      serializedEventBytes: 120,
    });
    secondBatch.collectTraceActivity({
      ...createTraceActivity("trace-1"),
      ruleIds: matched[1].traceRuleIds ?? [],
      serializedEventBytes: 240,
    });

    await firstBatch.flushTraceActivity();
    expect(mocks.record).toHaveBeenCalledExactlyOnceWith(projectId, [
      {
        traceId: "trace-0",
        spanStartTimeISO: startTimeISO,
        ruleIds: [facetRule.id],
        serializedEventBytes: 120,
      },
    ]);
    await firstBatch.flushTraceActivity();
    expect(mocks.record).toHaveBeenCalledTimes(1);

    await secondBatch.flushTraceActivity();
    expect(mocks.record).toHaveBeenNthCalledWith(2, projectId, [
      {
        traceId: "trace-1",
        spanStartTimeISO: startTimeISO,
        ruleIds: [facetRule.id],
        serializedEventBytes: 240,
      },
    ]);
  });

  it("reports recording failures without rejecting the flush", async () => {
    const error = new Error("Redis unavailable");
    mocks.record.mockRejectedValueOnce(error);
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => logger);
    try {
      const schedulerDeps = createEvalSchedulerDeps(projectId, {
        observationRules: [],
        traceTranscriptRules: [],
        sessionTranscriptRules: [],
      });
      schedulerDeps.collectTraceActivity({
        ...createTraceActivity("trace"),
        ruleIds: [facetRule.id],
        serializedEventBytes: 120,
      });

      await expect(schedulerDeps.flushTraceActivity()).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        "Failed to record trace rule selections",
        { projectId, error },
      );
      expect(recordIncrement).toHaveBeenCalledWith(
        "langfuse.trace_dispatch.recording_batches",
        1,
        { outcome: "error" },
      );
    } finally {
      warn.mockRestore();
    }
  });

  it.each([true, false])(
    "adding a facet preserves experiment evaluations (observation rule=%s) and selects no Topics rules",
    async (hasObservationRule) => {
      const observation = createTestObservation({
        span_id: "root",
        name: "selected",
        environment: LangfuseInternalTraceEnvironment.PromptExperiments,
        experiment_item_root_span_id: "root",
      });
      const observationRule = createTestEvalConfig();
      for (const traceTranscriptRules of [[], [facetRule]]) {
        const observationDeps = createMockSchedulerDeps();
        mocks.createObservationDeps.mockReturnValue(observationDeps);
        const rules: EvalRules = {
          observationRules: hasObservationRule ? [observationRule] : [],
          traceTranscriptRules,
          sessionTranscriptRules: [],
        };
        const schedulerDeps = createEvalSchedulerDeps(projectId, rules);
        const matchedRuleIds = [];
        for (const span_id of ["root", "child"]) {
          const matched = await scheduleEvals({
            buildFailureContext: () => ({
              projectId,
              observationId: span_id,
            }),
            parseObservation: () => loaded({ ...observation, span_id }),
            environment: observation.environment,
            traceActivity: createTraceActivity(observation.trace_id),
            rules,
            schedulerDeps,
          });
          matchedRuleIds.push(matched.traceRuleIds);
        }
        await schedulerDeps.flushTraceActivity();
        expect(matchedRuleIds).toEqual([undefined, undefined]);
        if (hasObservationRule) {
          expect(
            observationDeps.uploadObservationToS3,
          ).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ observationId: "root" }),
          );
        } else {
          expect(observationDeps.uploadObservationToS3).not.toHaveBeenCalled();
        }
        expect(observationDeps.enqueueEvalJob).toHaveBeenCalledTimes(
          hasObservationRule ? 1 : 0,
        );
      }
      expect(mocks.record).not.toHaveBeenCalled();
    },
  );
});
