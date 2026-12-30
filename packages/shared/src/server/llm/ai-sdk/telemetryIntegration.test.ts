import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { context } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { createOpenAI } from "@ai-sdk/openai";

import { encrypt } from "../../../encryption";
import { env } from "../../../env";
import {
  ChatMessage,
  ChatMessageRole,
  ChatMessageType,
  LLMAdapter,
  type ModelParams,
  type TraceSinkParams,
} from "../types";
import {
  createLLMOutput,
  generateLLMText,
  mapLegacyLLMCompletionParams,
} from "../llmText";

const publishToOtelIngestionQueue = vi.fn().mockResolvedValue(undefined);

vi.mock("../../otel/OtelIngestionProcessor", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../otel/OtelIngestionProcessor")>();
  return {
    ...actual,
    OtelIngestionProcessor: class {
      publishToOtelIngestionQueue = publishToOtelIngestionQueue;
    },
  };
});

vi.mock("@ai-sdk/openai", () => ({
  createOpenAI: vi.fn(),
}));

const VALID_TRACE_ID = "0af7651916cd43dd8448eb211c80319c";

const traceSinkParams: TraceSinkParams = {
  targetProjectId: "project-1",
  traceId: VALID_TRACE_ID,
  traceName: "Execute evaluator: helpfulness",
  environment: "langfuse-llm-judge",
  metadata: {
    job_execution_id: "job-1",
    evaluator_id: "evaluator-1",
    evaluation_rule_id: "legacy-rule-1",
    job_configuration_id: "legacy-rule-1",
    evaluator_test: "true",
  },
  evaluationContext: {
    evaluatorId: "evaluator-1",
    evaluationRuleId: "legacy-rule-1",
    evaluatorExecutionIsTest: true,
  },
};

const modelParams: ModelParams = {
  provider: "openai",
  adapter: LLMAdapter.OpenAI,
  model: "gpt-4o",
  max_tokens: 128,
};

// System-first message lists are the norm for compiled experiment prompts and
// playground calls; AI SDK v7 rejects system messages in `messages` unless
// allowSystemInMessages is set, so this shape must go through the REAL
// generateText here (regression: every experiment item failed instantly with
// InvalidPromptError and undefined output).
const messages: ChatMessage[] = [
  {
    type: ChatMessageType.System,
    role: ChatMessageRole.System,
    content: "You answer in a single word.",
  },
  { type: ChatMessageType.User, role: ChatMessageRole.User, content: "Hi" },
];

// The AI SDK OTel integration parents its spans through the active OTel
// context; production web/worker runtimes register a context manager as part
// of their tracing setup, which this test mirrors.
const contextManager = new AsyncLocalStorageContextManager();

beforeAll(() => {
  context.setGlobalContextManager(contextManager.enable());
});

afterAll(() => {
  context.disable();
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createOpenAI).mockReturnValue({
    chat: () =>
      new MockLanguageModelV4({
        provider: "openai",
        modelId: "gpt-4o",
        doGenerate: {
          response: { modelId: "gpt-4o-2024-08-06" },
          content: [{ type: "text", text: "Hello there" }],
          finishReason: { unified: "stop", raw: "stop" },
          usage: {
            inputTokens: {
              total: 3,
              noCache: 3,
              cacheRead: undefined,
              cacheWrite: undefined,
            },
            outputTokens: { total: 5, text: 5, reasoning: undefined },
          },
          warnings: [],
        },
      }),
  } as never);
});

describe("AI SDK telemetry integration", () => {
  it("uses the trace input override for both root and generation spans", async () => {
    const originalReference =
      "@@@langfuseMedia:type=image/jpeg|id=image-1|source=base64@@@";
    const signedUrl = "https://signed.example/image-1?signature=secret";
    const mapped = mapLegacyLLMCompletionParams({
      messages: [
        {
          type: ChatMessageType.User,
          role: ChatMessageRole.User,
          content: originalReference,
        },
      ],
      modelParams,
      connection: { secretKey: encrypt("sk-test") },
    });

    await generateLLMText({
      ...mapped,
      messages: [{ role: "user", content: signedUrl }],
      traceInput: [
        {
          role: "user",
          content: [
            { type: "text", text: "Inspect " },
            {
              type: "file",
              data: originalReference,
              mediaType: "image/jpeg",
            },
          ],
        },
      ],
      trace: traceSinkParams,
    });

    const resourceSpans = publishToOtelIngestionQueue.mock.calls[0][0];
    const spans = resourceSpans.flatMap((rs: any) =>
      rs.scopeSpans.flatMap((ss: any) => ss.spans),
    );
    const serializedAttributes = JSON.stringify(
      spans.flatMap((span: any) => span.attributes),
    );
    expect(serializedAttributes.match(/@@@langfuseMedia/g)).toHaveLength(2);
    expect(serializedAttributes).toContain(originalReference);
    expect(serializedAttributes).toContain("Inspect");
    expect(serializedAttributes).toContain("text");
    expect(serializedAttributes).toContain("file");
    expect(serializedAttributes).toContain("mediaType");
    expect(serializedAttributes).not.toContain(signedUrl);
    expect(serializedAttributes).not.toContain("signature=secret");
  });

  it("captures generateText spans under the Langfuse trace and converts them via the OTel ingestion pipeline", async () => {
    const result = await generateLLMText({
      ...mapLegacyLLMCompletionParams({
        messages,
        modelParams,
        connection: { secretKey: encrypt("sk-test") },
      }),
      timeout: 10_000,
      trace: traceSinkParams,
    });

    expect(result.text).toBe("Hello there");
    expect(publishToOtelIngestionQueue).toHaveBeenCalledTimes(1);

    const resourceSpans = publishToOtelIngestionQueue.mock.calls[0][0];
    const spans = resourceSpans.flatMap((rs: any) =>
      rs.scopeSpans.flatMap((ss: any) => ss.spans),
    );

    // The evaluator trace is the root span, with the model call written on it.
    expect(spans).toHaveLength(1);
    expect(spans[0].traceId.toLowerCase()).toBe(VALID_TRACE_ID);
    expect(spans[0].parentSpanId ?? "").toBe("");
    expect(spans[0].name).toBe("Execute evaluator: helpfulness");

    const generationSpan = spans[0];
    expect(
      Object.fromEntries(
        generationSpan.attributes.map((attribute: any) => [
          attribute.key,
          attribute.value.stringValue ?? attribute.value,
        ]),
      ),
    ).toMatchObject({
      "gen_ai.operation.name": "chat",
      "gen_ai.provider.name": "openai",
      "gen_ai.request.model": "gpt-4o",
      "gen_ai.response.model": "gpt-4o-2024-08-06",
    });

    // The captured spans convert through the real OTel ingestion processor —
    // the same code path the public /api/public/otel/v1/traces endpoint uses.
    const { OtelIngestionProcessor } = await vi.importActual<
      typeof import("../../otel/OtelIngestionProcessor")
    >("../../otel/OtelIngestionProcessor");
    const processor = new OtelIngestionProcessor({
      projectId: "project-1",
      publicKey: "",
      sdkName: "langfuse-internal-ai-sdk",
      sdkVersion: "unknown",
      // Mirrors production: publishInternalOtelSpans flags internal batches,
      // and the queue passes the flag through to the processor. Without it,
      // extractEnvironment applies the public schema and strips "langfuse-".
      isLangfuseInternal: true,
    });
    // The seen-traces dedup cache is Redis-backed; CI runs shared tests
    // without a Redis service, so the lookup would hang until test timeout.
    vi.spyOn(
      processor as unknown as { getSeenTracesSet: () => Promise<Set<string>> },
      "getSeenTracesSet",
    ).mockResolvedValue(new Set());
    const events = await processor.processToIngestionEvents(resourceSpans);

    expect(events.length).toBeGreaterThan(0);

    const traceEvents = events.filter((event) =>
      event.type.startsWith("trace-"),
    );
    expect(traceEvents.length).toBeGreaterThan(0);
    const fullTraceEvent = traceEvents.find(
      (event) => (event.body as { name?: string }).name,
    );
    expect(fullTraceEvent).toBeDefined();
    expect(fullTraceEvent!.body).toMatchObject({
      id: VALID_TRACE_ID,
      name: "Execute evaluator: helpfulness",
      environment: "langfuse-llm-judge",
    });

    // The model call span materializes as a generation with usage — and it is
    // the ONLY costed observation. This is the double-costing regression
    // guard: @ai-sdk/otel put gen_ai.usage on both the operation and the
    // model-call span, doubling every internal trace's cost.
    const observationEvents = events.filter(
      (event) => !event.type.startsWith("trace-"),
    );
    const costedObservations = observationEvents.filter((event) => {
      const body = event.body as {
        model?: string;
        usageDetails?: Record<string, unknown>;
      };
      return (
        body.model !== undefined ||
        Object.keys(body.usageDetails ?? {}).length > 0
      );
    });
    expect(costedObservations).toHaveLength(1);
    const generation = costedObservations[0];
    expect(generation.type).toBe("generation-create");
    expect(generation.body).toMatchObject({
      name: "Execute evaluator: helpfulness",
      model: "gpt-4o-2024-08-06",
      usageDetails: { input: 3, output: 5 },
      environment: "langfuse-llm-judge",
      metadata: {
        job_execution_id: "job-1",
        evaluator_id: "evaluator-1",
        evaluation_rule_id: "legacy-rule-1",
        job_configuration_id: "legacy-rule-1",
        evaluator_test: "true",
      },
    });
    const generationMetadata = (
      generation.body as {
        metadata: { attributes?: Record<string, unknown> };
      }
    ).metadata;
    expect(generationMetadata.attributes).toMatchObject({
      "gen_ai.operation.name": "chat",
      "langfuse.evaluator.id": "evaluator-1",
      "langfuse.evaluation.rule.id": "legacy-rule-1",
      "langfuse.evaluator.execution.is_test": "true",
    });

    const eventInputs = processor.processToEvent(resourceSpans);
    expect(eventInputs).toHaveLength(1);
    for (const eventInput of eventInputs) {
      expect(eventInput).toMatchObject({
        evaluationContext: {
          evaluatorId: "evaluator-1",
          evaluationRuleId: "legacy-rule-1",
          evaluatorExecutionIsTest: true,
        },
        metadata: {
          job_execution_id: "job-1",
          evaluator_id: "evaluator-1",
          evaluation_rule_id: "legacy-rule-1",
          job_configuration_id: "legacy-rule-1",
          evaluator_test: "true",
        },
      });
    }
  });

  it("tags experiment run items so the ingestion pipeline can schedule experiment evals", async () => {
    const experimentTraceId = "1af7651916cd43dd8448eb211c80319d";

    const result = await generateLLMText({
      ...mapLegacyLLMCompletionParams({
        messages,
        modelParams,
        connection: { secretKey: encrypt("sk-test") },
      }),
      timeout: 10_000,
      trace: {
        targetProjectId: "project-1",
        traceId: experimentTraceId,
        traceName: "dataset-run-item-abc12",
        environment: "langfuse-prompt-experiment",
        metadata: {
          dataset_id: "dataset-1",
          dataset_item_id: "item-1",
          structured_output_schema: {
            type: "object",
            properties: { answer: { type: "string" } },
          },
          experiment_name: "run name",
          experiment_run_name: "run-abc",
        },
        eventsWriter: {
          experimentContext: {
            id: "run-1",
            name: "run name",
            datasetId: "dataset-1",
            itemId: "item-1",
            itemVersion: "2026-01-01T00:00:00.000Z",
            itemExpectedOutput: { answer: 42 },
            metadata: { source: "test" },
          },
          write: async () => {},
        },
      },
    });

    expect(result.text).toBe("Hello there");
    expect(publishToOtelIngestionQueue).toHaveBeenCalledTimes(1);
    const resourceSpans = publishToOtelIngestionQueue.mock.calls[0][0];

    // Convert through the real processor exactly like the OTel ingestion
    // queue's eval-scheduling step (processToEvent -> createEventRecord).
    const { OtelIngestionProcessor } = await vi.importActual<
      typeof import("../../otel/OtelIngestionProcessor")
    >("../../otel/OtelIngestionProcessor");
    const eventInputs = new OtelIngestionProcessor({
      projectId: "project-1",
      publicKey: "",
      sdkName: "langfuse-internal-ai-sdk",
      sdkVersion: "unknown",
      // Mirrors production: internal batches reach the queue processor with
      // this flag set, keeping the reserved "langfuse-*" environment intact.
      isLangfuseInternal: true,
    }).processToEvent(resourceSpans);

    const roots = eventInputs.filter((input: any) => !input.parentSpanId);
    expect(roots).toHaveLength(1);
    const root = roots[0];

    // The run-item root observation is self-referencing, which is what the
    // queue-side guard requires to schedule experiment observation evals.
    expect(root.environment).toBe("langfuse-prompt-experiment");
    expect(root.experimentId).toBe("run-1");
    expect(root.experimentDatasetId).toBe("dataset-1");
    expect(root.experimentItemId).toBe("item-1");
    expect(root.experimentItemRootSpanId).toBe(root.spanId);
    expect(root.experimentItemExpectedOutput).toBe(
      JSON.stringify({ answer: 42 }),
    );

    // The root observation carries the completion IO that experiment eval
    // variable mapping reads.
    expect(root.input).toBeDefined();
    expect(root.output).toBeDefined();
    expect(String(root.output)).toContain("Hello there");

    // Child spans point at the root and never at themselves, so only the
    // run-item root can pass the queue-side eval guard. With the minimal
    // telemetry integration there is exactly one child: the generation.
    const children = eventInputs.filter((input: any) => input.parentSpanId);
    expect(children).toHaveLength(1);
    for (const child of children) {
      expect(child.environment).toBe("langfuse-prompt-experiment");
      expect(child.experimentItemRootSpanId).toBe(root.spanId);
      expect(child.spanId).not.toBe(root.spanId);
      expect(child.metadata).toMatchObject({
        dataset_id: "dataset-1",
        dataset_item_id: "item-1",
        experiment_name: "run name",
        experiment_run_name: "run-abc",
      });
      expect(child.metadata).not.toHaveProperty("structured_output_schema");
    }
  });

  it("records a low-cardinality error type on failed generation spans", async () => {
    const providerError = new APICallError({
      message: "Incorrect API key provided",
      url: "https://api.openai.com/v1/chat/completions",
      requestBodyValues: {},
      statusCode: 401,
    });
    vi.mocked(createOpenAI).mockReturnValue({
      chat: () =>
        new MockLanguageModelV4({
          provider: "openai",
          modelId: "gpt-4o",
          doGenerate: async () => {
            throw providerError;
          },
        }),
    } as never);

    await expect(
      generateLLMText({
        ...mapLegacyLLMCompletionParams({
          messages,
          modelParams,
          connection: { secretKey: encrypt("sk-test") },
        }),
        timeout: 10_000,
        trace: traceSinkParams,
      }),
    ).rejects.toBe(providerError);

    const resourceSpans = publishToOtelIngestionQueue.mock.calls[0][0];
    const spans = resourceSpans.flatMap((resourceSpan: any) =>
      resourceSpan.scopeSpans.flatMap((scopeSpan: any) => scopeSpan.spans),
    );
    const generationSpan = spans.find((span: any) => !span.parentSpanId);
    const attributes = Object.fromEntries(
      generationSpan.attributes.map((attribute: any) => [
        attribute.key,
        attribute.value.stringValue ?? attribute.value,
      ]),
    );

    expect(generationSpan.status).toMatchObject({ code: 2 });
    expect(attributes).toMatchObject({ "error.type": "AI_APICallError" });
    expect(
      (generationSpan.events ?? []).filter(
        (event: { name?: string }) => event.name === "exception",
      ),
    ).toHaveLength(1);
  });

  it("keeps the model response when structured output parsing fails", async () => {
    await expect(
      generateLLMText({
        ...mapLegacyLLMCompletionParams({
          messages,
          modelParams,
          connection: { secretKey: encrypt("sk-test") },
        }),
        output: createLLMOutput({
          type: "object",
          properties: { score: { type: "string" } },
          required: ["score"],
        }),
        timeout: 10_000,
        trace: traceSinkParams,
      }),
    ).rejects.toThrow();

    const resourceSpans = publishToOtelIngestionQueue.mock.calls[0][0];
    const { OtelIngestionProcessor } = await vi.importActual<
      typeof import("../../otel/OtelIngestionProcessor")
    >("../../otel/OtelIngestionProcessor");
    const eventInputs = new OtelIngestionProcessor({
      projectId: "project-1",
      publicKey: "",
      sdkName: "langfuse-internal-ai-sdk",
      sdkVersion: "unknown",
      isLangfuseInternal: true,
    }).processToEvent(resourceSpans);
    const rootEvent = eventInputs.find((input: any) => !input.parentSpanId);

    expect(rootEvent).toMatchObject({ level: "ERROR" });
    expect(String(rootEvent.output)).toContain("Hello there");
  });

  it("records unsupported media URL errors without downloading or calling the model", async () => {
    const configuredTransport = env.LANGFUSE_EVALUATOR_MEDIA_TRANSPORT;
    const model = new MockLanguageModelV4({
      provider: "openai",
      modelId: "gpt-4o",
      supportedUrls: {},
      doGenerate: {
        content: [{ type: "text", text: "should not run" }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: {
            total: 1,
            noCache: 1,
            cacheRead: undefined,
            cacheWrite: undefined,
          },
          outputTokens: { total: 1, text: 1, reasoning: undefined },
        },
        warnings: [],
      },
    });
    vi.mocked(createOpenAI).mockReturnValue({ chat: () => model } as never);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const errorMessage =
      "The interpolated prompt contains media with type image/png, but the selected model does not support this media type. To continue, narrow the variable mapping so it does not include this media, or select a model that supports image/png.";

    try {
      env.LANGFUSE_EVALUATOR_MEDIA_TRANSPORT = "url";
      await expect(
        generateLLMText({
          ...mapLegacyLLMCompletionParams({
            messages,
            modelParams,
            connection: { secretKey: encrypt("sk-test") },
          }),
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "file",
                  data: new URL("https://signed.example/image.png"),
                  mediaType: "image/png",
                },
              ],
            },
          ],
          timeout: 10_000,
          trace: traceSinkParams,
        }),
      ).rejects.toMatchObject({
        name: "LLMValidationError",
        message: errorMessage,
      });
    } finally {
      env.LANGFUSE_EVALUATOR_MEDIA_TRANSPORT = configuredTransport;
      fetchSpy.mockRestore();
    }

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(model.doGenerateCalls).toHaveLength(0);
    expect(publishToOtelIngestionQueue).toHaveBeenCalledTimes(1);

    const resourceSpans = publishToOtelIngestionQueue.mock.calls[0][0];
    const spans = resourceSpans.flatMap((resourceSpan: any) =>
      resourceSpan.scopeSpans.flatMap((scopeSpan: any) => scopeSpan.spans),
    );
    const rootSpan = spans.find((span: any) => !span.parentSpanId);
    const attributes = Object.fromEntries(
      rootSpan.attributes.map((attribute: any) => [
        attribute.key,
        attribute.value.stringValue ?? attribute.value,
      ]),
    );

    expect(rootSpan.status).toMatchObject({ code: 2, message: errorMessage });
    expect(attributes).toMatchObject({ "error.type": "LLMValidationError" });

    const { OtelIngestionProcessor } = await vi.importActual<
      typeof import("../../otel/OtelIngestionProcessor")
    >("../../otel/OtelIngestionProcessor");
    const eventInputs = new OtelIngestionProcessor({
      projectId: "project-1",
      publicKey: "",
      sdkName: "langfuse-internal-ai-sdk",
      sdkVersion: "unknown",
      isLangfuseInternal: true,
    }).processToEvent(resourceSpans);
    const rootEvent = eventInputs.find((input: any) => !input.parentSpanId);

    expect(rootEvent).toMatchObject({
      level: "ERROR",
      statusMessage: errorMessage,
      environment: "langfuse-llm-judge",
    });
  });

  it("keeps a retried evaluator call on the root span", async () => {
    let calls = 0;
    vi.mocked(createOpenAI).mockReturnValue({
      chat: () =>
        new MockLanguageModelV4({
          provider: "openai",
          modelId: "gpt-4o",
          doGenerate: async () => {
            calls += 1;
            if (calls === 1) {
              throw new APICallError({
                message: "Rate limit exceeded",
                url: "https://api.openai.com/v1/chat/completions",
                requestBodyValues: {},
                statusCode: 429,
                isRetryable: true,
              });
            }
            return {
              content: [{ type: "text", text: "Hello there" }],
              finishReason: { unified: "stop", raw: "stop" },
              usage: {
                inputTokens: {
                  total: 4,
                  noCache: 4,
                  cacheRead: undefined,
                  cacheWrite: undefined,
                },
                outputTokens: { total: 6, text: 6, reasoning: undefined },
              },
              warnings: [],
            };
          },
        }),
    } as never);

    const result = await generateLLMText({
      ...mapLegacyLLMCompletionParams({
        messages,
        modelParams,
        connection: { secretKey: encrypt("sk-test") },
      }),
      maxRetries: 1,
      timeout: 10_000,
      trace: traceSinkParams,
    });

    expect(result.text).toBe("Hello there");
    expect(calls).toBe(2);
    expect(publishToOtelIngestionQueue).toHaveBeenCalledTimes(1);

    const resourceSpans = publishToOtelIngestionQueue.mock.calls[0][0];
    const spans = resourceSpans.flatMap((resourceSpan: any) =>
      resourceSpan.scopeSpans.flatMap((scopeSpan: any) => scopeSpan.spans),
    );
    expect(spans).toHaveLength(1);

    const attributes = Object.fromEntries(
      spans[0].attributes.map((attribute: any) => [
        attribute.key,
        attribute.value.stringValue ??
          attribute.value.intValue ??
          attribute.value,
      ]),
    );
    expect(
      JSON.parse(attributes["langfuse.observation.metadata"]),
    ).toMatchObject({ job_execution_id: "job-1" });
    expect(attributes["gen_ai.response.model"]).toBe("gpt-4o");
    expect(attributes["gen_ai.usage.input_tokens"]).toBe(4);
    expect(attributes["gen_ai.usage.output_tokens"]).toBe(6);
  });
});
