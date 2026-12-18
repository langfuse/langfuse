import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Decimal } from "decimal.js";
import { encrypt } from "@langfuse/shared/encryption";

const state = vi.hoisted(() => ({
  env: {
    LANGFUSE_TOPICS_TRACING_ENABLED_PROJECT_IDS_EXPERIMENTAL: ["project"],
  },
  workerEnv: { LANGFUSE_TOPICS_MAX_INPUT_CHARACTERS: 800_000 },
  call: vi.fn(),
  onCost: vi.fn(),
  findModel: vi.fn(),
  embed: vi.fn(),
  increment: vi.fn(),
  distribution: vi.fn(),
  project: vi.fn(),
  traceSink: vi.fn(),
  responseMetadata: vi.fn(),
  spanAttributes: vi.fn(),
  encoding: null as {
    encode: ReturnType<typeof vi.fn>;
    free: ReturnType<typeof vi.fn>;
  } | null,
}));
vi.mock("tiktoken", async (importOriginal) => {
  const actual = await importOriginal<typeof import("tiktoken")>();
  return {
    ...actual,
    get_encoding: (...args: Parameters<typeof actual.get_encoding>) =>
      state.encoding ?? actual.get_encoding(...args),
  };
});
vi.mock("@langfuse/shared/src/env", () => ({ env: state.env }));
vi.mock("../../../env", () => ({ env: state.workerEnv }));
vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/src/server")>()),
  getLangfuseAITraceSinkParams: state.traceSink,
  findModel: state.findModel,
  LangfuseInternalTraceEnvironment: { Topics: "langfuse-topics" },
  logger: { warn: vi.fn() },
  recordIncrement: state.increment,
  recordDistribution: state.distribution,
  instrumentAsync: async (
    _options: unknown,
    call: (span: { setAttributes: typeof state.spanAttributes }) => unknown,
  ) => call({ setAttributes: state.spanAttributes }),
}));
vi.mock("@langfuse/shared/src/db", () => ({
  prisma: { project: { findFirst: state.project } },
}));
vi.mock("@langfuse/shared/topics/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/topics/server")>()),
  generateTopicText: (...args: unknown[]) => state.call(...args),
  generateTopicEmbeddings: (...args: unknown[]) => state.embed(...args),
  getTopicTextResponseMetadata: (error: unknown) =>
    state.responseMetadata(error),
}));

// Token counters only; every call also records call and request-byte counters.
const tokenCalls = () =>
  state.increment.mock.calls.filter(([name]) =>
    String(name).startsWith("langfuse.topics.token"),
  );

import {
  embedTopicSummaries,
  nameTopicGroup as namePreparedTopicGroup,
  prepareTopicNamingGroup,
  summarizeTopicTraceFacets,
} from "./models";
import {
  topicProcessingConfigSchema,
  type TopicProcessingConfig,
} from "@langfuse/shared/topics";
import { LLMAdapter } from "@langfuse/shared";
import { logger } from "@langfuse/shared/src/server";
import { recordTopicModelCall } from "../metrics";
import type { TopicsModel, TopicsModels } from "@langfuse/shared/topics/server";

async function nameTopicGroup(
  models: TopicsModels,
  group: Parameters<typeof prepareTopicNamingGroup>[0],
) {
  return namePreparedTopicGroup(
    models,
    await prepareTopicNamingGroup(group, "naming-test"),
    { run_id: "naming-run" },
    undefined,
    state.onCost,
  );
}

function slot(slot: TopicsModel["slot"], model: string): TopicsModel {
  return {
    slot,
    provider: "bedrock",
    adapter: LLMAdapter.Bedrock,
    model,
    connection: { secretKey: "encrypted", config: { region: "eu-west-1" } },
  };
}

function topicsModels(summaryModel = "us.openai.gpt-5.6-luna"): TopicsModels {
  return {
    projectId: "project",
    enabled: true,
    summary: slot("summary", summaryModel),
    embedding: {
      ...slot("embedding", "eu.cohere.embed-v4:0"),
      dimensions: 256,
    },
    clustering: slot("clustering", "us.openai.gpt-5.6-terra"),
  };
}

const facet = {
  projectId: "project",
  facetId: "facet",
  version: 1,
  prompt: "Describe the user's request.",
  createdAt: "2026-09-16T00:00:00Z",
};

const evidence = {
  members: [
    { id: "m1", summary: "The user requests an invoice." },
    { id: "m2", summary: "The user requests billing corrections." },
  ],
  contrasts: [{ id: "contrast", summary: "The user requests translation." }],
};

beforeEach(() => {
  state.env.LANGFUSE_TOPICS_TRACING_ENABLED_PROJECT_IDS_EXPERIMENTAL = [
    "project",
  ];
  state.workerEnv.LANGFUSE_TOPICS_MAX_INPUT_CHARACTERS = 800_000;
  state.call.mockReset();
  state.onCost.mockReset();
  state.findModel.mockReset().mockResolvedValue({
    model: null,
    pricingTiers: [
      {
        id: "project-price",
        name: "Standard",
        isDefault: true,
        priority: 0,
        conditions: [],
        prices: Object.entries({
          input: 1e-6,
          output: 5e-6,
          input_cached_tokens: 0.1e-6,
          input_cache_creation: 1.25e-6,
        }).map(([usageType, price]) => ({
          usageType,
          price: new Decimal(price),
        })),
      },
    ],
  });
  state.embed.mockReset();
  state.increment.mockReset();
  state.responseMetadata.mockReset();
  state.spanAttributes.mockReset();
  vi.mocked(logger.warn).mockClear();
  state.project.mockReset().mockResolvedValue({
    organization: { aiFeaturesEnabled: true, aiTelemetryEnabled: true },
  });
  state.encoding = null;
  state.traceSink.mockReset().mockImplementation((params) => ({
    targetProjectId: "ai-features",
    traceId: "a".repeat(32),
    traceName: params.traceName,
    environment: "production",
    aiFeatureOtelIngestion: true,
    metadata: {
      langfuse_ai_feature: params.feature,
      langfuse_project_id: params.projectId,
      ...params.metadata,
    },
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// One built-in facet through the shared multi-facet request.
const summarizeOne = (
  models: TopicsModels,
  text: string,
  config: TopicProcessingConfig,
) =>
  summarizeTopicTraceFacets(
    models,
    [{ key: "intent", facet, builtIn: true }],
    text,
    config,
  );
const keyed = (output: Record<string, unknown>) => ({
  intent: { notes: "Evidence.", ...output },
});

describe("Topics naming boundary", () => {
  it("keeps invalid cached Bedrock output per-trace and records paid usage", async () => {
    const { generateTopicText } = await vi.importActual<
      typeof import("@langfuse/shared/topics/server")
    >("@langfuse/shared/topics/server");
    state.call.mockImplementation(generateTopicText);
    state.env.LANGFUSE_TOPICS_TRACING_ENABLED_PROJECT_IDS_EXPERIMENTAL = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify(
                  keyed({ summary: 42, status: "applicable" }),
                ),
              },
            },
          ],
          usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
        }),
      ),
    );
    const models = topicsModels();
    models.summary.connection.secretKey = encrypt(
      JSON.stringify({ accessKeyId: "AKIATOPICS", secretAccessKey: "test" }),
    );

    await expect(
      summarizeOne(
        models,
        "Trace evidence.",
        topicProcessingConfigSchema.parse({}),
      ),
    ).rejects.toMatchObject({ name: "ZodError" });
    expect(state.increment).toHaveBeenCalledWith("langfuse.topics.tokens", 12, {
      stage: "summary",
      call: "summary",
      direction: "input",
    });
    expect(state.increment).toHaveBeenCalledWith("langfuse.topics.tokens", 4, {
      stage: "summary",
      call: "summary",
      direction: "output",
    });
  });

  it("classifies text after a valid cached Bedrock object as invalid output", async () => {
    const { generateTopicText } = await vi.importActual<
      typeof import("@langfuse/shared/topics/server")
    >("@langfuse/shared/topics/server");
    state.call.mockImplementation(generateTopicText);
    state.env.LANGFUSE_TOPICS_TRACING_ENABLED_PROJECT_IDS_EXPERIMENTAL = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: `${JSON.stringify(keyed({ summary: "A request.", status: "applicable" }))} assistant {"intent_1":`,
              },
            },
          ],
          usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
        }),
      ),
    );
    const models = topicsModels();
    models.summary.connection.secretKey = encrypt(
      JSON.stringify({ accessKeyId: "AKIATOPICS", secretAccessKey: "test" }),
    );

    await expect(
      summarizeOne(
        models,
        "Trace evidence.",
        topicProcessingConfigSchema.parse({}),
      ),
    ).rejects.toMatchObject({ reason: "invalid_output" });
  });

  it("prices Haiku usage with the source project's Langfuse prices", async () => {
    const model = "eu.anthropic.claude-haiku-5-5";
    const inputCost = 0.0001;
    const outputCost = 0.00015;
    state.call.mockResolvedValue({
      output: keyed({ summary: "A billing request.", status: "applicable" }),
      usage: { inputTokens: 100, outputTokens: 30 },
      usageDetails: { input: 100, output: 30 },
      providedCostDetails: {},
    });
    const result = await summarizeOne(
      topicsModels(model),
      "RAW_TRANSCRIPT_SENTINEL",
      topicProcessingConfigSchema.parse({}),
    );
    expect(result.output).toEqual(
      keyed({ summary: "A billing request.", status: "applicable" }),
    );
    expect(result.providedUsageDetails).toEqual({
      summary_input: 100,
      summary_output: 30,
    });
    expect(result.usageDetails).toMatchObject({
      summary_input: 100,
      summary_output: 30,
    });
    expect(result.providedCostDetails).toEqual({});
    expect(result.costDetails.summary_input).toBeCloseTo(inputCost, 10);
    expect(result.costDetails.summary_output).toBeCloseTo(outputCost, 10);
    expect(result.costDetails.total).toBeCloseTo(inputCost + outputCost, 10);
    expect(state.findModel).toHaveBeenCalledWith({
      projectId: "project",
      model,
    });
    const request = state.call.mock.calls[0][0];
    expect(request.model).toMatchObject({ slot: "summary", model });
    expect(request.trace).toMatchObject({
      targetProjectId: "ai-features",
      traceName: "topics-summary",
      environment: "langfuse-topics",
      aiFeatureOtelIngestion: false,
      metadata: {
        langfuse_project_id: "project",
        facets: [{ key: "intent", facet_id: "facet", facet_version: 1 }],
      },
    });
    expect(request.system).toEqual([
      { text: expect.stringContaining(facet.prompt), cache: true },
    ]);
    expect(request.input).toBe(
      "<transcript>\nRAW_TRANSCRIPT_SENTINEL\n</transcript>\n\nWrite the summaries now, one per facet key, each in its facet's format.",
    );
  });

  it("keeps successful output and supplied costs when pricing is unavailable", async () => {
    state.findModel.mockRejectedValue(new Error("Pricing unavailable"));
    state.call.mockResolvedValue({
      output: keyed({ summary: "A billing request.", status: "applicable" }),
      usage: { inputTokens: 100 },
      usageDetails: { input: 100 },
      providedCostDetails: { total: 0 },
    });
    const result = await summarizeOne(
      topicsModels(),
      "Trace evidence.",
      topicProcessingConfigSchema.parse({}),
    );
    expect(result.costDetails).toEqual({ total: 0 });
    expect(result.providedCostDetails).toEqual({ total: 0 });
    expect(result.usageDetails).toEqual({ summary_input: 100 });
    expect(state.call).toHaveBeenCalledOnce();
    expect(logger.warn).toHaveBeenCalledWith(
      "Failed to price Topics model usage",
      expect.any(Object),
    );
  });

  it("returns paid output and supplied costs when pricing stalls", async () => {
    vi.useFakeTimers();
    try {
      state.findModel.mockReturnValue(new Promise(() => {}));
      const output = keyed({
        summary: "A billing request.",
        status: "applicable",
      });
      state.call.mockResolvedValue({
        output,
        usage: { inputTokens: 100 },
        usageDetails: { input: 100 },
        providedCostDetails: { total: 0 },
      });
      const resolved = vi.fn();
      const result = summarizeOne(
        topicsModels(),
        "Trace evidence.",
        topicProcessingConfigSchema.parse({}),
      ).then(resolved);
      await vi.runAllTimersAsync();
      expect(resolved).toHaveBeenCalledWith(
        expect.objectContaining({ output, costDetails: { total: 0 } }),
      );
      await result;
      expect(state.call).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["secret error code", "invalid_input"],
    ["content_filter", "content_filter"],
    ["context_length_exceeded", "context_length_exceeded"],
  ])(
    "classifies HTTP 400 naming errors with code %s without logging provider content",
    async (code, reason) => {
      // The AI SDK identifies an APICallError by these markers.
      const rejection = Object.assign(
        new Error("Invalid input: secret transcript"),
        {
          [Symbol.for("vercel.ai.error")]: true,
          [Symbol.for("vercel.ai.error.AI_APICallError")]: true,
          name: "AI_APICallError",
          statusCode: 400,
          isRetryable: false,
          requestBodyValues: { messages: "secret transcript" },
          responseBody: '{"error":{"message":"secret echo"}}',
          data: {
            error: {
              type: "secret error type",
              code,
              param: "secret input value",
            },
          },
        },
      );
      state.call.mockRejectedValue(rejection);
      await expect(
        nameTopicGroup(topicsModels(), evidence),
      ).rejects.toMatchObject({ reason });
      const [message, fields] = vi.mocked(logger.warn).mock.calls.at(-1)!;
      expect(message).toBe("Topics model request failed");
      expect(fields).toMatchObject({
        "http.status_code": 400,
        "langfuse.topics.error.reason": reason,
      });
      expect(JSON.stringify(fields)).not.toMatch(/secret/);
      expect(JSON.stringify(state.spanAttributes.mock.calls)).not.toMatch(
        /secret/,
      );
      expect(state.increment).toHaveBeenCalledWith(
        "langfuse.topics.llm_calls",
        1,
        {
          stage: "naming",
          call: "naming",
          adapter: LLMAdapter.Bedrock,
          status: "400",
        },
      );
      if (reason === "context_length_exceeded") {
        expect(state.increment).toHaveBeenCalledWith(
          "langfuse.topics.context_length_exceeded",
          1,
          {
            stage: "naming",
            adapter: LLMAdapter.Bedrock,
          },
        );
      } else {
        expect(state.increment).not.toHaveBeenCalledWith(
          "langfuse.topics.context_length_exceeded",
          expect.anything(),
          expect.anything(),
        );
      }
    },
  );

  it.each([
    [404, "EVAL_MODEL_UNAVAILABLE"],
    [403, "LLM_CONNECTION_AUTH_INVALID"],
    [429, null],
  ])(
    "pauses Topics like evaluators for HTTP %i provider errors",
    async (statusCode, blockReason) => {
      state.call.mockRejectedValue(
        Object.assign(new Error("provider error"), {
          [Symbol.for("vercel.ai.error")]: true,
          [Symbol.for("vercel.ai.error.AI_APICallError")]: true,
          name: "AI_APICallError",
          statusCode,
          isRetryable: statusCode === 429,
        }),
      );
      await expect(
        nameTopicGroup(topicsModels(), evidence),
      ).rejects.toMatchObject({ blockReason });
      expect(state.call).toHaveBeenCalledOnce();
      expect(state.onCost).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["other", "refusal", "invalid_output"],
    ["content-filter", "content_filtered", "content_filter"],
  ])(
    "reports %s naming output without logging provider content",
    async (finishReason, rawFinishReason, reason) => {
      const rejection = Object.assign(new Error("secret response text"), {
        name: "AI_NoOutputGeneratedError",
        responseBody: "secret response body",
        text: "secret model output",
      });
      const response = {
        "langfuse.topics.response.finish_reason": finishReason,
        "langfuse.topics.response.raw_finish_reason": rawFinishReason,
        "langfuse.topics.response.text_characters": 0,
        "langfuse.topics.response.output_tokens": 0,
      };
      state.responseMetadata.mockImplementation((error) =>
        error === rejection ? response : undefined,
      );
      state.call.mockImplementation(async ({ onFailedResponseUsage }) => {
        await onFailedResponseUsage({
          usageDetails: {},
          providedCostDetails: { input: 0.025, total: 0.02 },
        });
        throw rejection;
      });

      const failure = await nameTopicGroup(topicsModels(), evidence).catch(
        (error: unknown) => error,
      );
      expect(failure).toMatchObject({
        reason,
        message: expect.stringMatching(
          reason === "content_filter"
            ? /filter/i
            : /returned no usable structured output/,
        ),
      });
      expect(state.onCost).toHaveBeenCalledExactlyOnceWith({
        naming_input: 0.025,
        total: 0.02,
      });
      expect((failure as Error).message).not.toMatch(/credentials|secret/);
      expect(logger.warn).toHaveBeenCalledOnce();
      const [message, fields] = vi.mocked(logger.warn).mock.calls[0];
      expect(message).toBe("Topics model request failed");
      expect(fields).toMatchObject({
        ...response,
        "langfuse.topics.error.reason": reason,
        "langfuse.topics.error.type": "AI_NoOutputGeneratedError",
      });
      expect(state.spanAttributes).toHaveBeenCalledWith(fields);
      expect(JSON.stringify(fields)).not.toMatch(/secret/);
      expect(JSON.stringify(state.spanAttributes.mock.calls)).not.toMatch(
        /secret/,
      );
      expect(state.increment).toHaveBeenCalledWith(
        "langfuse.topics.llm_calls",
        1,
        {
          stage: "naming",
          call: "naming",
          adapter: LLMAdapter.Bedrock,
          status: reason,
        },
      );
      // A failed send still left the network.
      expect(state.distribution).toHaveBeenCalledWith(
        "langfuse.topics.llm_request_bytes",
        expect.any(Number),
        {
          stage: "naming",
          call: "naming",
          adapter: LLMAdapter.Bedrock,
          unit: "bytes",
        },
      );
    },
  );

  it("asks once more when naming returns an empty structured object", async () => {
    const emptyNaming = '{"name":"","description":"","evidenceSummaryIds":[]}';
    const rejection = Object.assign(
      new Error("No object generated: response did not match schema."),
      {
        name: "AI_NoObjectGeneratedError",
        text: emptyNaming,
        finishReason: "stop",
        usage: { inputTokens: 100, outputTokens: 28 },
      },
    );
    state.responseMetadata.mockImplementation((error) =>
      error === rejection
        ? {
            "langfuse.topics.response.finish_reason": "stop",
            "langfuse.topics.response.raw_finish_reason": "end_turn",
            "langfuse.topics.response.text_characters": emptyNaming.length,
            "langfuse.topics.response.reasoning_part_count": 0,
            "langfuse.topics.response.output_tokens": 28,
          }
        : undefined,
    );
    state.call
      .mockImplementationOnce(async ({ onFailedResponseUsage }) => {
        await onFailedResponseUsage({
          usageDetails: { input: 100, output: 28 },
          providedCostDetails: {},
        });
        throw rejection;
      })
      .mockResolvedValueOnce({
        output: {
          name: "Invoice assistance",
          description: "Invoice requests.",
          evidenceSummaryIds: ["m1"],
        },
        usage: { inputTokens: 100, outputTokens: 30 },
        usageDetails: { input: 100, output: 30 },
        providedCostDetails: {},
      });

    const result = await nameTopicGroup(topicsModels(), evidence);

    expect(result.output).toEqual({
      name: "Invoice assistance",
      description: "Invoice requests.",
      evidenceSummaryIds: ["m1"],
    });
    expect(state.call).toHaveBeenCalledTimes(2);
    const [failedCost, successCost] = state.onCost.mock.calls.map(
      ([cost]) => cost,
    );
    expect(failedCost).toMatchObject({
      naming_input: 0.0001,
      naming_output: 0.00014,
    });
    expect(failedCost.total).toBeCloseTo(0.00024, 10);
    expect(successCost).toEqual({
      naming_input: 0.0001,
      naming_output: 0.00015,
      total: 0.00025,
    });
    expect(logger.warn).toHaveBeenCalledOnce();
    expect(logger.warn).toHaveBeenCalledWith(
      "Topics model request failed",
      expect.objectContaining({
        "langfuse.topics.error.reason": "invalid_output",
        "langfuse.topics.error.type": "AI_NoObjectGeneratedError",
        "langfuse.topics.response.text_characters": 52,
        "langfuse.topics.response.output_tokens": 28,
        "langfuse.topics.response.reasoning_part_count": 0,
      }),
    );
    expect(tokenCalls()).toEqual([
      [
        "langfuse.topics.tokens",
        100,
        { stage: "naming", call: "naming", direction: "input" },
      ],
      [
        "langfuse.topics.tokens",
        30,
        { stage: "naming", call: "naming", direction: "output" },
      ],
    ]);
  });

  it("does not ask again when truncated naming output fails validation", async () => {
    const rejection = Object.assign(
      new Error("No object generated: could not parse the response."),
      { name: "AI_NoObjectGeneratedError", text: '{"name":"Invoice' },
    );
    state.responseMetadata.mockImplementation((error) =>
      error === rejection
        ? {
            "langfuse.topics.response.finish_reason": "length",
            "langfuse.topics.response.raw_finish_reason": "max_tokens",
          }
        : undefined,
    );
    state.call.mockImplementation(async ({ onFailedResponseUsage }) => {
      await onFailedResponseUsage({
        usageDetails: { input: 100, output: 1000 },
        providedCostDetails: {},
      });
      throw rejection;
    });

    await expect(
      nameTopicGroup(topicsModels(), evidence),
    ).rejects.toMatchObject({ reason: "invalid_output" });
    expect(state.call).toHaveBeenCalledOnce();
    expect(state.onCost).toHaveBeenCalledOnce();
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it.each([
    [{}, "ok"],
    [{ httpStatus: 429, reason: "rate_limit" }, "429"],
    [{ httpStatus: 404, reason: "invalid_input" }, "4xx"],
    [{ httpStatus: 503, reason: "provider_error" }, "5xx"],
    [{ reason: "timeout" }, "timeout"],
  ])("tags a model call outcome %o as %s", (outcome, status) => {
    recordTopicModelCall("summary", LLMAdapter.OpenAI, outcome);
    expect(state.increment).toHaveBeenCalledWith(
      "langfuse.topics.llm_calls",
      1,
      {
        stage: "summary",
        call: "summary",
        adapter: LLMAdapter.OpenAI,
        status,
      },
    );
  });

  it("logs only the status for an error whose message carries the response body", async () => {
    // The direct Bedrock call throws a plain error with the response text.
    state.call.mockRejectedValue(
      Object.assign(
        new Error('Bedrock InvokeModel failed with 400: {"secret": "echo"}'),
        { status: 400 },
      ),
    );
    await expect(
      summarizeOne(
        topicsModels(),
        "Trace evidence.",
        topicProcessingConfigSchema.parse({}),
      ),
    ).rejects.toMatchObject({ reason: "invalid_input" });
    const [, fields] = vi.mocked(logger.warn).mock.calls.at(-1)!;
    expect(fields).toMatchObject({ "http.status_code": 400 });
    expect(JSON.stringify(fields)).not.toMatch(/secret/);
  });

  it("does not invent usage from the configured token limits", async () => {
    state.call.mockResolvedValue({
      output: keyed({ summary: "A billing request.", status: "applicable" }),
      usage: { inputTokens: 100 },
      usageDetails: { input: 100 },
      providedCostDetails: {},
    });
    const config = topicProcessingConfigSchema.parse({});
    const result = await summarizeOne(
      topicsModels(),
      "A request for an invoice.",
      config,
    );
    expect(result.providedUsageDetails).toEqual({ summary_input: 100 });
    expect(tokenCalls()).toEqual([
      [
        "langfuse.topics.tokens",
        100,
        { stage: "summary", call: "summary", direction: "input" },
      ],
      [
        "langfuse.topics.token_usage_missing",
        1,
        { stage: "summary", call: "summary", direction: "output" },
      ],
    ]);
    expect(result.usageDetails).toEqual({
      summary_input: 100,
    });
  });
  it("rejects an oversized shared transcript before calling the provider", async () => {
    state.workerEnv.LANGFUSE_TOPICS_MAX_INPUT_CHARACTERS = 256;
    await expect(
      summarizeOne(
        topicsModels(),
        "Trace evidence. ".repeat(1000),
        topicProcessingConfigSchema.parse({}),
      ),
    ).rejects.toThrow(
      /is 16000 characters, above the 256-character input limit\. No model call was made; the transcript is never shortened per facet\./,
    );
    expect(state.call).not.toHaveBeenCalled();
  });

  it("prices cache reads and writes at their cache rates", async () => {
    state.call.mockResolvedValue({
      output: keyed({ summary: "A billing request.", status: "applicable" }),
      usage: {
        inputTokens: 4000,
        outputTokens: 300,
        totalTokens: 4300,
        cacheReadTokens: 2840,
        cacheWriteTokens: 100,
      },
      usageDetails: {
        input: 1060,
        output: 300,
        total: 4300,
        input_cached_tokens: 2840,
        input_cache_creation: 100,
      },
      providedCostDetails: {},
    });
    const result = await summarizeOne(
      topicsModels("us.openai.gpt-6-luna"),
      "RAW_TRANSCRIPT_SENTINEL",
      topicProcessingConfigSchema.parse({}),
    );
    expect(result.usageDetails).toMatchObject({
      summary_input: 1060,
      summary_input_cached_tokens: 2840,
    });
    expect(result.usageDetails.summary_input_cache_creation).toBe(100);
    expect(result.costDetails.total).toBeCloseTo(
      (1060 + 2840 * 0.1 + 100 * 1.25 + 300 * 5) / 1_000_000,
      12,
    );
  });

  it("leaves a summary 429 to the queue's backoff but retries a 5xx after 2s and 4s", async () => {
    const providerError = (statusCode: number) =>
      Object.assign(new Error(`HTTP ${statusCode}`), {
        name: "AI_APICallError",
        statusCode,
      });
    const summarize = () =>
      summarizeTopicTraceFacets(
        topicsModels(),
        [{ key: "intent_1", facet, builtIn: true }],
        "transcript",
        topicProcessingConfigSchema.parse({}),
        undefined,
        { attempt: "retry", facet_bucket: "le_6" },
      );

    state.call.mockRejectedValueOnce(providerError(429));
    await expect(summarize()).rejects.toMatchObject({ reason: "rate_limit" });
    expect(state.call).toHaveBeenCalledOnce();
    expect(state.call.mock.calls[0][0].maxRetries).toBe(0);

    vi.useFakeTimers();
    try {
      state.call
        .mockReset()
        .mockRejectedValueOnce(providerError(503))
        .mockRejectedValueOnce(providerError(503))
        .mockResolvedValueOnce({
          output: {
            intent_1: {
              notes: "n",
              summary: "Export sales.",
              status: "applicable",
            },
          },
          usage: { inputTokens: 10, outputTokens: 5 },
          usageDetails: { input: 10, output: 5 },
          providedCostDetails: {},
        });
      const result = summarize();
      await vi.advanceTimersByTimeAsync(1_999);
      expect(state.call).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1 + 4_000);
      await expect(result).resolves.toMatchObject({
        output: { intent_1: { status: "applicable" } },
      });
      expect(state.call).toHaveBeenCalledTimes(3);
      expect(
        state.increment.mock.calls
          .filter(([name]) => name === "langfuse.topics.llm_calls")
          .map(([, , tags]) => [
            tags.attempt,
            tags.provider_attempt,
            tags.status,
          ]),
      ).toEqual([
        ["retry", "first", "429"],
        ["retry", "first", "5xx"],
        ["retry", "retry", "5xx"],
        ["retry", "retry", "ok"],
      ]);
      expect(state.increment).toHaveBeenCalledWith(
        "langfuse.topics.tokens",
        5,
        {
          stage: "summary",
          call: "summary",
          direction: "output",
          attempt: "retry",
          facet_bucket: "le_6",
        },
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("summarizes all facets of a trace in one request and checks its size first", async () => {
    state.call.mockResolvedValue({
      output: {
        intent_1: {
          notes: "n",
          summary: "Export sales.",
          status: "applicable",
        },
        issues_2: { notes: "n", summary: "", status: "not_applicable" },
      },
      usage: { inputTokens: 100, outputTokens: 30 },
      usageDetails: { input: 100, output: 30 },
      providedCostDetails: {},
    });
    const config = topicProcessingConfigSchema.parse({});
    const issues = {
      ...facet,
      facetId: "issues",
      prompt: "Describe the main problem.",
    };
    const facets = [
      { key: "intent_1", facet, builtIn: true },
      { key: "issues_2", facet: issues, builtIn: false },
    ];
    await summarizeTopicTraceFacets(
      topicsModels(),
      facets,
      "RAW_TRANSCRIPT_SENTINEL",
      config,
      { source_trace_id: "trace", rule_ids: ["rule-a", "rule-b"] },
    );
    expect(state.call).toHaveBeenCalledOnce();
    const request = state.call.mock.calls[0][0];
    // Built-in facets end the first cached prefix, custom facets the second; the transcript is uncached.
    expect(request.system).toEqual([
      {
        text: expect.stringContaining(
          `<facet key="intent_1">\n${facet.prompt}\n</facet>`,
        ),
        cache: true,
      },
      {
        text: `<facet key="issues_2">\n${issues.prompt}\n</facet>`,
        cache: true,
      },
    ]);
    expect(request.system[0].text).not.toContain("issues_2");
    expect(request.input).toContain("RAW_TRANSCRIPT_SENTINEL");
    expect(request.maxOutputTokens).toBe(config.maxOutputTokens * 2);
    expect(request.trace).toMatchObject({
      traceName: "topics-summary",
      environment: "langfuse-topics",
      metadata: {
        langfuse_project_id: "project",
        source_trace_id: "trace",
        rule_ids: ["rule-a", "rule-b"],
        facets: [
          { key: "intent_1", facet_id: "facet", facet_version: 1 },
          { key: "issues_2", facet_id: "issues", facet_version: 1 },
        ],
      },
    });
    expect(state.spanAttributes).toHaveBeenCalledWith(
      expect.objectContaining({
        "langfuse.topics.trace_id": "trace",
        "langfuse.topics.rule_ids": ["rule-a", "rule-b"],
      }),
    );
    expect(state.project).toHaveBeenCalledWith({
      where: { id: "project", deletedAt: null },
      select: {
        organization: {
          select: { aiFeaturesEnabled: true, aiTelemetryEnabled: true },
        },
      },
    });
    // Every facet key is required in the structured output.
    expect(
      request.schema.safeParse({
        intent_1: {
          notes: "n",
          summary: "Export sales.",
          status: "applicable",
        },
      }).success,
    ).toBe(false);

    state.call.mockClear();
    state.workerEnv.LANGFUSE_TOPICS_MAX_INPUT_CHARACTERS = 256;
    await expect(
      summarizeTopicTraceFacets(
        topicsModels(),
        facets,
        "Trace evidence. ".repeat(1000),
        topicProcessingConfigSchema.parse({}),
      ),
    ).rejects.toThrow(/above the 256-character input limit/);
    expect(state.call).not.toHaveBeenCalled();
  });

  it("names the complete cohort without shortening member summaries", async () => {
    const members = Array.from({ length: 400 }, (_, index) => ({
      id: `m${index + 1}`,
      summary: `Request ${index}: ${"Invoice request details. ".repeat(60)} END-${index}`,
    }));
    const summaries = members.map(({ summary }) => summary);
    state.call.mockResolvedValue({
      output: {
        name: "Invoice assistance",
        description: "Requests involving invoices.",
        evidenceSummaryIds: ["m400"],
      },
      usage: { inputTokens: 16000, outputTokens: 30 },
      usageDetails: { input: 16000, output: 30 },
      providedCostDetails: {},
    });
    const result = await nameTopicGroup(topicsModels(), {
      members,
      contrasts: [],
    });
    expect(result.output).toMatchObject({
      name: "Invoice assistance",
      evidenceSummaryIds: ["m400"],
    });
    expect(state.call).toHaveBeenCalledOnce();
    expect(state.onCost).toHaveBeenCalledExactlyOnceWith(result.costDetails);
    expect(state.call.mock.calls[0][0].trace).toMatchObject({
      traceName: "topics-naming",
      environment: "langfuse-topics",
      metadata: { langfuse_project_id: "project" },
    });
    expect(state.call.mock.calls[0][0].model).toMatchObject({
      slot: "clustering",
      model: "us.openai.gpt-5.6-terra",
    });
    expect(state.call.mock.calls[0][0].maxOutputTokens).toBe(4096);
    expect(result.costDetails.total).toBeCloseTo(0.01615, 10);
    const submitted = JSON.parse(state.call.mock.calls[0][0].input);
    expect(
      submitted.members
        .map(({ summary }: { summary: string }) => summary)
        .sort(),
    ).toEqual(summaries.sort());
    expect(state.call.mock.calls[0][0].trace.metadata.naming_sampled).toBe(
      false,
    );
  });

  it("names complete sampled summaries, reuses them for renames and rejects omitted citations", async () => {
    state.encoding = {
      encode: vi.fn((text: string) => ({
        length:
          (text.match(/NAMING_MEMBER/g)?.length ?? 0) * 220_000 + text.length,
      })),
      free: vi.fn(),
    };
    const makeGroup = () => ({
      members: Array.from({ length: 12 }, (_, index) => ({
        summary: `NAMING_MEMBER invoice request ${index}.`,
        traceId: `trace-${index}`,
      })),
      contrasts: [],
    });
    const group = makeGroup();
    const sources = [...group.members];
    const prepared = await prepareTopicNamingGroup(group, "run-a/group-a");
    expect(prepared.sampled).toBe(true);
    expect(prepared.members.length).toBeLessThan(group.members.length);
    expect(new Set(prepared.members.map(({ id }) => id)).size).toBe(
      prepared.members.length,
    );
    expect(prepared.members).toEqual(
      (await prepareTopicNamingGroup(makeGroup(), "run-a/group-a")).members,
    );
    expect(prepared.members).not.toEqual(
      (await prepareTopicNamingGroup(makeGroup(), "run-b/group-a")).members,
    );
    for (const member of prepared.members) {
      expect(sources.find(({ summary }) => summary === member.summary)).toBe(
        member.source,
      );
    }
    group.members.reverse();
    state.call.mockImplementation(async ({ input }) => ({
      output: {
        name: "Invoice requests",
        description: "Requests involving invoices.",
        evidenceSummaryIds: [JSON.parse(input).members[0].id],
      },
      usage: {},
      usageDetails: {},
      providedCostDetails: { total: 0 },
    }));
    const metadata = { run_id: "naming-run", rule_id: "rule" };
    await namePreparedTopicGroup(
      topicsModels(),
      prepared,
      metadata,
      undefined,
      state.onCost,
    );
    expect(state.spanAttributes).toHaveBeenCalledWith(
      expect.objectContaining({
        "langfuse.topics.run_id": "naming-run",
        "langfuse.topics.rule_id": "rule",
      }),
    );
    const conflict = {
      name: "Billing support",
      description: "Support for billing problems.",
      summaries: [
        "NAMING_MEMBER too large for the retry reserve.",
        "A billing question.",
      ],
    };
    await namePreparedTopicGroup(
      topicsModels(),
      prepared,
      metadata,
      conflict,
      state.onCost,
    );
    expect(state.onCost.mock.calls).toEqual([[{ total: 0 }], [{ total: 0 }]]);
    const [initialCall, renameCall] = state.call.mock.calls.map(
      ([call]) => call,
    );
    const [initialRequest, renameRequest] = state.call.mock.calls.map(
      ([request]) => JSON.parse(request.input),
    );
    expect(initialRequest.members).toEqual(
      prepared.members.map(({ id, summary }) => ({ id, summary })),
    );
    expect(renameRequest.members).toEqual(initialRequest.members);
    expect(renameRequest.conflictingTopic).toEqual({
      ...conflict,
      summaries: ["A billing question."],
    });
    expect(initialCall.trace.traceName).toBe("topics-naming");
    expect(renameCall.trace.traceName).toBe("topics-naming-conflict");
    expect(renameCall.system[0].text).toContain(initialCall.system[0].text);
    expect(
      renameCall.trace.metadata.naming_input_tokens_estimated,
    ).toBeGreaterThan(initialCall.trace.metadata.naming_input_tokens_estimated);
    expect(
      renameCall.trace.metadata.naming_input_tokens_estimated,
    ).toBeLessThanOrEqual(900_000);
    const previousTopic = {
      name: "Invoice questions",
      description: "Questions about invoices.",
    };
    await namePreparedTopicGroup(
      topicsModels(),
      { ...prepared, previousTopic },
      metadata,
      conflict,
    );
    const contextCall = state.call.mock.calls[2][0];
    const contextRequest = JSON.parse(contextCall.input);
    expect(contextRequest.members).toEqual(initialRequest.members);
    expect(contextRequest.previousTopic).toEqual(previousTopic);
    expect(contextRequest.conflictingTopic).toEqual(
      renameRequest.conflictingTopic,
    );
    expect(contextCall.system[0].text).toContain("previousTopic");
    expect(
      contextCall.trace.metadata.naming_input_tokens_estimated,
    ).toBeLessThanOrEqual(900_000);

    const omittedId = Array.from(
      { length: group.members.length },
      (_, index) => `m${index + 1}`,
    ).find((id) => !prepared.members.some((member) => member.id === id));
    state.call.mockResolvedValueOnce({
      output: {
        name: "Invoice requests",
        description: "Requests involving invoices.",
        evidenceSummaryIds: [omittedId],
      },
      usage: { inputTokens: 100, outputTokens: 30 },
      usageDetails: { input: 100, output: 30 },
      providedCostDetails: {},
    });
    await expect(
      namePreparedTopicGroup(topicsModels(), prepared, {
        run_id: "naming-run",
      }),
    ).rejects.toThrow("Evidence must cite a submitted cluster member.");
  });

  it("skips individually oversized members and fails before inference when none fit", async () => {
    state.encoding = {
      encode: vi.fn((text: string) => ({
        length: text.includes("OVERSIZED") ? 1_000_000 : text.length,
      })),
      free: vi.fn(),
    };
    const prepared = await prepareTopicNamingGroup(
      {
        members: [
          { summary: "OVERSIZED" },
          { summary: "A complete invoice question." },
        ],
        contrasts: [{ id: "contrast", summary: "OVERSIZED" }],
      },
      "oversized",
    );
    expect(prepared.members.map(({ summary }) => summary)).toEqual([
      "A complete invoice question.",
    ]);
    expect(JSON.parse(prepared.input).contrasts).toEqual([]);
    await expect(
      prepareTopicNamingGroup(
        { members: [{ summary: "OVERSIZED" }], contrasts: [] },
        "oversized",
      ),
    ).rejects.toThrow("No complete cluster member summary fits");
    expect(state.call).not.toHaveBeenCalled();
    expect(state.encoding.free).toHaveBeenCalledTimes(2);
  });

  it("bounds serialized bytes independently of token estimates", async () => {
    state.encoding = {
      encode: vi.fn(() => ({ length: 1 })),
      free: vi.fn(),
    };
    const summary = "x".repeat(1024 * 1024);
    const group = {
      members: Array.from({ length: 17 }, () => ({ summary })),
      contrasts: [],
    };
    const prepared = await prepareTopicNamingGroup(group, "byte-budget");
    expect(prepared.sampled).toBe(true);
    expect(prepared.members.length).toBeGreaterThan(0);
    expect(Buffer.byteLength(prepared.input)).toBeLessThanOrEqual(
      16 * 1024 * 1024,
    );
    expect(prepared.members.every((member) => member.summary === summary)).toBe(
      true,
    );
  });

  it("yields while preparing escaped summaries and preserves complete text", async () => {
    state.encoding = {
      encode: vi.fn((text: string) => ({ length: text.length })),
      free: vi.fn(),
    };
    let elapsed = 0;
    const time = vi
      .spyOn(performance, "now")
      .mockImplementation(() => (elapsed += 2));
    let ticked = false;
    const heartbeat = setImmediate(() => {
      ticked = true;
    });
    const summary = `${"x".repeat(4095)}😀\u0000\n\"\\${"y".repeat(12_000)}`;
    try {
      const prepared = await prepareTopicNamingGroup(
        { members: [{ summary }], contrasts: [] },
        "yield",
      );
      expect(ticked).toBe(true);
      expect(JSON.parse(prepared.input).members).toEqual([
        { id: "m1", summary },
      ]);
      expect(
        state.encoding.encode.mock.calls.every(([text]) => text.length <= 4096),
      ).toBe(true);
    } finally {
      clearImmediate(heartbeat);
      time.mockRestore();
    }
  });

  it("packs shorter evidence as at most 10 truncated members and no contrasts", async () => {
    state.encoding = {
      encode: vi.fn((text: string) => ({ length: text.length })),
      free: vi.fn(),
    };
    // The 200th UTF-16 unit is the first half of a surrogate pair.
    const summary = `${"a".repeat(199)}😀${"b".repeat(100)}`;
    const prepared = await prepareTopicNamingGroup(
      {
        members: Array.from({ length: 30 }, () => ({ summary })),
        contrasts: [{ id: "c1", summary: "Contrast summary" }],
      },
      "seed",
      true,
    );
    expect(prepared.members).toHaveLength(10);
    expect(prepared.sampled).toBe(true);
    for (const member of prepared.members) {
      expect(member.summary).toBe("a".repeat(199));
      expect(member.source.summary).toBe(summary);
    }
    expect(JSON.parse(prepared.input).contrasts).toEqual([]);
  });

  it("trims names and rejects whitespace-only descriptions", async () => {
    state.call.mockResolvedValueOnce({
      output: {
        name: " Invoice assistance ",
        description: "Invoice requests.",
        evidenceSummaryIds: ["m1"],
      },
      usage: {},
      usageDetails: {},
      providedCostDetails: {},
    });
    expect((await nameTopicGroup(topicsModels(), evidence)).output.name).toBe(
      "Invoice assistance",
    );
    state.call.mockResolvedValueOnce({
      output: {
        name: "Invoice assistance",
        description: "   ",
        evidenceSummaryIds: ["m1"],
      },
      usage: {},
      usageDetails: {},
      providedCostDetails: {},
    });
    await expect(nameTopicGroup(topicsModels(), evidence)).rejects.toThrow();
    expect(state.onCost).not.toHaveBeenCalled();
  });

  it("keeps the first three citations when the model cites more", async () => {
    state.call.mockResolvedValueOnce({
      output: {
        name: "Invoice assistance",
        description: "Invoice requests.",
        evidenceSummaryIds: ["m1", "m2", "m1", "contrast"],
      },
      usage: {},
      usageDetails: {},
      providedCostDetails: {},
    });
    expect(
      (await nameTopicGroup(topicsModels(), evidence)).output
        .evidenceSummaryIds,
    ).toEqual(["m1", "m2", "m1"]);
  });

  it.each([["contrast"], ["m1", "contrast"]])(
    "rejects contrast evidence: %j",
    async (...evidenceSummaryIds) => {
      state.call.mockResolvedValue({
        output: {
          name: "Invoice assistance",
          description: "Invoice requests.",
          evidenceSummaryIds,
        },
        usage: { inputTokens: 100, outputTokens: 30 },
        usageDetails: { input: 100, output: 30 },
        providedCostDetails: {},
      });
      await expect(nameTopicGroup(topicsModels(), evidence)).rejects.toThrow();
      // Provider work is billable even when local output validation rejects it.
      expect(state.onCost).toHaveBeenCalledExactlyOnceWith({
        naming_input: 0.0001,
        naming_output: 0.00015,
        total: 0.00025,
      });
      expect(tokenCalls()).toEqual([
        [
          "langfuse.topics.tokens",
          100,
          { stage: "naming", call: "naming", direction: "input" },
        ],
        [
          "langfuse.topics.tokens",
          30,
          { stage: "naming", call: "naming", direction: "output" },
        ],
      ]);
    },
  );

  it.each([
    { aiFeaturesEnabled: true, aiTelemetryEnabled: false },
    { aiFeaturesEnabled: false, aiTelemetryEnabled: true },
    null,
    new Error("database unavailable"),
  ])(
    "keeps inference untraced without organization consent: %j",
    async (organization) => {
      if (organization instanceof Error)
        state.project.mockRejectedValue(organization);
      else
        state.project.mockResolvedValue(organization ? { organization } : null);
      state.call
        .mockResolvedValueOnce({
          output: keyed({
            summary: "A billing request.",
            status: "applicable",
          }),
          usage: {},
          usageDetails: {},
          providedCostDetails: {},
        })
        .mockResolvedValueOnce({
          output: {
            name: "Billing",
            description: "Billing requests.",
            evidenceSummaryIds: ["m1"],
          },
          usage: {},
          usageDetails: {},
          providedCostDetails: {},
        });
      await summarizeOne(
        topicsModels(),
        "A billing request.",
        topicProcessingConfigSchema.parse({}),
      );
      await nameTopicGroup(topicsModels(), evidence);
      state.call.mockResolvedValueOnce({
        output: {
          intent: {
            notes: "Invoice request.",
            summary: "Request invoice.",
            status: "applicable",
          },
        },
        usage: {},
        usageDetails: {},
        providedCostDetails: {},
      });
      await summarizeTopicTraceFacets(
        topicsModels(),
        [{ key: "intent", facet, builtIn: true }],
        "Request invoice.",
        topicProcessingConfigSchema.parse({}),
      );
      expect(state.call).toHaveBeenCalledTimes(3);
      for (const [request] of state.call.mock.calls)
        expect(request.trace).toBeUndefined();
    },
  );

  it.each(["unconfigured destination", "empty allowlist", "unlisted source"])(
    "keeps inference untraced and skips the consent lookup with %s",
    async (reason) => {
      if (reason === "unconfigured destination")
        state.traceSink.mockReturnValue(undefined);
      else
        state.env.LANGFUSE_TOPICS_TRACING_ENABLED_PROJECT_IDS_EXPERIMENTAL =
          reason === "empty allowlist" ? [] : ["ai-features", "project-other"];
      state.call.mockResolvedValue({
        output: keyed({ summary: "A billing request.", status: "applicable" }),
        usage: {},
        usageDetails: {},
        providedCostDetails: {},
      });
      await summarizeOne(
        topicsModels(),
        "A billing request.",
        topicProcessingConfigSchema.parse({}),
      );
      expect(state.project).not.toHaveBeenCalled();
      expect(state.call).toHaveBeenCalledOnce();
      expect(state.call.mock.calls[0][0].trace).toBeUndefined();
      if (reason !== "unconfigured destination")
        expect(state.traceSink).not.toHaveBeenCalled();
    },
  );

  it("prices the full embedding batch through the shared engine", async () => {
    state.embed.mockResolvedValue({
      embeddings: [Array(256).fill(0.25), Array(256).fill(0.5)],
      tokens: 120,
    });
    const result = await embedTopicSummaries(
      topicsModels().embedding,
      ["An invoice request.", "A billing question."],
      256,
      "project",
      { source_trace_id: "trace", execution_id: "snapshot" },
    );
    expect(state.spanAttributes).toHaveBeenCalledWith(
      expect.objectContaining({
        "langfuse.topics.trace_id": "trace",
        "langfuse.topics.execution_id": "snapshot",
      }),
    );
    expect(state.traceSink).not.toHaveBeenCalled();
    expect(result.costDetails).toEqual({
      embedding_input: 0.00012,
      total: 0.00012,
    });
    expect(result.usageDetails).toEqual({ embedding_input: 120, total: 120 });
    expect(state.findModel).toHaveBeenCalledWith({
      projectId: "project",
      model: "eu.cohere.embed-v4:0",
    });
  });

  it("records embedding input usage even when the returned vector is invalid", async () => {
    state.embed.mockResolvedValue({ embeddings: [[]], tokens: 12 });
    await expect(
      embedTopicSummaries(
        topicsModels().embedding,
        ["An invoice request."],
        256,
        "project",
      ),
    ).rejects.toMatchObject({
      reason: "invalid_output",
    });
    expect(tokenCalls()).toEqual([
      [
        "langfuse.topics.tokens",
        12,
        { stage: "embedding", call: "embedding", direction: "input" },
      ],
    ]);
  });

  it.each([undefined, -1, Number.NaN])(
    "does not invent missing embedding usage: %s",
    async (tokens) => {
      state.embed.mockResolvedValue({
        embeddings: [Array(256).fill(0.25)],
        tokens,
      });
      await embedTopicSummaries(
        topicsModels().embedding,
        ["An invoice request."],
        256,
        "project",
      );
      expect(tokenCalls()).toEqual([
        [
          "langfuse.topics.token_usage_missing",
          1,
          { stage: "embedding", call: "embedding", direction: "input" },
        ],
      ]);
    },
  );
});
