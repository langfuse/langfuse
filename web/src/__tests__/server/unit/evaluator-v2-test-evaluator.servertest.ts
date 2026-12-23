import {
  createNumericEvalOutputDefinition,
  LLMAdapter,
} from "@langfuse/shared";
import {
  DefaultEvalModelService,
  findModel,
  generateLlmEvaluatorOutput,
  getObservationsWithIOForSessionFromEvents,
  resolveConfiguredCodeEvalDispatcher,
  runCodeBasedEvaluationDispatch,
} from "@langfuse/shared/src/server";
import { getObservationForEvalById } from "@/src/features/evals/server/getObservationForEvalById";
import {
  testEvaluator,
  testEvaluatorOnSession,
} from "@/src/features/evals/v2/server/evaluators/testEvaluator";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/src/features/evals/server/getObservationForEvalById", () => ({
  getObservationForEvalById: vi.fn(),
}));

vi.mock("@langfuse/shared/src/server", async () => ({
  ...(await vi.importActual("@langfuse/shared/src/server")),
  DefaultEvalModelService: {
    fetchValidModelConfig: vi.fn(),
  },
  generateLlmEvaluatorOutput: vi.fn(),
  findModel: vi.fn(),
  getObservationsWithIOForSessionFromEvents: vi.fn(),
  resolveConfiguredCodeEvalDispatcher: vi.fn(),
  runCodeBasedEvaluationDispatch: vi.fn(),
}));

type ValidModelConfig = Extract<
  Awaited<ReturnType<typeof DefaultEvalModelService.fetchValidModelConfig>>,
  { valid: true }
>["config"];

describe("testEvaluator", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getObservationForEvalById).mockResolvedValue({
      output: '{"answer":"It arrives tomorrow."}',
    } as never);
    vi.mocked(DefaultEvalModelService.fetchValidModelConfig).mockResolvedValue({
      valid: true,
      config: {
        provider: "openai-test",
        model: "gpt-4.1-mini",
        modelParams: undefined,
        apiKey: {
          secretKey: "encrypted",
          extraHeaders: null,
          baseURL: "http://127.0.0.1:4011/v1",
          config: null,
          adapter: LLMAdapter.OpenAI,
        },
      } as unknown as ValidModelConfig,
    });
    vi.mocked(generateLlmEvaluatorOutput).mockResolvedValue({
      output: { score: 1, reasoning: "Correct" },
      usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
    } as never);
    vi.mocked(findModel).mockResolvedValue({
      model: null,
      pricingTiers: [
        {
          id: "default-tier",
          name: "Default",
          isDefault: true,
          priority: 0,
          conditions: [],
          prices: [
            {
              usageType: "input",
              price: { mul: () => ({ toNumber: () => 0.001 }) },
            },
            {
              usageType: "output",
              price: { mul: () => ({ toNumber: () => 0.002 }) },
            },
          ],
        },
      ],
    } as never);
  });

  it("loads the selected observation and resolves evaluator variables on the server", async () => {
    const startTime = new Date("2026-08-11T12:00:00.000Z");

    await expect(
      testEvaluator({
        orgId: "org-1",
        projectId: "project-1",
        evaluatorId: "evaluator-1",
        observationId: "observation-1",
        traceId: "trace-1",
        startTime,
        shouldReadFromObservationsTable: true,
        definition: {
          type: "LLM_AS_JUDGE",
          promptMessages: [
            { role: "system", content: "Judge consistently" },
            { role: "user", content: "Judge {{answer}}" },
          ],
          provider: null,
          model: null,
          modelParams: null,
          vars: ["answer"],
          variableMapping: [
            {
              templateVariable: "answer",
              selectedColumnId: "output",
              jsonSelector: "$.answer",
            },
          ],
          outputDefinition: createNumericEvalOutputDefinition({
            scoreDescription: "Correctness",
            reasoningDescription: "Why the answer is correct",
          }),
        },
      }),
    ).resolves.toMatchObject({
      success: true,
      result: { dataType: "NUMERIC", score: 1, reasoning: "Correct" },
      estimatedCostUsd: 0.003,
      durationMs: expect.any(Number),
    });

    expect(getObservationForEvalById).toHaveBeenCalledWith({
      projectId: "project-1",
      id: "observation-1",
      traceId: "trace-1",
      startTime,
      shouldReadFromObservationsTable: true,
    });
    // Live runs send the model this same call, so Test reproduces them.
    expect(generateLlmEvaluatorOutput).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "project-1",
        messages: [
          expect.objectContaining({
            role: "system",
            content: "Judge consistently",
          }),
          expect.objectContaining({
            role: "user",
            content: "Judge It arrives tomorrow.",
          }),
        ],
        outputResultSchema: expect.objectContaining({
          shape: expect.objectContaining({
            reasoning: expect.anything(),
            score: expect.anything(),
          }),
        }),
        trace: expect.objectContaining({
          evaluationContext: {
            evaluatorId: "evaluator-1",
            evaluatorExecutionIsTest: true,
          },
          metadata: expect.objectContaining({
            evaluator_id: "evaluator-1",
            evaluator_test: "true",
            target_trace_id: "trace-1",
            target_observation_id: "observation-1",
          }),
        }),
      }),
    );
  });

  it("treats a missing mapping as empty when the prompt has no variables", async () => {
    await expect(
      testEvaluator({
        orgId: "org-1",
        projectId: "project-1",
        evaluatorId: "evaluator-1",
        observationId: "observation-1",
        traceId: "trace-1",
        startTime: new Date("2026-08-11T12:00:00.000Z"),
        definition: {
          type: "LLM_AS_JUDGE",
          promptMessages: [{ role: "user", content: "Judge this response" }],
          provider: null,
          model: null,
          modelParams: null,
          vars: [],
          variableMapping: null,
          outputDefinition: createNumericEvalOutputDefinition({
            scoreDescription: "Correctness",
            reasoningDescription: "Why the answer is correct",
          }),
        },
      }),
    ).resolves.toMatchObject({ success: true });
  });

  it("rejects a missing mapping when the prompt has variables", async () => {
    await expect(
      testEvaluator({
        orgId: "org-1",
        projectId: "project-1",
        evaluatorId: "evaluator-1",
        observationId: "observation-1",
        traceId: "trace-1",
        startTime: new Date("2026-08-11T12:00:00.000Z"),
        definition: {
          type: "LLM_AS_JUDGE",
          promptMessages: [{ role: "user", content: "Judge {{answer}}" }],
          provider: null,
          model: null,
          modelParams: null,
          vars: ["answer"],
          variableMapping: null,
          outputDefinition: createNumericEvalOutputDefinition({
            scoreDescription: "Correctness",
            reasoningDescription: "Why the answer is correct",
          }),
        },
      }),
    ).rejects.toThrow("Missing mappings for evaluator variables: answer");
  });

  it("loads the selected observation and dispatches a code evaluator with canonical variables", async () => {
    const startTime = new Date("2026-08-11T12:00:00.000Z");
    vi.mocked(getObservationForEvalById).mockResolvedValue({
      input: '{"question":"Where is my order?"}',
      output: '{"answer":"It arrives tomorrow."}',
      metadata: { customerTier: "pro" },
      tool_calls: [],
      tool_call_names: [],
      experiment_id: "experiment-1",
      experiment_item_expected_output: "It arrives tomorrow.",
      experiment_item_metadata: { source: "test" },
    } as never);
    vi.mocked(resolveConfiguredCodeEvalDispatcher).mockReturnValue({
      name: "test-dispatcher",
    } as never);
    vi.mocked(runCodeBasedEvaluationDispatch).mockResolvedValue({
      success: true,
      result: { score: 1 },
      executionTraceId: "execution-trace-1",
      executionTraceFromTimestamp: startTime,
    } as never);

    await expect(
      testEvaluator({
        orgId: "org-1",
        projectId: "project-1",
        evaluatorId: "evaluator-1",
        observationId: "observation-1",
        traceId: "trace-1",
        startTime,
        definition: {
          type: "CODE",
          sourceCode: "return { score: 1 };",
          sourceCodeLanguage: "TYPESCRIPT",
        },
      }),
    ).resolves.toMatchObject({ success: true, result: { score: 1 } });

    expect(runCodeBasedEvaluationDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org-1",
        projectId: "project-1",
        extractedVariables: [
          { var: "input", value: { question: "Where is my order?" } },
          { var: "output", value: { answer: "It arrives tomorrow." } },
          { var: "metadata", value: { customerTier: "pro" } },
          { var: "toolCalls", value: [] },
          {
            var: "experimentItemExpectedOutput",
            value: "It arrives tomorrow.",
          },
          { var: "experimentItemMetadata", value: { source: "test" } },
        ],
        hasExperimentContext: true,
        evaluationContext: {
          evaluatorId: "evaluator-1",
          evaluatorExecutionIsTest: true,
        },
        metadata: expect.objectContaining({
          evaluator_id: "evaluator-1",
          evaluator_test: "true",
          target_trace_id: "trace-1",
          target_observation_id: "observation-1",
        }),
      }),
    );
  });

  it("judges the session's assembled threads with an LLM evaluator", async () => {
    const timestamp = new Date("2026-08-11T12:00:00.000Z");
    vi.mocked(getObservationsWithIOForSessionFromEvents).mockResolvedValue({
      observations: [
        {
          id: "generation-1",
          traceId: "trace-1",
          type: "GENERATION",
          name: "chat",
          parentObservationId: null,
          environment: "default",
          startTime: timestamp,
          endTime: timestamp,
          input: [{ role: "user", content: "Where is my order?" }],
          output: { role: "assistant", content: "It arrives tomorrow." },
          metadata: {},
          level: "DEFAULT",
          statusMessage: null,
        },
      ],
    } as never);

    await expect(
      testEvaluatorOnSession({
        orgId: "org-1",
        projectId: "project-1",
        evaluatorId: "evaluator-1",
        sessionId: "session-1",
        timestamp,
        definition: {
          type: "LLM_AS_JUDGE",
          promptMessages: [{ role: "user", content: "Judge {{session}}" }],
          provider: null,
          model: null,
          modelParams: null,
          vars: ["session"],
          variableMapping: [
            { templateVariable: "session", selectedColumnId: "threads" },
          ],
          outputDefinition: createNumericEvalOutputDefinition({
            scoreDescription: "Helpfulness",
            reasoningDescription: "Why the session was helpful",
          }),
        },
      }),
    ).resolves.toMatchObject({
      success: true,
      result: { dataType: "NUMERIC", score: 1, reasoning: "Correct" },
      variables: [{ var: "session", value: expect.any(Array) }],
    });

    expect(getObservationsWithIOForSessionFromEvents).toHaveBeenCalledWith({
      projectId: "project-1",
      sessionId: "session-1",
      timestamp,
    });
    const call = vi.mocked(generateLlmEvaluatorOutput).mock.calls[0]![0];
    expect(JSON.stringify(call.messages)).toContain("Where is my order?");
    expect(call.trace.metadata).toEqual({
      evaluator_id: "evaluator-1",
      evaluator_test: "true",
      target_session_id: "session-1",
    });
  });

  it("dispatches a code evaluator on the session's assembled threads", async () => {
    const timestamp = new Date("2026-08-11T12:00:00.000Z");
    vi.mocked(getObservationsWithIOForSessionFromEvents).mockResolvedValue({
      observations: [
        {
          id: "generation-1",
          traceId: "trace-1",
          type: "GENERATION",
          name: "chat",
          parentObservationId: null,
          environment: "default",
          startTime: timestamp,
          endTime: timestamp,
          input: [{ role: "user", content: "Where is my order?" }],
          output: { role: "assistant", content: "It arrives tomorrow." },
          metadata: {},
          level: "DEFAULT",
          statusMessage: null,
        },
      ],
    } as never);
    vi.mocked(resolveConfiguredCodeEvalDispatcher).mockReturnValue({
      name: "test-dispatcher",
    } as never);
    vi.mocked(runCodeBasedEvaluationDispatch).mockResolvedValue({
      success: true,
      scores: [{ name: "resolved", value: 1 }],
      executionTraceId: "execution-trace-1",
      executionTraceFromTimestamp: timestamp,
    } as never);

    await expect(
      testEvaluatorOnSession({
        orgId: "org-1",
        projectId: "project-1",
        evaluatorId: "evaluator-1",
        sessionId: "session-1",
        timestamp,
        definition: {
          type: "CODE",
          sourceCode: "return { scores: [] };",
          sourceCodeLanguage: "TYPESCRIPT",
        },
      }),
    ).resolves.toMatchObject({
      success: true,
      scores: [{ name: "resolved", value: 1 }],
    });

    const call = vi.mocked(runCodeBasedEvaluationDispatch).mock.calls[0]![0];
    expect(call.targetType).toBe("session");
    expect(call.extractedVariables).toEqual([
      { var: "threads", value: expect.any(Array) },
    ]);
    expect(JSON.stringify(call.extractedVariables)).toContain(
      "Where is my order?",
    );
  });
});
