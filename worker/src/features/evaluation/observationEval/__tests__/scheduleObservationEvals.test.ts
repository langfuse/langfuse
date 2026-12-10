import { describe, it, expect, vi, beforeEach } from "vitest";
import { scheduleObservationEvals } from "../scheduleObservationEvals";
import {
  type ObservationForEval,
  type ObservationEvalRule,
  type EvaluationRuleWithAssignments,
  type ObservationEvalSchedulerDeps,
} from "../types";
import { type Prisma } from "@langfuse/shared/src/db";
import {
  EvalTargetObject,
  EvalTemplateType,
  JobConfigState,
  JobExecutionStatus,
} from "@langfuse/shared";
import { createW3CTraceId } from "../../../utils/utilities";

describe("scheduleObservationEvals", () => {
  const createMockObservation = (
    overrides: Partial<ObservationForEval> = {},
  ): ObservationForEval => ({
    // Core identifiers (snake_case)
    span_id: "obs-123",
    trace_id: "trace-456",
    project_id: "project-789",
    parent_span_id: null,

    // Observation properties
    type: "GENERATION",
    name: "chat-completion",
    environment: "production",
    level: "DEFAULT",
    status_message: null,
    version: "v1.0",

    // Trace-level properties
    trace_name: "my-trace",
    user_id: "user-abc",
    session_id: "session-xyz",
    tags: ["tag1", "tag2"],
    release: "v2.0.0",

    // Model properties
    provided_model_name: "gpt-4",
    model_parameters: '{"temperature": 0.7}',

    // Prompt properties
    prompt_id: null,
    prompt_name: null,
    prompt_version: null,

    // Tool call properties
    tool_definitions: {},
    tool_calls: [],
    tool_call_names: [],
    tool_call_count: 0,

    // Usage & Cost
    usage_details: { input: 100, output: 50 },
    cost_details: {},
    provided_usage_details: {},
    provided_cost_details: {},

    // Experiment properties
    experiment_id: null,
    experiment_name: null,
    experiment_description: null,
    experiment_dataset_id: null,
    experiment_item_id: null,
    experiment_item_expected_output: null,

    // Data fields
    input: '{"prompt": "Hello"}',
    output: '{"response": "World"}',
    metadata: { key1: "value1" },
    ...overrides,
  });

  const createMockConfig = (
    overrides: Partial<ObservationEvalRule> = {},
  ): ObservationEvalRule => ({
    id: "config-1",
    projectId: "project-789",
    filter: [],
    sampling: { toNumber: () => 1 } as unknown as Prisma.Decimal,
    evalTemplateId: "template-1",
    evalTemplate: { type: EvalTemplateType.LLM_AS_JUDGE },
    scoreName: "quality",
    variableMapping: [],
    targetObject: EvalTargetObject.EVENT,
    status: JobConfigState.ACTIVE,
    blockedAt: null,
    ...overrides,
  });

  const createMockRule = (
    overrides: Partial<EvaluationRuleWithAssignments> = {},
  ): EvaluationRuleWithAssignments => ({
    id: "rule-1",
    ruleId: "rule-1",
    projectId: "project-789",
    filter: [],
    sampling: { toNumber: () => 1 } as unknown as Prisma.Decimal,
    targetObject: EvalTargetObject.EVENT,
    status: JobConfigState.ACTIVE,
    assignments: [
      {
        id: "assignment-1",
        evaluatorId: "evaluator-1",
        variableMapping: null,
        evaluator: {
          id: "evaluator-1",
          projectId: "project-789",
          type: EvalTemplateType.LLM_AS_JUDGE,
        },
      },
    ],
    ...overrides,
  });

  const createMockSchedulerDeps = (): ObservationEvalSchedulerDeps => ({
    upsertJobExecution: vi
      .fn<ObservationEvalSchedulerDeps["upsertJobExecution"]>()
      .mockResolvedValue({ id: "job-exec-1" }),
    uploadObservationToS3: vi
      .fn<ObservationEvalSchedulerDeps["uploadObservationToS3"]>()
      .mockResolvedValue("observations/project-789/obs-123.json"),
    enqueueEvalJob: vi
      .fn<ObservationEvalSchedulerDeps["enqueueEvalJob"]>()
      .mockResolvedValue(undefined),
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("empty configs", () => {
    it("should return early when configs array is empty", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation();

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [],
        schedulerDeps,
      });

      expect(schedulerDeps.uploadObservationToS3).not.toHaveBeenCalled();
      expect(schedulerDeps.upsertJobExecution).not.toHaveBeenCalled();
      expect(schedulerDeps.enqueueEvalJob).not.toHaveBeenCalled();
    });
  });

  describe("executability", () => {
    it("should skip paused and inactive configs before uploading to S3", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation();

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [
          createMockConfig({
            id: "paused-config",
            blockedAt: new Date(),
          }),
          createMockConfig({
            id: "inactive-config",
            status: JobConfigState.INACTIVE,
          }),
        ],
        schedulerDeps,
      });

      expect(schedulerDeps.uploadObservationToS3).not.toHaveBeenCalled();
      expect(schedulerDeps.upsertJobExecution).not.toHaveBeenCalled();
      expect(schedulerDeps.enqueueEvalJob).not.toHaveBeenCalled();
    });

    it("should schedule inactive configs for manual execution while skipping blocked configs", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation();
      const inactiveConfig = createMockConfig({
        id: "inactive-config",
        status: JobConfigState.INACTIVE,
      });

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [
          createMockConfig({
            id: "blocked-config",
            blockedAt: new Date(),
          }),
          inactiveConfig,
        ],
        schedulerDeps,
        executionMode: "MANUAL",
      });

      expect(schedulerDeps.uploadObservationToS3).toHaveBeenCalledTimes(1);
      expect(schedulerDeps.upsertJobExecution).toHaveBeenCalledTimes(1);
      expect(schedulerDeps.upsertJobExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          jobConfigurationId: inactiveConfig.id,
        }),
      );
      expect(schedulerDeps.enqueueEvalJob).toHaveBeenCalledWith(
        expect.objectContaining({
          executionMode: "MANUAL",
        }),
      );
    });
  });

  describe("S3 upload", () => {
    it("should upload observation to S3 once when configs exist", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation();

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [createMockConfig({ id: "config-1" })],
        schedulerDeps,
      });

      expect(schedulerDeps.uploadObservationToS3).toHaveBeenCalledTimes(1);
      expect(schedulerDeps.uploadObservationToS3).toHaveBeenCalledWith({
        projectId: "project-789",
        traceId: "trace-456",
        observationId: "obs-123",
        data: observation,
      });
    });

    it("should upload only once even with multiple configs", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation();

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [
          createMockConfig({ id: "config-1" }),
          createMockConfig({ id: "config-2" }),
          createMockConfig({ id: "config-3" }),
        ],
        schedulerDeps,
      });

      expect(schedulerDeps.uploadObservationToS3).toHaveBeenCalledTimes(1);
    });
  });

  describe("snapshot loading", () => {
    it("should load the snapshot only for an observation that a rule selects", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const snapshot = createMockObservation();
      const loadSnapshot = vi.fn(() => snapshot);
      const configs = [
        createMockConfig({
          filter: [
            {
              column: "type",
              type: "stringOptions",
              operator: "any of",
              value: ["GENERATION"],
            },
          ],
        }),
      ];

      await scheduleObservationEvals({
        observation: { ...snapshot, type: "SPAN" },
        loadSnapshot,
        configs,
        schedulerDeps,
      });
      expect(loadSnapshot).not.toHaveBeenCalled();

      await scheduleObservationEvals({
        observation: { ...snapshot },
        loadSnapshot,
        configs,
        schedulerDeps,
      });
      expect(loadSnapshot).toHaveBeenCalledTimes(1);
      expect(schedulerDeps.uploadObservationToS3).toHaveBeenCalledTimes(1);
      expect(schedulerDeps.uploadObservationToS3.mock.calls[0][0].data).toBe(
        snapshot,
      );
    });
  });

  describe("filter evaluation", () => {
    it("should skip config and S3 upload when filter does not match", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation({ type: "span" });

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [
          createMockConfig({
            filter: [
              {
                column: "type",
                type: "stringOptions",
                operator: "any of",
                value: ["GENERATION"],
              },
            ],
          }),
        ],
        schedulerDeps,
      });

      expect(schedulerDeps.uploadObservationToS3).not.toHaveBeenCalled();
      expect(schedulerDeps.upsertJobExecution).not.toHaveBeenCalled();
      expect(schedulerDeps.enqueueEvalJob).not.toHaveBeenCalled();
    });

    it("should process config when filter matches", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation();

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [
          createMockConfig({
            filter: [
              {
                column: "type",
                type: "stringOptions",
                operator: "any of",
                value: ["generation"],
              },
            ],
          }),
        ],
        schedulerDeps,
      });

      expect(schedulerDeps.upsertJobExecution).toHaveBeenCalled();
      expect(schedulerDeps.enqueueEvalJob).toHaveBeenCalled();
    });

    it("should process config when legacy lowercase type filter matches canonical observation type", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation({ type: "GENERATION" });

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [
          createMockConfig({
            filter: [
              {
                column: "type",
                type: "stringOptions",
                operator: "any of",
                value: ["generation"],
              },
            ],
          }),
        ],
        schedulerDeps,
      });

      expect(schedulerDeps.upsertJobExecution).toHaveBeenCalled();
      expect(schedulerDeps.enqueueEvalJob).toHaveBeenCalled();
    });

    it("should process config when type filter uses the display column name", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation({ type: "GENERATION" });

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [
          createMockConfig({
            filter: [
              {
                column: "Type",
                type: "stringOptions",
                operator: "any of",
                value: ["GENERATION"],
              },
            ],
          }),
        ],
        schedulerDeps,
      });

      expect(schedulerDeps.upsertJobExecution).toHaveBeenCalled();
      expect(schedulerDeps.enqueueEvalJob).toHaveBeenCalled();
    });

    it("should process config when legacy lowercase level filter matches canonical observation level", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation({ level: "DEFAULT" });

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [
          createMockConfig({
            filter: [
              {
                column: "level",
                type: "stringOptions",
                operator: "any of",
                value: ["default"],
              },
            ],
          }),
        ],
        schedulerDeps,
      });

      expect(schedulerDeps.upsertJobExecution).toHaveBeenCalled();
      expect(schedulerDeps.enqueueEvalJob).toHaveBeenCalled();
    });

    it("should process config when filter is empty (matches all)", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation();

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [createMockConfig({ filter: [] })],
        schedulerDeps,
      });

      expect(schedulerDeps.upsertJobExecution).toHaveBeenCalled();
      expect(schedulerDeps.enqueueEvalJob).toHaveBeenCalled();
    });
  });

  describe("sampling", () => {
    it("should skip config and S3 upload when sampled out (sampling rate 0)", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation();

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [
          createMockConfig({
            sampling: { toNumber: () => 0 } as unknown as Prisma.Decimal,
          }),
        ],
        schedulerDeps,
      });

      expect(schedulerDeps.uploadObservationToS3).not.toHaveBeenCalled();
      expect(schedulerDeps.upsertJobExecution).not.toHaveBeenCalled();
      expect(schedulerDeps.enqueueEvalJob).not.toHaveBeenCalled();
    });

    it("should process config when sampling rate is 1 (always sample)", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation();

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [
          createMockConfig({
            sampling: { toNumber: () => 1 } as unknown as Prisma.Decimal,
          }),
        ],
        schedulerDeps,
      });

      expect(schedulerDeps.upsertJobExecution).toHaveBeenCalled();
      expect(schedulerDeps.enqueueEvalJob).toHaveBeenCalled();
    });

    it("should deterministically create nested samples across configs", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation({ span_id: "obs-123" });

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [
          createMockConfig({
            id: "sampled-out-config",
            sampling: { toNumber: () => 0.5 } as unknown as Prisma.Decimal,
          }),
          createMockConfig({
            id: "sampled-in-config",
            sampling: { toNumber: () => 0.7 } as unknown as Prisma.Decimal,
          }),
        ],
        schedulerDeps,
      });

      expect(schedulerDeps.uploadObservationToS3).toHaveBeenCalledTimes(1);
      expect(schedulerDeps.upsertJobExecution).toHaveBeenCalledTimes(1);
      expect(schedulerDeps.upsertJobExecution).toHaveBeenCalledWith(
        expect.objectContaining({ jobConfigurationId: "sampled-in-config" }),
      );
      expect(schedulerDeps.enqueueEvalJob).toHaveBeenCalledTimes(1);
    });
  });

  describe("job creation and enqueuing", () => {
    it("should create job execution with correct data", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation();
      const config = createMockConfig();

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [config],
        schedulerDeps,
      });

      const expectedJobExecutionId = createW3CTraceId(
        JSON.stringify([
          "observation-eval",
          config.id,
          observation.trace_id,
          observation.span_id,
        ]),
      );
      expect(schedulerDeps.upsertJobExecution).toHaveBeenCalledWith({
        id: expectedJobExecutionId,
        projectId: "project-789",
        jobConfigurationId: "config-1",
        jobInputTraceId: "trace-456",
        jobInputObservationId: "obs-123",
        jobTemplateId: config.evalTemplateId,
        status: JobExecutionStatus.PENDING,
      });
    });

    it("should enqueue job with correct parameters", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      schedulerDeps.uploadObservationToS3 = vi
        .fn<ObservationEvalSchedulerDeps["uploadObservationToS3"]>()
        .mockResolvedValue("observations/project-789/obs-123.json");
      const observation = createMockObservation();
      const config = createMockConfig();

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [config],
        schedulerDeps,
      });

      const expectedJobExecutionId = createW3CTraceId(
        JSON.stringify([
          "observation-eval",
          config.id,
          observation.trace_id,
          observation.span_id,
        ]),
      );
      expect(schedulerDeps.enqueueEvalJob).toHaveBeenCalledWith({
        jobExecutionId: expectedJobExecutionId,
        projectId: "project-789",
        observationS3Path: "observations/project-789/obs-123.json",
        delay: 0,
        evalTemplateType: EvalTemplateType.LLM_AS_JUDGE,
      });
    });

    it("should propagate assignment failures after all assignments settle", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      schedulerDeps.enqueueEvalJob = vi
        .fn<ObservationEvalSchedulerDeps["enqueueEvalJob"]>()
        .mockRejectedValueOnce(new Error("First enqueue failed"))
        .mockRejectedValueOnce(new Error("Second enqueue failed"));

      const schedulingPromise = scheduleObservationEvals({
        observation: createMockObservation(),
        loadSnapshot: () => createMockObservation(),
        configs: [
          createMockConfig({ id: "config-1" }),
          createMockConfig({ id: "config-2" }),
        ],
        schedulerDeps,
      });

      await expect(schedulingPromise).rejects.toMatchObject({
        name: "AggregateError",
        message: expect.stringContaining("First enqueue failed"),
        errors: [
          expect.objectContaining({ message: "First enqueue failed" }),
          expect.objectContaining({ message: "Second enqueue failed" }),
        ],
      });
      expect(schedulerDeps.enqueueEvalJob).toHaveBeenCalledTimes(2);
    });

    it("should pass code template type to the scheduler deps", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation();
      const config = createMockConfig({
        evalTemplate: { type: EvalTemplateType.CODE },
      });

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [config],
        schedulerDeps,
      });

      expect(schedulerDeps.enqueueEvalJob).toHaveBeenCalledWith(
        expect.objectContaining({
          evalTemplateType: EvalTemplateType.CODE,
        }),
      );
    });

    it("should create distinct job executions for repeated observation ids on different traces", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const config = createMockConfig();
      const firstObservation = createMockObservation({
        span_id: "reused-observation-id",
        trace_id: "trace-a",
      });
      const secondObservation = createMockObservation({
        span_id: "reused-observation-id",
        trace_id: "trace-b",
      });

      await scheduleObservationEvals({
        observation: firstObservation,
        loadSnapshot: () => firstObservation,
        configs: [config],
        schedulerDeps,
      });
      await scheduleObservationEvals({
        observation: secondObservation,
        loadSnapshot: () => secondObservation,
        configs: [config],
        schedulerDeps,
      });

      expect(schedulerDeps.upsertJobExecution).toHaveBeenCalledTimes(2);

      const firstJobExecutionId = createW3CTraceId(
        JSON.stringify([
          "observation-eval",
          config.id,
          firstObservation.trace_id,
          firstObservation.span_id,
        ]),
      );
      const secondJobExecutionId = createW3CTraceId(
        JSON.stringify([
          "observation-eval",
          config.id,
          secondObservation.trace_id,
          secondObservation.span_id,
        ]),
      );

      expect(firstJobExecutionId).not.toBe(secondJobExecutionId);
      expect(schedulerDeps.upsertJobExecution).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ id: firstJobExecutionId }),
      );
      expect(schedulerDeps.upsertJobExecution).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ id: secondJobExecutionId }),
      );
      expect(schedulerDeps.uploadObservationToS3).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          traceId: firstObservation.trace_id,
          observationId: firstObservation.span_id,
        }),
      );
      expect(schedulerDeps.uploadObservationToS3).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          traceId: secondObservation.trace_id,
          observationId: secondObservation.span_id,
        }),
      );
    });
  });

  describe("multiple configs", () => {
    it("should fan out a matching rule to its executable assignments", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation();
      const rule = createMockRule({
        assignments: [
          {
            id: "assignment-1",
            evaluatorId: "evaluator-1",
            variableMapping: null,
            evaluator: {
              id: "evaluator-1",
              projectId: "project-789",
              type: EvalTemplateType.LLM_AS_JUDGE,
            },
          },
          {
            id: "assignment-2",
            evaluatorId: "evaluator-2",
            variableMapping: null,
            evaluator: {
              id: "evaluator-2",
              projectId: "project-789",
              type: EvalTemplateType.CODE,
            },
          },
        ],
      });

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [rule],
        schedulerDeps,
      });

      expect(schedulerDeps.uploadObservationToS3).toHaveBeenCalledTimes(1);
      expect(schedulerDeps.upsertJobExecution).toHaveBeenCalledTimes(2);
      expect(schedulerDeps.upsertJobExecution).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          id: createW3CTraceId(
            JSON.stringify([
              "observation-eval",
              rule.id,
              "assignment-1",
              observation.trace_id,
              observation.span_id,
            ]),
          ),
          jobConfigurationId: rule.id,
          // Evaluator v2 resolves its definition at pickup, so nothing is
          // pinned onto the job execution here.
          jobTemplateId: null,
        }),
      );
      expect(schedulerDeps.upsertJobExecution).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ jobConfigurationId: rule.id }),
      );
      expect(schedulerDeps.enqueueEvalJob).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ evalTemplateType: EvalTemplateType.CODE }),
      );
    });

    it("should carry evaluator identity in the queue payload", async () => {
      const schedulerDeps = createMockSchedulerDeps();

      await scheduleObservationEvals({
        observation: createMockObservation(),
        loadSnapshot: () => createMockObservation(),
        configs: [createMockRule()],
        schedulerDeps,
      });

      const payload = vi.mocked(schedulerDeps.enqueueEvalJob).mock.calls[0]![0];
      expect(payload).toMatchObject({
        evaluatorId: "evaluator-1",
        evaluationRuleId: "rule-1",
      });
      // The executor resolves the evaluator's current version on pickup.
      expect(payload).not.toHaveProperty("evaluatorVersionId");
    });

    it("should omit the rule id for evaluators addressed without a rule", async () => {
      const schedulerDeps = createMockSchedulerDeps();

      await scheduleObservationEvals({
        observation: createMockObservation(),
        loadSnapshot: () => createMockObservation(),
        configs: [createMockRule({ id: "rule-1", ruleId: null })],
        schedulerDeps,
        executionMode: "MANUAL",
      });

      expect(schedulerDeps.upsertJobExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          jobConfigurationId: "rule-1",
          jobTemplateId: "evaluator-1",
        }),
      );
      const payload = vi.mocked(schedulerDeps.enqueueEvalJob).mock.calls[0]![0];
      expect(payload).toMatchObject({ evaluatorId: "evaluator-1" });
      expect(payload).not.toHaveProperty("evaluationRuleId");
    });

    it("should carry a mapping override for ruleless batch runs", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const variableMapping = [
        { templateVariable: "output", selectedColumnId: "input" },
      ];

      await scheduleObservationEvals({
        observation: createMockObservation(),
        loadSnapshot: () => createMockObservation(),
        configs: [
          createMockRule({
            id: "evaluator-1",
            ruleId: null,
            assignments: [
              {
                id: "evaluator-1",
                evaluatorId: "evaluator-1",
                variableMapping,
                evaluator: {
                  id: "evaluator-1",
                  projectId: "project-789",
                  type: EvalTemplateType.LLM_AS_JUDGE,
                },
              },
            ],
          }),
        ],
        schedulerDeps,
        executionMode: "MANUAL",
      });

      expect(schedulerDeps.enqueueEvalJob).toHaveBeenCalledWith(
        expect.objectContaining({
          evaluatorId: "evaluator-1",
          variableMapping,
        }),
      );
    });

    it("should include an execution scope in the job identity", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation();
      const rule = createMockRule({
        id: "evaluator-1",
        ruleId: null,
        assignments: [
          {
            id: "evaluator-1",
            evaluatorId: "evaluator-1",
            variableMapping: null,
            evaluator: {
              id: "evaluator-1",
              projectId: "project-789",
              type: EvalTemplateType.LLM_AS_JUDGE,
            },
          },
        ],
      });

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [rule],
        schedulerDeps,
        executionMode: "MANUAL",
        executionScopeId: "batch-action-1",
      });

      const scopedJobExecutionId = createW3CTraceId(
        JSON.stringify([
          "observation-eval",
          "evaluator-1",
          "evaluator-1",
          observation.trace_id,
          observation.span_id,
          "batch-action-1",
        ]),
      );
      const unscopedJobExecutionId = createW3CTraceId(
        JSON.stringify([
          "observation-eval",
          "evaluator-1",
          "evaluator-1",
          observation.trace_id,
          observation.span_id,
        ]),
      );

      expect(scopedJobExecutionId).not.toBe(unscopedJobExecutionId);
      expect(schedulerDeps.upsertJobExecution).toHaveBeenCalledWith(
        expect.objectContaining({ id: scopedJobExecutionId }),
      );
    });

    it("should keep live eval job identity unchanged when no execution scope is passed", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation();
      const rule = createMockRule();

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [rule],
        schedulerDeps,
      });

      expect(schedulerDeps.upsertJobExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          id: createW3CTraceId(
            JSON.stringify([
              "observation-eval",
              rule.id,
              "assignment-1",
              observation.trace_id,
              observation.span_id,
            ]),
          ),
        }),
      );
    });

    it("should omit mapping when a ruleless batch run inherits the version mapping", async () => {
      const schedulerDeps = createMockSchedulerDeps();

      await scheduleObservationEvals({
        observation: createMockObservation(),
        loadSnapshot: () => createMockObservation(),
        configs: [createMockRule({ id: "evaluator-1", ruleId: null })],
        schedulerDeps,
        executionMode: "MANUAL",
      });

      const payload = vi.mocked(schedulerDeps.enqueueEvalJob).mock.calls[0]![0];
      expect(payload).toMatchObject({ evaluatorId: "evaluator-1" });
      expect(payload).not.toHaveProperty("variableMapping");
    });

    it("should omit mapping for rule-backed assignments", async () => {
      const schedulerDeps = createMockSchedulerDeps();

      await scheduleObservationEvals({
        observation: createMockObservation(),
        loadSnapshot: () => createMockObservation(),
        configs: [
          createMockRule({
            assignments: [
              {
                id: "assignment-1",
                evaluatorId: "evaluator-1",
                variableMapping: [
                  { templateVariable: "output", selectedColumnId: "input" },
                ],
                evaluator: {
                  id: "evaluator-1",
                  projectId: "project-789",
                  type: EvalTemplateType.LLM_AS_JUDGE,
                },
              },
            ],
          }),
        ],
        schedulerDeps,
      });

      const payload = vi.mocked(schedulerDeps.enqueueEvalJob).mock.calls[0]![0];
      expect(payload).toMatchObject({
        evaluatorId: "evaluator-1",
        evaluationRuleId: "rule-1",
      });
      expect(payload).not.toHaveProperty("variableMapping");
    });

    it("should not carry evaluator identity for legacy configs", async () => {
      const schedulerDeps = createMockSchedulerDeps();

      await scheduleObservationEvals({
        observation: createMockObservation(),
        loadSnapshot: () => createMockObservation(),
        configs: [createMockConfig()],
        schedulerDeps,
      });

      const payload = vi.mocked(schedulerDeps.enqueueEvalJob).mock.calls[0]![0];
      expect(payload).not.toHaveProperty("evaluatorId");
      expect(payload).not.toHaveProperty("evaluatorVersionId");
    });

    it("should skip a cross-project assignment without blocking siblings", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const executableAssignment = createMockRule().assignments[0]!;

      await scheduleObservationEvals({
        observation: createMockObservation(),
        loadSnapshot: () => createMockObservation(),
        configs: [
          createMockRule({
            assignments: [
              executableAssignment,
              {
                id: "foreign-assignment",
                evaluatorId: "foreign-evaluator",
                variableMapping: null,
                evaluator: {
                  id: "foreign-evaluator",
                  projectId: "other-project",
                  type: EvalTemplateType.CODE,
                },
              },
            ],
          }),
        ],
        schedulerDeps,
      });

      expect(schedulerDeps.uploadObservationToS3).toHaveBeenCalledTimes(1);
      expect(schedulerDeps.upsertJobExecution).toHaveBeenCalledTimes(1);
      expect(schedulerDeps.enqueueEvalJob).toHaveBeenCalledWith(
        expect.objectContaining({ evaluatorId: "evaluator-1" }),
      );
    });

    it("should process multiple matching configs independently", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      schedulerDeps.upsertJobExecution = vi
        .fn<ObservationEvalSchedulerDeps["upsertJobExecution"]>()
        .mockResolvedValueOnce({ id: "job-exec-1" })
        .mockResolvedValueOnce({ id: "job-exec-2" })
        .mockResolvedValueOnce({ id: "job-exec-3" });
      const observation = createMockObservation();

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [
          createMockConfig({ id: "config-1" }),
          createMockConfig({ id: "config-2" }),
          createMockConfig({ id: "config-3" }),
        ],
        schedulerDeps,
      });

      // S3 upload only once
      expect(schedulerDeps.uploadObservationToS3).toHaveBeenCalledTimes(1);

      // Job creation for each config
      expect(schedulerDeps.upsertJobExecution).toHaveBeenCalledTimes(3);
      expect(schedulerDeps.enqueueEvalJob).toHaveBeenCalledTimes(3);
    });

    it("should skip only non-matching configs", async () => {
      const schedulerDeps = createMockSchedulerDeps();
      const observation = createMockObservation({ type: "generation" });

      await scheduleObservationEvals({
        observation,
        loadSnapshot: () => observation,
        configs: [
          createMockConfig({
            id: "config-1",
            filter: [
              {
                column: "type",
                type: "stringOptions",
                operator: "any of",
                value: ["generation"],
              },
            ],
          }),
          createMockConfig({
            id: "config-2",
            filter: [
              {
                column: "type",
                type: "stringOptions",
                operator: "any of",
                value: ["span"],
              },
            ],
          }),
          createMockConfig({
            id: "config-3",
            filter: [],
          }),
        ],
        schedulerDeps,
      });

      // Should create jobs for config-1 and config-3, but not config-2
      expect(schedulerDeps.upsertJobExecution).toHaveBeenCalledTimes(2);
      expect(schedulerDeps.enqueueEvalJob).toHaveBeenCalledTimes(2);
    });
  });
});
