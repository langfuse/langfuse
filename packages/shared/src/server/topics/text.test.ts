import {
  context,
  propagation,
  trace as otelTrace,
  TraceFlags,
  type Baggage,
  type SpanContext,
} from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { z } from "zod";
import { encrypt } from "../../encryption";
import { env } from "../../env";
import { BEDROCK_USE_DEFAULT_CREDENTIALS } from "../../interfaces/customLLMProviderConfigSchemas";
import { LLMAdapter, type TraceSinkParams } from "../llm/types";
import { logger } from "../logger";
import type { ResourceSpan } from "../otel/OtelIngestionProcessor";
import { generateTopicEmbeddings } from "./embeddings";
import type { TopicsModel } from "./model-config";
import {
  generateTopicText,
  getTopicTextResponseMetadata,
  TOPICS_OPENAI_REASONING_OUTPUT_TOKENS,
  TOPICS_REASONING_OUTPUT_TOKENS,
} from "./text";

const { publishToOtelIngestionQueue, processorConstructor } = vi.hoisted(
  () => ({
    publishToOtelIngestionQueue:
      vi.fn<(spans: ResourceSpan[]) => Promise<void>>(),
    processorConstructor: vi.fn(),
  }),
);

vi.mock("../otel/OtelIngestionProcessor", () => ({
  OtelIngestionProcessor: class {
    constructor(config: unknown) {
      processorConstructor(config);
    }
    publishToOtelIngestionQueue = publishToOtelIngestionQueue;
  },
}));

// Request-shape tests use the real SDK and replace the separately tested secure transport.
vi.mock("../llm/secureLlmFetch", () => ({
  createSecureLlmFetch: () => globalThis.fetch,
}));

vi.mock("google-auth-library", () => ({
  GoogleAuth: class {
    getClient = async () => ({
      getAccessToken: async () => ({ token: "fake-gcp-token" }),
    });
  },
}));

vi.mock("../logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const trace: TraceSinkParams = {
  targetProjectId: "ai-features-project",
  traceId: "0af7651916cd43dd8448eb211c80319c",
  traceName: "topics-summary",
  environment: "langfuse-topics",
  metadata: { project_id: "source-project" },
};

function tracedGeneration() {
  expect(processorConstructor).toHaveBeenCalledWith(
    expect.objectContaining({
      projectId: trace.targetProjectId,
      isLangfuseInternal: true,
      ingestionVersion: "4",
    }),
  );
  expect(publishToOtelIngestionQueue).toHaveBeenCalledTimes(1);
  const spans = publishToOtelIngestionQueue.mock.calls[0][0].flatMap(
    (resource) =>
      resource.scopeSpans?.flatMap((scope) => scope.spans ?? []) ?? [],
  );
  expect(spans).toHaveLength(1);
  const span = spans[0];
  expect(span.traceId).toBe(trace.traceId);
  expect(span.parentSpanId ?? "").toBe("");
  expect(span.name).toBe(trace.traceName);
  const attributes = Object.fromEntries(
    (span.attributes ?? []).map(({ key, value }) => [
      key,
      value.stringValue ?? value,
    ]),
  );
  expect(attributes).toMatchObject({
    "langfuse.observation.type": "generation",
    "langfuse.environment": "langfuse-topics",
    "langfuse.trace.metadata": JSON.stringify(trace.metadata),
  });
  return attributes;
}

beforeEach(() => {
  vi.clearAllMocks();
  publishToOtelIngestionQueue.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function bedrockModel(slot: TopicsModel["slot"], model: string): TopicsModel {
  return {
    slot,
    provider: "bedrock-topics",
    adapter: LLMAdapter.Bedrock,
    model,
    connection: {
      secretKey: encrypt(
        JSON.stringify({ accessKeyId: "AKIATOPICS", secretAccessKey: "s" }),
      ),
      config: { region: "eu-central-1" },
    },
  };
}

describe("generateTopicText", () => {
  it.each([
    ["chat", true],
    ["responses", true],
    ["chat", false],
    ["bedrock-cache", true],
  ] as const)(
    "classifies only explicit wire refusals (%s, refused: %s)",
    async (api, refused) => {
      const message = {
        role: "assistant",
        content: null,
        refusal: "private refusal",
      };
      // Application data can resemble a provider response without being a refusal.
      const invalidOutput = JSON.stringify({ choices: [{ message }] });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          Response.json(
            api === "responses"
              ? {
                  output: [
                    {
                      id: "msg-refusal",
                      type: "message",
                      role: "assistant",
                      content: [
                        { type: "refusal", refusal: "private refusal" },
                      ],
                    },
                  ],
                }
              : {
                  choices: [
                    {
                      index: 0,
                      finish_reason: "stop",
                      message: refused
                        ? message
                        : {
                            role: "assistant",
                            content: invalidOutput,
                            refusal: null,
                          },
                    },
                  ],
                },
          ),
        ),
      );
      const error = await generateTopicText({
        model:
          api === "bedrock-cache"
            ? bedrockModel("clustering", "us.openai.gpt-6-luna")
            : {
                slot: "clustering",
                provider: "openai-topics",
                adapter: LLMAdapter.OpenAI,
                model: "gpt-6-luna",
                connection: {
                  secretKey: encrypt("sk-test"),
                  config: { useResponsesApi: api === "responses" },
                },
              },
        system: [
          { text: "private system prompt", cache: api === "bedrock-cache" },
        ],
        input: "private input",
        schema: z.object({ name: z.string() }),
        maxOutputTokens: 256,
      }).catch((error: unknown) => error);

      expect(error).toBeInstanceOf(Error);
      const metadata = getTopicTextResponseMetadata(error);
      expect(metadata).toMatchObject({
        "langfuse.topics.response.finish_reason": refused
          ? "content-filter"
          : "stop",
      });
      expect(JSON.stringify(metadata)).not.toContain("private");
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ["max_tokens", "length", "", "AI_NoOutputGeneratedError"],
    ["refusal", "other", "", "AI_NoOutputGeneratedError"],
    ["guardrail_intervened", "content-filter", "", "AI_NoOutputGeneratedError"],
    ["end_turn", "stop", "private invalid JSON", "AI_NoObjectGeneratedError"],
    ["private provider reason", "other", "", "AI_NoOutputGeneratedError"],
  ])(
    "retains bounded response metadata before structured output fails: %s",
    async (stopReason, finishReason, text, errorName) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          Response.json({
            output: {
              message: {
                role: "assistant",
                content: [
                  {
                    reasoningContent: {
                      reasoningText: {
                        text: "private reasoning",
                        signature: "private signature",
                      },
                    },
                  },
                  ...(text ? [{ text }] : []),
                ],
              },
            },
            stopReason,
            usage: { inputTokens: 12, outputTokens: 4, totalTokens: 16 },
            metrics: { latencyMs: 1 },
          }),
        ),
      );
      const onFailedResponseUsage = vi.fn();
      const error = await generateTopicText({
        model: bedrockModel("clustering", "eu.anthropic.claude-sonnet-5-5"),
        system: [{ text: "private system prompt" }],
        input: "private input",
        schema: z.object({ name: z.string() }),
        maxOutputTokens: 256,
        onFailedResponseUsage,
      }).catch((error: unknown) => error);

      expect(error).toMatchObject({ name: errorName });
      expect(onFailedResponseUsage).toHaveBeenCalledExactlyOnceWith({
        usageDetails: expect.objectContaining({ input: 12, output: 4 }),
        providedCostDetails: {},
      });
      const metadata = getTopicTextResponseMetadata(error);
      expect(metadata).toEqual({
        "langfuse.topics.response.finish_reason": finishReason,
        "langfuse.topics.response.raw_finish_reason": stopReason.startsWith(
          "private",
        )
          ? "other"
          : stopReason,
        "langfuse.topics.response.text_characters": text.length,
        "langfuse.topics.response.text_part_count": text ? 1 : 0,
        "langfuse.topics.response.reasoning_part_count": 1,
        "langfuse.topics.response.output_tokens": 4,
        "langfuse.topics.response.max_output_tokens": 256,
      });
      expect(JSON.stringify(metadata)).not.toContain("private");
      expect(publishToOtelIngestionQueue).not.toHaveBeenCalled();
    },
  );

  it("clusters with Bedrock Sonnet 5.5 through native structured output", async () => {
    const output = { name: "Account access" };
    const fetch = vi.fn<typeof globalThis.fetch>(async (...args) => {
      const body = (await new Request(...args).json()) as {
        toolConfig?: { toolChoice?: Record<string, unknown> };
      };
      if (
        body.toolConfig?.toolChoice?.any ||
        body.toolConfig?.toolChoice?.tool
      ) {
        return Response.json(
          {
            message:
              'tool_choice: type "tool" and "any" are not supported for this model.',
          },
          { status: 400 },
        );
      }
      return Response.json({
        output: {
          message: {
            role: "assistant",
            content: [{ text: JSON.stringify(output) }],
          },
        },
        stopReason: "end_turn",
        usage: { inputTokens: 12, outputTokens: 4, totalTokens: 16 },
        metrics: { latencyMs: 1 },
      });
    });
    vi.stubGlobal("fetch", fetch);

    const result = await generateTopicText({
      model: bedrockModel("clustering", "us.anthropic.claude-sonnet-5-5"),
      system: [{ text: "Name the topic." }],
      input: "Users cannot sign in.",
      schema: z.object({ name: z.string() }),
      maxOutputTokens: 256,
    });

    expect(fetch).toHaveBeenCalledTimes(1);
    const body = await new Request(...fetch.mock.calls[0]).json();
    expect(body).not.toHaveProperty("toolConfig");
    expect(body).not.toHaveProperty(
      "additionalModelRequestFields.thinking.type",
      "disabled",
    );
    expect(body).toHaveProperty("system", [{ text: "Name the topic." }]);
    expect(body).toHaveProperty(
      "additionalModelRequestFields.output_config.format.type",
      "json_schema",
    );
    expect(result.output).toEqual(output);
    expect(result.usage).toMatchObject({ inputTokens: 12, outputTokens: 4 });
  });

  it.each(["us.openai.gpt-6-luna", "openai.gpt-oss-120b"])(
    "sends structured output through the project's Bedrock connection: %s",
    async (modelId) => {
      const output = { summary: "Account access" };
      const fetch = vi.fn<typeof globalThis.fetch>(async () =>
        Response.json({
          output: {
            message: {
              role: "assistant",
              content: [
                {
                  toolUse: { toolUseId: "json-1", name: "json", input: output },
                },
              ],
            },
          },
          stopReason: "tool_use",
          usage: { inputTokens: 12, outputTokens: 4, totalTokens: 16 },
          metrics: { latencyMs: 1 },
        }),
      );
      vi.stubGlobal("fetch", fetch);
      // Connection credentials must win over ambient worker credentials.
      vi.stubEnv("AWS_BEARER_TOKEN_BEDROCK", "ambient-bearer-token");

      const result = await generateTopicText({
        model: bedrockModel("summary", modelId),
        system: [
          {
            text: "Summarize the user's request.",
            cache: modelId.includes("oss"),
          },
        ],
        input: "I cannot sign in.",
        schema: z.object({ summary: z.string() }),
        maxOutputTokens: 256,
        trace,
      });

      expect(fetch).toHaveBeenCalledTimes(1);
      const request = new Request(...fetch.mock.calls[0]);
      expect(request.url).toBe(
        `https://bedrock-runtime.eu-central-1.amazonaws.com/model/${modelId}/converse`,
      );
      expect(request.headers.get("authorization")).toMatch(
        /^AWS4-HMAC-SHA256 Credential=AKIATOPICS\//,
      );
      const body = await request.json();
      expect(body).toMatchObject({
        system: [{ text: "Summarize the user's request." }],
        inferenceConfig: { maxTokens: 256 },
        toolConfig: { toolChoice: { any: {} } },
      });
      expect(result.output).toEqual(output);
      if (modelId.includes("oss")) {
        // gpt-oss cannot disable reasoning, so portable "none" maps to its lowest effort.
        expect(body).toHaveProperty("additionalModelRequestFields", {
          reasoning_effort: "low",
        });
      } else {
        expect(body).toHaveProperty(
          "additionalModelRequestFields.reasoning.effort",
          "none",
        );
      }
      expect(tracedGeneration()).toMatchObject({
        "langfuse.observation.input": JSON.stringify([
          { role: "system", content: "Summarize the user's request." },
          { role: "user", content: "I cannot sign in." },
        ]),
        "langfuse.observation.output": JSON.stringify(output),
        "langfuse.observation.model.name": modelId,
        "langfuse.observation.usage_details": JSON.stringify({
          input: 12,
          output: 4,
          total: 16,
          input_cached_tokens: 0,
          input_cache_creation: 0,
        }),
      });
    },
  );

  it("sends cached prompts through InvokeModel with the connection's credentials and region", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { content: JSON.stringify({ summary: "Account access" }) },
          },
        ],
        usage: {
          prompt_tokens: 3653,
          completion_tokens: 275,
          total_tokens: 3928,
          prompt_tokens_details: { cached_tokens: 2840, cache_write_tokens: 0 },
        },
      }),
    );
    vi.stubGlobal("fetch", fetch);

    const result = await generateTopicText({
      model: bedrockModel("summary", "us.openai.gpt-6-luna"),
      system: [
        { text: "System prompt and built-in facets.", cache: true },
        { text: "Custom facets.", cache: true },
      ],
      input: "I cannot sign in.",
      schema: z.object({ summary: z.string() }),
      maxOutputTokens: 256,
      trace,
    });

    const request = new Request(...fetch.mock.calls[0]);
    expect(request.url).toBe(
      "https://bedrock-runtime.eu-central-1.amazonaws.com/model/us.openai.gpt-6-luna/invoke",
    );
    expect(request.headers.get("authorization")).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIATOPICS\/\d{8}\/eu-central-1\/bedrock\//,
    );
    const body = (await request.json()) as {
      messages: { content: unknown }[];
      prompt_cache_options: unknown;
    };
    // One breakpoint per cached part; the transcript stays after the last one.
    expect(body.messages).toEqual([
      {
        role: "system",
        content: [
          expect.objectContaining({
            prompt_cache_breakpoint: { mode: "explicit" },
          }),
          expect.objectContaining({
            prompt_cache_breakpoint: { mode: "explicit" },
          }),
        ],
      },
      { role: "user", content: [{ type: "text", text: "I cannot sign in." }] },
    ]);
    expect(body.prompt_cache_options).toEqual({ mode: "explicit", ttl: "30m" });
    expect(tracedGeneration()).toMatchObject({
      "langfuse.observation.output": JSON.stringify({
        summary: "Account access",
      }),
      "langfuse.observation.usage_details": JSON.stringify({
        input: 813,
        output: 275,
        total: 3928,
        input_cached_tokens: 2840,
        input_cache_creation: 0,
      }),
    });
    expect(result.usage).toEqual({
      inputTokens: 3653,
      outputTokens: 275,
      totalTokens: 3928,
      cacheReadTokens: 2840,
      cacheWriteTokens: 0,
    });
    expect(result.usageDetails).toEqual({
      input: 813,
      output: 275,
      total: 3928,
      input_cached_tokens: 2840,
      input_cache_creation: 0,
    });
    expect(result.providedCostDetails).toEqual({});
  });

  it.each([
    { cost: 0, expectedTotal: 0 },
    { cost: 0.012, expectedTotal: 0.012 },
    {
      cost: 0.001,
      is_byok: true,
      cost_details: { upstream_inference_cost: 0.02 },
      expectedTotal: 0.021,
    },
    { cost: 0, is_byok: true, expectedTotal: undefined },
  ])(
    "returns and traces OpenRouter usage and supplied USD cost: %j",
    async ({ expectedTotal, ...usageCost }) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          Response.json({
            choices: [
              {
                index: 0,
                finish_reason: "stop",
                message: {
                  role: "assistant",
                  content: '{"summary":"Account access"}',
                },
              },
            ],
            usage: {
              prompt_tokens: 100,
              completion_tokens: 20,
              total_tokens: 120,
              ...usageCost,
              prompt_tokens_details: {
                cached_tokens: 10,
                cache_write_tokens: 40,
              },
              completion_tokens_details: { reasoning_tokens: 5 },
            },
          }),
        ),
      );
      const result = await generateTopicText({
        model: {
          slot: "summary",
          provider: "openrouter",
          adapter: LLMAdapter.OpenAI,
          model: "openai/gpt-6-luna",
          connection: {
            secretKey: encrypt("sk-test"),
            baseURL: "https://openrouter.ai/api/v1",
          },
        },
        system: [{ text: "Summarize." }],
        input: "I cannot sign in.",
        schema: z.object({ summary: z.string() }),
        maxOutputTokens: 256,
        trace,
      });
      expect(result.usageDetails).toEqual({
        input: 50,
        output: 15,
        total: 120,
        input_cached_tokens: 10,
        input_cache_creation: 40,
        output_reasoning_tokens: 5,
      });
      const expectedCostDetails =
        expectedTotal === undefined ? {} : { total: expectedTotal };
      expect(result.providedCostDetails).toEqual(expectedCostDetails);
      expect(tracedGeneration()).toMatchObject({
        "langfuse.observation.cost_details":
          JSON.stringify(expectedCostDetails),
      });
    },
  );

  it("stamps langfuse-topics-internal provenance onto untraced OpenRouter text and embedding calls", async () => {
    const captured: Array<{ headers: Headers; body: Record<string, unknown> }> =
      [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const request = new Request(input, init);
        captured.push({
          headers: request.headers,
          body: JSON.parse(await request.text()) as Record<string, unknown>,
        });
        if (request.url.endsWith("/embeddings")) {
          return Response.json({
            object: "list",
            data: [{ object: "embedding", index: 0, embedding: [0.1, 0.2] }],
            usage: { prompt_tokens: 2, total_tokens: 2 },
          });
        }
        return Response.json({
          choices: [
            {
              index: 0,
              finish_reason: "stop",
              message: {
                role: "assistant",
                content: '{"summary":"Account access"}',
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        });
      }),
    );

    const openRouterConnection = {
      secretKey: encrypt("sk-test"),
      baseURL: "https://openrouter.ai/api/v1",
    };

    await generateTopicText({
      model: {
        slot: "summary",
        provider: "openrouter",
        adapter: LLMAdapter.OpenAI,
        model: "openai/gpt-6-luna",
        connection: openRouterConnection,
      },
      system: [{ text: "Summarize." }],
      input: "I cannot sign in.",
      schema: z.object({ summary: z.string() }),
      maxOutputTokens: 256,
    });

    await generateTopicEmbeddings({
      model: {
        slot: "embedding",
        provider: "openrouter",
        adapter: LLMAdapter.OpenAI,
        model: "openai/text-embedding-3-small",
        connection: openRouterConnection,
      },
      summaries: ["Account access"],
      dimensions: 256,
    });

    expect(captured).toHaveLength(2);
    for (const call of captured) {
      expect(call.headers.get("x-openrouter-trace-environment")).toBe(
        "langfuse-topics-internal",
      );
      expect(call.body.trace).toEqual({
        environment: "langfuse-topics-internal",
      });
    }
    expect(publishToOtelIngestionQueue).not.toHaveBeenCalled();
  });

  it("records why InvokeModel output could not be parsed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          choices: [
            { finish_reason: "stop", message: { content: '{"summary": "Acc' } },
          ],
          usage: {
            prompt_tokens: 50,
            completion_tokens: 40,
            total_tokens: 90,
            completion_tokens_details: { reasoning_tokens: 30 },
          },
        }),
      ),
    );
    const error = await generateTopicText({
      model: bedrockModel("summary", "us.openai.gpt-6-luna"),
      system: [{ text: "Summarize.", cache: true }],
      input: "Hi",
      schema: z.object({ summary: z.string() }),
      maxOutputTokens: 256,
    }).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(SyntaxError);
    expect(getTopicTextResponseMetadata(error)).toEqual({
      "langfuse.topics.response.finish_reason": "stop",
      "langfuse.topics.response.text_characters": 16,
      "langfuse.topics.response.max_output_tokens": 256,
      "langfuse.topics.response.output_tokens": 40,
      "langfuse.topics.response.reasoning_tokens": 30,
    });
  });

  it("reports the InvokeModel HTTP status so throttling is classified", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Too many requests", { status: 429 })),
    );
    await expect(
      generateTopicText({
        model: bedrockModel("summary", "us.openai.gpt-6-luna"),
        system: [{ text: "Summarize.", cache: true }],
        input: "Hi",
        schema: z.object({ summary: z.string() }),
        maxOutputTokens: 256,
        trace,
      }),
    ).rejects.toMatchObject({ status: 429 });
    expect(tracedGeneration()).toMatchObject({
      "langfuse.observation.level": "ERROR",
      "langfuse.observation.status_message": expect.stringContaining("429"),
    });
  });

  it.each([
    [undefined, "gpt-6-luna", "none", true, 256],
    ["https://eu.api.openai.com/v1", "gpt-5-mini", "minimal", true, 256],
    ["https://EU.API.OPENAI.COM./v1", "gpt-5.6-terra", "none", true, 256],
    [undefined, "gpt-6.1-terra", "low", true, 256],
    [undefined, "o3", undefined, true, TOPICS_REASONING_OUTPUT_TOKENS],
    // OpenAI models such as gpt-4-turbo cap output at 4,096 tokens.
    [
      "https://eu.api.openai.com/v1",
      "gpt-4o",
      undefined,
      false,
      TOPICS_OPENAI_REASONING_OUTPUT_TOKENS,
    ],
    [
      "https://eu.api.openai.com.example.com/v1",
      "gpt-6-luna",
      "none",
      true,
      256,
    ],
    [
      "https://gateway.example/openai/v1",
      "Prod:gpt-5-mini",
      "minimal",
      true,
      256,
    ],
    [
      "https://maas.example/compatible-mode/v1",
      "qwen4-max",
      undefined,
      false,
      TOPICS_REASONING_OUTPUT_TOKENS,
    ],
  ] as const)(
    "generates and traces Topics on %s / %s",
    async (baseURL, model, reasoning, completionTokens, outputTokens) => {
      publishToOtelIngestionQueue.mockRejectedValueOnce(
        Object.assign(new Error("queue rejected secret model input/output"), {
          body: "secret model input/output",
          cause: new Error("secret model input/output"),
        }),
      );
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          Response.json({
            id: "chatcmpl-1",
            object: "chat.completion",
            created: 1,
            model,
            choices: [
              {
                index: 0,
                finish_reason: "stop",
                message: {
                  role: "assistant",
                  content: JSON.stringify({ summary: "Account access" }),
                },
              },
            ],
            usage: {
              prompt_tokens: 3000,
              completion_tokens: 200,
              total_tokens: 3200,
              prompt_tokens_details: { cached_tokens: 2560 },
            },
          }),
        ),
      );

      const result = await generateTopicText({
        model: {
          slot: "summary",
          provider: "openai-topics",
          adapter: LLMAdapter.OpenAI,
          model,
          connection: {
            secretKey: encrypt("sk-test"),
            baseURL,
            config: { useResponsesApi: false },
          },
        },
        system: [{ text: "System prompt and facets.", cache: true }],
        input: "I cannot sign in.",
        schema: z.object({ summary: z.string() }),
        maxOutputTokens: 256,
        trace,
      });

      const request = new Request(...vi.mocked(globalThis.fetch).mock.calls[0]);
      expect(request.url).toBe(
        `${new URL(baseURL ?? "https://api.openai.com/v1")}/chat/completions`,
      );
      const body = (await request.json()) as Record<string, unknown>;
      // Without a known reasoning setting, the model's own reasoning gets headroom.
      expect(body.max_completion_tokens).toBe(
        completionTokens ? outputTokens : undefined,
      );
      expect(body.max_tokens).toBe(completionTokens ? undefined : outputTokens);
      expect(body.reasoning_effort).toBe(reasoning);
      expect(body.response_format).toMatchObject({ type: "json_schema" });
      expect(tracedGeneration()).toMatchObject({
        "langfuse.observation.output": JSON.stringify({
          summary: "Account access",
        }),
        "langfuse.observation.model.name": model,
        "langfuse.observation.usage_details": JSON.stringify({
          input: 440,
          output: 200,
          total: 3200,
          input_cached_tokens: 2560,
        }),
      });
      expect(result.usage).toMatchObject({
        inputTokens: 3000,
        cacheReadTokens: 2560,
      });
      expect(logger.error).toHaveBeenCalledWith(
        "Failed to publish Topics model trace",
        expect.objectContaining({ traceId: trace.traceId }),
      );
      expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain(
        "secret",
      );
    },
  );

  it.each([
    ["without a stored effort", undefined, undefined],
    ["with a stored effort", { reasoning_effort: "low" as const }, "low"],
  ])(
    "keeps the reasoning floor for a custom Responses API model %s",
    async (_, modelParams, effort) => {
      const model = "qwen4-max";
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          Response.json({
            id: "resp_1",
            created_at: 1,
            model,
            output: [
              {
                type: "message",
                id: "msg_1",
                role: "assistant",
                content: [
                  {
                    type: "output_text",
                    text: JSON.stringify({ summary: "Account access" }),
                    annotations: [],
                  },
                ],
              },
            ],
          }),
        ),
      );

      await generateTopicText({
        model: {
          slot: "summary",
          provider: "openai-topics",
          adapter: LLMAdapter.OpenAI,
          model,
          connection: {
            secretKey: encrypt("sk-test"),
            baseURL: "https://gateway.example/v1",
            config: { useResponsesApi: true },
          },
          modelParams,
        },
        system: [{ text: "Summarize the request." }],
        input: "I cannot sign in.",
        schema: z.object({ summary: z.string() }),
        maxOutputTokens: 2048,
      });

      const request = new Request(...vi.mocked(globalThis.fetch).mock.calls[0]);
      expect(request.url).toBe("https://gateway.example/v1/responses");
      const body = (await request.json()) as {
        max_output_tokens: number;
        reasoning?: { effort: string };
        input: { role: string }[];
      };
      expect(body.max_output_tokens).toBe(TOPICS_REASONING_OUTPUT_TOKENS);
      expect(body.reasoning?.effort).toBe(effort);
      expect(body.input[0].role).toBe("system");
    },
  );

  it("reads the answer from Mistral reasoning content chunks", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          id: "cmpl-1",
          object: "chat.completion",
          created: 1,
          model: "mistral-large-latest",
          choices: [
            {
              index: 0,
              finish_reason: "stop",
              message: {
                role: "assistant",
                content: [
                  {
                    type: "thinking",
                    thinking: [
                      { type: "text", text: "The user is locked out." },
                    ],
                  },
                  {
                    type: "text",
                    text: JSON.stringify({ summary: "Account access" }),
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 30, completion_tokens: 20, total_tokens: 50 },
        }),
      ),
    );

    const result = await generateTopicText({
      model: {
        slot: "summary",
        provider: "openai-topics",
        adapter: LLMAdapter.OpenAI,
        model: "mistral-large-latest",
        connection: {
          secretKey: encrypt("sk-test"),
          baseURL: "https://api.eu.mistral.ai/v1/",
          config: { useResponsesApi: false },
        },
        modelParams: { reasoning_effort: "low" },
      },
      system: [{ text: "System prompt and facets." }],
      input: "I cannot sign in.",
      schema: z.object({ summary: z.string() }),
      maxOutputTokens: 256,
    });

    expect(result.output).toEqual({ summary: "Account access" });
    expect(result.reasoned).toBe(true);
    // The compatible adapter forwards unknown provider options into the body.
    const body = (await new Request(
      ...vi.mocked(globalThis.fetch).mock.calls[0],
    ).json()) as Record<string, unknown>;
    expect(body.reasoning_effort).toBe("low");
    expect(body).not.toHaveProperty("forceReasoning");
    expect(body).not.toHaveProperty("systemMessageMode");
  });

  it("retains SDK usage when no output is generated", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          id: "chatcmpl-empty",
          object: "chat.completion",
          created: 1,
          model: "gpt-6-luna",
          choices: [
            {
              index: 0,
              finish_reason: "length",
              message: { role: "assistant", content: null },
            },
          ],
          usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
        }),
      ),
    );

    await expect(
      generateTopicText({
        model: {
          slot: "summary",
          provider: "openai-topics",
          adapter: LLMAdapter.OpenAI,
          model: "gpt-6-luna",
          connection: { secretKey: encrypt("sk-test") },
        },
        system: [{ text: "Summarize." }],
        input: "Hi",
        schema: z.object({ summary: z.string() }),
        maxOutputTokens: 256,
        trace,
      }),
    ).rejects.toMatchObject({ name: "AI_NoOutputGeneratedError" });
    expect(tracedGeneration()).toMatchObject({
      "langfuse.observation.level": "ERROR",
      "langfuse.observation.usage_details": JSON.stringify({
        input: 12,
        output: 4,
        total: 16,
        input_cached_tokens: 0,
      }),
    });
  });

  it.each([false, true])(
    "traces invalid structured output with its paid usage (cached: %s)",
    async (cache) => {
      const output = { summary: 42 };
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          Response.json(
            cache
              ? {
                  choices: [
                    {
                      finish_reason: "stop",
                      message: { content: JSON.stringify(output) },
                    },
                  ],
                  usage: {
                    prompt_tokens: 12,
                    completion_tokens: 4,
                    total_tokens: 16,
                  },
                }
              : {
                  output: {
                    message: {
                      role: "assistant",
                      content: [
                        {
                          toolUse: {
                            toolUseId: "json-1",
                            name: "json",
                            input: output,
                          },
                        },
                      ],
                    },
                  },
                  stopReason: "tool_use",
                  usage: { inputTokens: 12, outputTokens: 4, totalTokens: 16 },
                  metrics: { latencyMs: 1 },
                },
          ),
        ),
      );
      const response = generateTopicText({
        model: bedrockModel("summary", "us.openai.gpt-6-luna"),
        system: [{ text: "Summarize.", cache }],
        input: "Hi",
        schema: z.object({ summary: z.string() }),
        maxOutputTokens: 256,
        trace,
      });
      if (cache) {
        await expect(response).resolves.toMatchObject({
          output,
          usage: { inputTokens: 12, outputTokens: 4, totalTokens: 16 },
        });
      } else {
        await expect(response).rejects.toThrow();
      }
      const attributes = tracedGeneration();
      expect(attributes).toMatchObject({
        "langfuse.observation.level": "ERROR",
        "langfuse.observation.usage_details": JSON.stringify({
          input: 12,
          output: 4,
          total: 16,
          ...(cache ? {} : { input_cached_tokens: 0, input_cache_creation: 0 }),
        }),
      });
      expect(
        JSON.parse(attributes["langfuse.observation.output"] as string),
      ).toEqual(cache ? output : JSON.stringify(output));
    },
  );
});

describe("generateTopicEmbeddings", () => {
  it("preserves clustering and dimensions in Google batch embeddings", async () => {
    const summaries = ["Account access", "Refund request"];
    const embeddings = summaries.map((_, index) =>
      Array.from({ length: 768 }, () => index + 1),
    );
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ embeddings: embeddings.map((values) => ({ values })) }),
    );
    vi.stubGlobal("fetch", fetch);

    const result = await generateTopicEmbeddings({
      model: {
        slot: "embedding",
        provider: "google-topics",
        adapter: LLMAdapter.GoogleAIStudio,
        model: "gemini-embedding-001",
        connection: { secretKey: encrypt("google-key") },
      },
      summaries,
      dimensions: 768,
    });

    expect(fetch).toHaveBeenCalledTimes(1);
    const request = new Request(...fetch.mock.calls[0]);
    expect(request.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents",
    );
    expect(await request.json()).toEqual({
      requests: summaries.map((text) => ({
        model: "models/gemini-embedding-001",
        content: { role: "user", parts: [{ text }] },
        outputDimensionality: 768,
        taskType: "CLUSTERING",
      })),
    });
    expect(result.embeddings).toEqual(embeddings);
  });

  it("preserves clustering and dimensions in Vertex embeddings", async () => {
    const vector = Array.from({ length: 768 }, () => 0.5);
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({
        predictions: [
          { embeddings: { values: vector, statistics: { token_count: 3 } } },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetch);

    const result = await generateTopicEmbeddings({
      model: {
        slot: "embedding",
        provider: "vertex-topics",
        adapter: LLMAdapter.VertexAI,
        model: "text-embedding-005",
        connection: {
          secretKey: encrypt(
            JSON.stringify({
              type: "service_account",
              project_id: "topics-project",
              private_key_id: "fake-key-id",
              private_key: "fake-private-key",
              client_email: "topics@topics-project.iam.gserviceaccount.com",
              client_id: "123456789",
              auth_uri: "https://accounts.google.com/o/oauth2/auth",
              token_uri: "https://oauth2.googleapis.com/token",
              auth_provider_x509_cert_url:
                "https://www.googleapis.com/oauth2/v1/certs",
              client_x509_cert_url:
                "https://www.googleapis.com/robot/v1/metadata/x509/topics",
            }),
          ),
          config: { location: "us-east5" },
        },
      },
      summaries: ["Account access"],
      dimensions: 768,
    });

    expect(fetch).toHaveBeenCalledTimes(1);
    const request = new Request(...fetch.mock.calls[0]);
    expect(request.url).toBe(
      "https://us-east5-aiplatform.googleapis.com/v1beta1/projects/topics-project/locations/us-east5/publishers/google/models/text-embedding-005:predict",
    );
    expect(await request.json()).toEqual({
      instances: [{ content: "Account access", task_type: "CLUSTERING" }],
      parameters: { outputDimensionality: 768 },
    });
    expect(result).toEqual({ embeddings: [vector], tokens: 3 });
  });

  it("preserves clustering and dimensions in Bedrock Nova embeddings", async () => {
    const vector = Array.from({ length: 384 }, () => 0.5);
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({
        embeddings: [{ embeddingType: "float", embedding: vector }],
        inputTokenCount: 3,
      }),
    );
    vi.stubGlobal("fetch", fetch);

    const result = await generateTopicEmbeddings({
      model: bedrockModel(
        "embedding",
        "amazon.nova-2-multimodal-embeddings-v1:0",
      ),
      summaries: ["Account access"],
      dimensions: 384,
    });

    expect(fetch).toHaveBeenCalledTimes(1);
    const request = new Request(...fetch.mock.calls[0]);
    expect(await request.json()).toEqual({
      taskType: "SINGLE_EMBEDDING",
      singleEmbeddingParams: {
        embeddingPurpose: "CLUSTERING",
        embeddingDimension: 384,
        text: { truncationMode: "END", value: "Account access" },
      },
    });
    expect(result).toEqual({ embeddings: [vector], tokens: 3 });
  });

  it("embeds every summary in one Cohere request on Bedrock", async () => {
    const vector = Array.from({ length: 512 }, (_, index) => index + 1);
    const other = vector.map((value) => -value);
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json(
        {
          embeddings: { float: [vector, other] },
          texts: ["Account access", "Refund request"],
        },
        { headers: { "x-amzn-bedrock-input-token-count": "3" } },
      ),
    );
    vi.stubGlobal("fetch", fetch);

    const result = await generateTopicEmbeddings({
      model: bedrockModel("embedding", "eu.cohere.embed-v4:0"),
      summaries: ["Account access", "Refund request"],
      dimensions: 512,
    });

    expect(fetch).toHaveBeenCalledTimes(1);
    const request = new Request(...fetch.mock.calls[0]);
    expect(decodeURIComponent(request.url)).toBe(
      "https://bedrock-runtime.eu-central-1.amazonaws.com/model/eu.cohere.embed-v4:0/invoke",
    );
    expect(await request.json()).toEqual({
      input_type: "clustering",
      texts: ["Account access", "Refund request"],
      truncate: "NONE",
      output_dimension: 512,
    });
    expect(result.embeddings).toEqual([vector, other]);
    expect(publishToOtelIngestionQueue).not.toHaveBeenCalled();
  });

  it("asks OpenAI for any configured size", async () => {
    const vector = Array.from({ length: 768 }, () => 0.5);
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({
        data: [{ embedding: vector, index: 0 }],
        usage: { prompt_tokens: 3 },
      }),
    );
    vi.stubGlobal("fetch", fetch);

    const result = await generateTopicEmbeddings({
      model: {
        slot: "embedding",
        provider: "openai-topics",
        adapter: LLMAdapter.OpenAI,
        model: "text-embedding-3-small",
        connection: { secretKey: encrypt("sk-test") },
      },
      summaries: ["Account access"],
      dimensions: 768,
    });

    const request = new Request(...fetch.mock.calls[0]);
    expect(request.url).toBe("https://api.openai.com/v1/embeddings");
    expect(await request.json()).toMatchObject({
      model: "text-embedding-3-small",
      input: ["Account access"],
      dimensions: 768,
    });
    expect(result.embeddings[0]).toHaveLength(768);
  });

  it.each(["OpenAI", "Bedrock Titan v1"])(
    "retries without the size option when %s rejects it",
    async (provider) => {
      const vector = Array.from({ length: 1536 }, () => 0.5);
      const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
        const { dimensions } = (await new Request(url, init).json()) as {
          dimensions?: number;
        };
        return dimensions
          ? Response.json(
              {
                message: "This model does not support specifying dimensions.",
                error: {
                  message: "This model does not support specifying dimensions.",
                },
              },
              { status: 400 },
            )
          : Response.json(
              provider === "OpenAI"
                ? {
                    data: [{ embedding: vector, index: 0 }],
                    usage: { prompt_tokens: 3 },
                  }
                : { embedding: vector, inputTextTokenCount: 3 },
            );
      });
      vi.stubGlobal("fetch", fetch);

      const result = await generateTopicEmbeddings({
        model:
          provider === "Bedrock Titan v1"
            ? bedrockModel("embedding", "amazon.titan-embed-text-v1")
            : {
                slot: "embedding",
                provider: "openai-topics",
                adapter: LLMAdapter.OpenAI,
                model: "text-embedding-ada-002",
                connection: { secretKey: encrypt("sk-test") },
              },
        summaries: ["Account access"],
        dimensions: 1536,
      });

      expect(fetch).toHaveBeenCalledTimes(2);
      expect(
        await new Request(...fetch.mock.calls[1]).json(),
      ).not.toHaveProperty("dimensions");
      expect(result.embeddings[0]).toHaveLength(1536);
    },
  );

  it("retries without the size option when an OpenAI-compatible provider rejects it with 422", async () => {
    const vectors = [
      Array.from({ length: 1024 }, () => 0.25),
      Array.from({ length: 1024 }, () => 0.5),
    ];
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
      const { dimensions } = (await new Request(url, init).json()) as {
        dimensions?: number;
      };
      return dimensions
        ? Response.json(
            {
              object: "error",
              message: {
                detail: [
                  {
                    type: "extra_forbidden",
                    loc: ["body", "EmbeddingRequest", "dimensions"],
                    msg: "Extra inputs are not permitted",
                    input: dimensions,
                  },
                ],
              },
            },
            { status: 422, statusText: "Unprocessable Entity" },
          )
        : Response.json({
            data: vectors.map((embedding, index) => ({ embedding, index })),
            usage: { prompt_tokens: 6 },
          });
    });
    vi.stubGlobal("fetch", fetch);

    const result = await generateTopicEmbeddings({
      model: {
        slot: "embedding",
        provider: "mistral-topics",
        adapter: LLMAdapter.OpenAI,
        model: "mistral-embed",
        connection: {
          secretKey: encrypt("mistral-key"),
          baseURL: "https://api.mistral.ai/v1",
        },
      },
      summaries: ["Account access", "Refund request"],
      dimensions: 1024,
    });

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(await new Request(...fetch.mock.calls[0]).json()).toMatchObject({
      model: "mistral-embed",
      dimensions: 1024,
    });
    expect(await new Request(...fetch.mock.calls[1]).json()).not.toHaveProperty(
      "dimensions",
    );
    expect(result.embeddings).toEqual(vectors);
  });

  it("falls back when a rate-limit retry precedes the size rejection", async () => {
    const vector = Array.from({ length: 1536 }, () => 0.5);
    const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
      if (fetch.mock.calls.length === 1)
        return Response.json(
          { error: { message: "Rate limit exceeded" } },
          { status: 429 },
        );
      if (JSON.parse(String(init?.body)).dimensions)
        return Response.json(
          {
            error: {
              message: "This model does not support specifying dimensions.",
            },
          },
          { status: 400 },
        );
      return Response.json({
        data: [{ embedding: vector, index: 0 }],
        usage: { prompt_tokens: 3 },
      });
    });
    vi.stubGlobal("fetch", fetch);

    const result = await generateTopicEmbeddings({
      model: {
        slot: "embedding",
        provider: "openai-topics",
        adapter: LLMAdapter.OpenAI,
        model: "text-embedding-ada-002",
        connection: { secretKey: encrypt("sk-test") },
      },
      summaries: ["Account access"],
      dimensions: 1536,
    });

    expect(fetch).toHaveBeenCalledTimes(3);
    expect(await new Request(...fetch.mock.calls[2]).json()).not.toHaveProperty(
      "dimensions",
    );
    expect(result.embeddings[0]).toHaveLength(1536);
  });
});

describe("allowlisted Cloud Bedrock runtime credentials", () => {
  const originalEnv = {
    NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
    LANGFUSE_BEDROCK_LLM_CONNECTION_RUNTIME_CREDENTIALS_ALLOWED_PROJECT_IDS:
      env.LANGFUSE_BEDROCK_LLM_CONNECTION_RUNTIME_CREDENTIALS_ALLOWED_PROJECT_IDS,
  };

  beforeEach(() => {
    env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "eu";
    env.LANGFUSE_BEDROCK_LLM_CONNECTION_RUNTIME_CREDENTIALS_ALLOWED_PROJECT_IDS =
      ["allowed"];
    vi.stubEnv("AWS_PROFILE", undefined);
    vi.stubEnv("AWS_ACCESS_KEY_ID", "AKIARUNTIME");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "runtime-secret");
  });

  afterEach(() => Object.assign(env, originalEnv));

  const runtimeModel = (slot: TopicsModel["slot"], projectId: string) => {
    const model = bedrockModel(
      slot,
      slot === "embedding" ? "eu.cohere.embed-v4:0" : "us.openai.gpt-6-luna",
    );
    model.connection = {
      ...model.connection,
      projectId,
      secretKey: encrypt(BEDROCK_USE_DEFAULT_CREDENTIALS),
    };
    return model;
  };

  it("uses the existing project allowlist for cached text", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { content: JSON.stringify({ summary: "Account access" }) },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 },
      }),
    );
    vi.stubGlobal("fetch", fetch);
    const input = {
      system: [{ text: "Summarize.", cache: true }],
      input: "I cannot sign in.",
      schema: z.object({ summary: z.string() }),
      maxOutputTokens: 256,
    };

    await generateTopicText({
      ...input,
      model: runtimeModel("summary", "allowed"),
    });
    expect(
      new Request(...fetch.mock.calls[0]).headers.get("authorization"),
    ).toContain("Credential=AKIARUNTIME/");
    await expect(
      generateTopicText({ ...input, model: runtimeModel("summary", "other") }),
    ).rejects.toThrow("Invalid Bedrock credentials");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(publishToOtelIngestionQueue).not.toHaveBeenCalled();
  });

  it("uses the existing project allowlist for embeddings", async () => {
    const vector = Array.from({ length: 512 }, () => 0.1);
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json(
        { embeddings: { float: [vector] }, texts: ["Account access"] },
        { headers: { "x-amzn-bedrock-input-token-count": "3" } },
      ),
    );
    vi.stubGlobal("fetch", fetch);
    const input = { summaries: ["Account access"], dimensions: 512 };

    await generateTopicEmbeddings({
      ...input,
      model: runtimeModel("embedding", "allowed"),
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(
      generateTopicEmbeddings({
        ...input,
        model: runtimeModel("embedding", "other"),
      }),
    ).rejects.toThrow("Invalid Bedrock credentials");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("generateTopicText InvokeModel baggage stripping", () => {
  const contextManager = new AsyncLocalStorageContextManager();
  const callerSpanContext: SpanContext = {
    traceId: "0af7651916cd43dd8448eb211c80319c",
    spanId: "b7ad6b7169203331",
    traceFlags: TraceFlags.SAMPLED,
  };

  beforeAll(() => {
    contextManager.enable();
    context.setGlobalContextManager(contextManager);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(() => {
    context.disable();
  });

  it("strips active OTel baggage on cached Bedrock InvokeModel requests while preserving span and outer baggage", async () => {
    let outboundBaggage: Baggage | undefined = propagation.createBaggage();
    let outboundSpanContext: SpanContext | undefined;

    vi.stubGlobal(
      "fetch",
      vi.fn<typeof globalThis.fetch>(async () => {
        outboundBaggage = propagation.getBaggage(context.active());
        outboundSpanContext = otelTrace.getSpanContext(context.active());
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify({ summary: "Account access" }),
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        });
      }),
    );

    const callerContext = propagation.setBaggage(
      otelTrace.setSpanContext(context.active(), callerSpanContext),
      propagation.createBaggage({
        "langfuse.project.id": { value: "project-1" },
        "langfuse.org.id": { value: "org-1" },
      }),
    );

    let outerBaggageAfter: string | undefined;
    await context.with(callerContext, async () => {
      await generateTopicText({
        model: bedrockModel("summary", "us.openai.gpt-6-luna"),
        system: [{ text: "System prompt.", cache: true }],
        input: "I cannot sign in.",
        schema: z.object({ summary: z.string() }),
        maxOutputTokens: 256,
        trace,
      });
      outerBaggageAfter = propagation
        .getBaggage(context.active())
        ?.getEntry("langfuse.project.id")?.value;
    });

    expect(outboundBaggage).toBeUndefined();
    expect(outboundSpanContext).toEqual(callerSpanContext);
    expect(outerBaggageAfter).toBe("project-1");
  });
});
