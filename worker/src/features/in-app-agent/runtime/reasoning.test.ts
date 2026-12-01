import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Vertex Anthropic asks shared for the ADC project and OAuth token so the
// worker never constructs google-auth-library (pnpm does not expose it).
vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/src/server")>()),
  resolveVertexProjectIdFromADC: async () => "adc-project",
  generateVertexAccessTokenFromADC: async () => "fake-gcp-token",
}));

import { env } from "@langfuse/shared/src/env";
import {
  createInAppAgentLanguageModel,
  getBedrockReasoningProviderOptions,
  getInAppAgentReasoningProviderOptions,
} from "./model";
import { applyPromptCacheToCall } from "./promptCache";

const originalUseResponsesApi = env.LANGFUSE_AI_USE_RESPONSES_API;

beforeEach(() => {
  Object.assign(env, { LANGFUSE_AI_USE_RESPONSES_API: undefined });
});

afterEach(() => {
  Object.assign(env, {
    LANGFUSE_AI_USE_RESPONSES_API: originalUseResponsesApi,
  });
});

describe("getBedrockReasoningProviderOptions", () => {
  it("sends adaptive thinking with medium effort and summarized display to Claude models", () => {
    // Adaptive thinking is the default for every Claude model, including
    // unrecognized future generations, so no model list needs maintenance.
    // The config must go through additionalModelRequestFields, not
    // reasoningConfig — @ai-sdk/amazon-bedrock overwrites
    // additionalModelRequestFields.thinking when reasoningConfig is set,
    // which would silently drop the summarized display and blank the
    // reasoning UI.
    for (const modelId of [
      "eu.anthropic.claude-opus-4-8",
      "us.anthropic.claude-sonnet-5",
      "eu.anthropic.claude-fable-5",
      "anthropic.claude-sonnet-6-20270101-v1:0",
    ]) {
      expect(getBedrockReasoningProviderOptions(modelId)).toEqual({
        bedrock: {
          additionalModelRequestFields: {
            thinking: { type: "adaptive", display: "summarized" },
            output_config: { effort: "medium" },
          },
        },
      });
    }
  });

  it("sends no thinking config for non-Claude models", () => {
    expect(
      getBedrockReasoningProviderOptions("meta.llama3-70b-instruct-v1:0"),
    ).toBeUndefined();
  });

  it("sends adaptive summarized thinking for an application inference profile ARN with a Claude capability hint", () => {
    // The ARN is opaque, so Claude detection runs against the capability
    // model id instead of the ARN.
    const arn =
      "arn:aws:bedrock:us-east-1:111122223333:application-inference-profile/1a2b3c4d";
    const config = {
      provider: "bedrock" as const,
      modelId: arn,
      titleModelId: arn,
      region: "us-east-1",
      capabilityModelId: "us.anthropic.claude-opus-5",
    };

    expect(getInAppAgentReasoningProviderOptions(config)).toEqual({
      bedrock: {
        additionalModelRequestFields: {
          thinking: { type: "adaptive", display: "summarized" },
          output_config: { effort: "medium" },
        },
      },
    });
  });

  it("keeps an ARN non-Claude without a hint and with a non-Claude hint", () => {
    // cachePoint and Anthropic thinking fields are rejected by non-Claude
    // models, so an opaque ARN stays non-Claude unless the operator hints
    // at a Claude id.
    const arn =
      "arn:aws:bedrock:us-east-1:111122223333:application-inference-profile/1a2b3c4d";

    expect(getBedrockReasoningProviderOptions(arn)).toBeUndefined();
    expect(
      getInAppAgentReasoningProviderOptions({
        provider: "bedrock",
        modelId: arn,
        titleModelId: arn,
        region: "us-east-1",
        capabilityModelId: "meta.llama3-70b-instruct-v1:0",
      }),
    ).toBeUndefined();
  });
});

describe("Bedrock wire model id", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("keeps the application inference profile ARN as the invoked model", async () => {
    // The capability hint only drives prompt-cache and reasoning detection;
    // the ARN stays the model on the wire so per-application cost
    // allocation tags keep working.
    const config = {
      provider: "bedrock" as const,
      modelId:
        "arn:aws:bedrock:us-east-1:111122223333:application-inference-profile/1a2b3c4d",
      titleModelId:
        "arn:aws:bedrock:us-east-1:111122223333:application-inference-profile/1a2b3c4d",
      region: "us-east-1",
      capabilityModelId: "us.anthropic.claude-opus-5",
    };
    const model = await createInAppAgentLanguageModel({ config });

    expect(model.modelId).toBe(
      "arn:aws:bedrock:us-east-1:111122223333:application-inference-profile/1a2b3c4d",
    );
    expect(String(model.provider)).toBe("amazon-bedrock");
  });

  it("sends cachePoint, thinking, and effort on the ARN Converse wire request", async () => {
    // Helper-only checks stay green when the SDK drops cachePoint or
    // additionalModelRequestFields while building the Converse request for
    // an opaque ARN, so capture the real request. Stubbed env credentials
    // keep SigV4 signing off the network and away from ~/.aws.
    const arn =
      "arn:aws:bedrock:us-east-1:111122223333:application-inference-profile/1a2b3c4d";
    const config = {
      provider: "bedrock" as const,
      modelId: arn,
      titleModelId: arn,
      region: "us-east-1",
      capabilityModelId: "us.anthropic.claude-opus-5",
    };
    vi.stubEnv("AWS_ACCESS_KEY_ID", "test-access-key");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "test-secret-key");
    // A developer machine may point AWS at a local endpoint; pin the host.
    vi.stubEnv("AWS_ENDPOINT_URL", undefined);
    vi.stubEnv("AWS_ENDPOINT_URL_BEDROCK_RUNTIME", undefined);

    const { calls, fetch } = createCaptureFetch({
      output: { message: { role: "assistant", content: [{ text: "ok" }] } },
      stopReason: "end_turn",
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    });
    vi.stubGlobal("fetch", fetch);

    const model = await createInAppAgentLanguageModel({ config });
    await model.doGenerate(
      applyPromptCacheToCall({
        provider: String(model.provider),
        modelId: model.modelId,
        capabilityModelId: config.capabilityModelId,
        options: {
          prompt: [
            {
              role: "system" as const,
              content: "You are the Langfuse assistant.",
            },
            {
              role: "user" as const,
              content: [{ type: "text" as const, text: "hello" }],
            },
          ],
          providerOptions: getInAppAgentReasoningProviderOptions(config),
        },
      }),
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      `https://bedrock-runtime.us-east-1.amazonaws.com/model/${encodeURIComponent(arn)}/converse`,
    );
    expect(calls[0]?.body.additionalModelRequestFields).toEqual({
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: "medium" },
    });
    expect(calls[0]?.body.system).toEqual([
      { text: "You are the Langfuse assistant." },
      { cachePoint: { type: "default" } },
    ]);
    expect(calls[0]?.body.messages).toEqual([
      {
        role: "user",
        content: [{ text: "hello" }, { cachePoint: { type: "default" } }],
      },
    ]);
  });
});

describe("Bedrock ARN model family on the wire", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("sends Anthropic-only response field paths for an ARN with a Claude capability hint", async () => {
    // modelFamily is what the AI SDK keys its Anthropic detection on, and an
    // ARN hides the model, so without the hint-driven modelFamily the SDK
    // never sends this Anthropic-only request field (and the response loses
    // its stop_sequence delta).
    const call = await captureArnConverseCall("us.anthropic.claude-opus-5");

    expect(call.body.additionalModelResponseFieldPaths).toEqual([
      "/delta/stop_sequence",
    ]);
  });

  it("keeps an ARN without a Claude hint off the Anthropic-only response field paths", async () => {
    // Non-Claude models reject Anthropic request features, so an unhinted
    // ARN and a non-Claude hint must both stay unnamed.
    for (const capabilityModelId of [
      undefined,
      "meta.llama3-70b-instruct-v1:0",
    ]) {
      const call = await captureArnConverseCall(capabilityModelId);

      expect(call.body).not.toHaveProperty("additionalModelResponseFieldPaths");
    }
  });
});

describe("OpenAI Chat Completions request shape", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends Bearer plus additive extra headers to Chat Completions", async () => {
    const config = {
      provider: "openai" as const,
      modelId: "gpt-5.6-sol",
      titleModelId: "gpt-5.6-luna",
      apiKey: "sk-test",
      baseURL: "https://eu.api.openai.com/v1",
      extraHeaders: { "X-LLM-Exec-Token": "proxy-token" },
    };
    const { calls, fetch } = createCaptureFetch(OPENAI_CHAT_RESPONSE);
    vi.stubGlobal("fetch", fetch);

    const model = await createInAppAgentLanguageModel({ config });
    await model.doGenerate({
      prompt: userPrompt(),
      providerOptions: getInAppAgentReasoningProviderOptions(config),
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://eu.api.openai.com/v1/chat/completions");
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer sk-test");
    expect(calls[0]?.headers.get("x-llm-exec-token")).toBe("proxy-token");
    expect(calls[0]?.body).not.toHaveProperty("thinking");
    expect(calls[0]?.body.reasoning_effort).toBe("medium");
    expect(calls[0]?.body).not.toHaveProperty("reasoning");
  });

  it("posts Anthropic cache_control on Chat Completions for anthropic model slugs", async () => {
    const config = {
      provider: "openai" as const,
      modelId: "anthropic/claude-opus-4.6",
      titleModelId: "anthropic/claude-haiku-4.5",
      apiKey: "sk-or-test",
      baseURL: "https://openrouter.ai/api/v1",
    };
    const { calls, fetch } = createCaptureFetch(OPENAI_CHAT_RESPONSE);
    vi.stubGlobal("fetch", fetch);

    const model = await createInAppAgentLanguageModel({ config });
    const prompt = [
      { role: "system" as const, content: "You are the Langfuse assistant." },
      {
        role: "user" as const,
        content: [{ type: "text" as const, text: "hello" }],
      },
    ];
    await model.doGenerate(
      applyPromptCacheToCall({
        provider: String(model.provider),
        modelId: model.modelId,
        options: { prompt },
      }),
    );

    expect(calls[0]?.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(calls[0]?.body.messages).toEqual([
      {
        role: "system",
        content: "You are the Langfuse assistant.",
        cache_control: { type: "ephemeral" },
      },
      {
        role: "user",
        content: "hello",
        cache_control: { type: "ephemeral" },
      },
    ]);
  });
});

describe("OpenAI Responses request shape", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts first-party OpenAI calls to the Responses API", async () => {
    const config = {
      provider: "openai" as const,
      modelId: "gpt-5.6-sol",
      titleModelId: "gpt-5.6-luna",
      apiKey: "sk-test",
    };
    const { calls, fetch } = createCaptureFetch(OPENAI_RESPONSES_RESPONSE);
    vi.stubGlobal("fetch", fetch);

    const model = await createInAppAgentLanguageModel({ config });
    await model.doGenerate({
      prompt: userPrompt(),
      providerOptions: getInAppAgentReasoningProviderOptions(config),
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.openai.com/v1/responses");
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer sk-test");
    expect(calls[0]?.body.reasoning).toEqual({ summary: "auto" });
    expect(calls[0]?.body).not.toHaveProperty("reasoning_effort");
    expect(calls[0]?.body.store).toBe(false);
    expect(calls[0]?.body.include).toEqual(["reasoning.encrypted_content"]);
  });

  it("posts prompt_cache_breakpoint on Responses input for Claude ids", async () => {
    Object.assign(env, { LANGFUSE_AI_USE_RESPONSES_API: "true" });

    const config = {
      provider: "openai" as const,
      modelId: "claude-opus-5",
      titleModelId: "gpt-5.6-luna",
      apiKey: "sk-test",
      baseURL: "https://ai-gateway.internal/v1",
    };
    const { calls, fetch } = createCaptureFetch(OPENAI_RESPONSES_RESPONSE);
    vi.stubGlobal("fetch", fetch);

    const model = await createInAppAgentLanguageModel({ config });
    const prompt = [
      { role: "system" as const, content: "You are the Langfuse assistant." },
      {
        role: "user" as const,
        content: [{ type: "text" as const, text: "hello" }],
      },
    ];
    await model.doGenerate(
      applyPromptCacheToCall({
        provider: String(model.provider),
        modelId: model.modelId,
        options: { prompt },
      }),
    );

    expect(calls[0]?.url).toBe("https://ai-gateway.internal/v1/responses");
    expect(calls[0]?.body.input).toEqual([
      {
        role: "system",
        content: [
          {
            type: "input_text",
            text: "You are the Langfuse assistant.",
            prompt_cache_breakpoint: { mode: "explicit" },
          },
        ],
      },
      {
        role: "user",
        content: [
          {
            type: "input_text",
            text: "hello",
            prompt_cache_breakpoint: { mode: "explicit" },
          },
        ],
      },
    ]);
  });

  it("posts to /v1/responses when a custom URL opts into Responses", async () => {
    Object.assign(env, { LANGFUSE_AI_USE_RESPONSES_API: "true" });

    const config = {
      provider: "openai" as const,
      modelId: "gpt-5.6-sol",
      titleModelId: "gpt-5.6-luna",
      apiKey: "sk-test",
      baseURL: "https://llm-exec.internal/v1",
    };
    const { calls, fetch } = createCaptureFetch(OPENAI_RESPONSES_RESPONSE);
    vi.stubGlobal("fetch", fetch);

    const model = await createInAppAgentLanguageModel({ config });
    await model.doGenerate({
      prompt: userPrompt(),
      providerOptions: getInAppAgentReasoningProviderOptions(config),
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://llm-exec.internal/v1/responses");
  });

  it("requests summarized reasoning for Claude ids behind a Responses gateway", async () => {
    // @ai-sdk/openai emits `reasoning` only for model ids on its own
    // reasoning-model allowlist. Without `forceReasoning` a Claude id gets no
    // `reasoning`, so a translating gateway leaves thinking at the model
    // default (omitted display: no summary deltas, blank reasoning UI), and
    // the request does not ask for encrypted reasoning to replay on the next
    // tool step.
    Object.assign(env, { LANGFUSE_AI_USE_RESPONSES_API: "true" });

    const config = {
      provider: "openai" as const,
      modelId: "claude-opus-5",
      titleModelId: "gpt-5.6-luna",
      apiKey: "sk-test",
      baseURL: "https://ai-gateway.internal/v1",
    };
    const { calls, fetch } = createCaptureFetch(OPENAI_RESPONSES_RESPONSE);
    vi.stubGlobal("fetch", fetch);

    const model = await createInAppAgentLanguageModel({ config });
    await model.doGenerate({
      prompt: [
        { role: "system" as const, content: "You are the Langfuse assistant." },
        ...userPrompt(),
      ],
      providerOptions: getInAppAgentReasoningProviderOptions(config),
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.body.reasoning).toEqual({ summary: "auto" });
    expect(calls[0]?.body.store).toBe(false);
    expect(calls[0]?.body.include).toEqual(["reasoning.encrypted_content"]);
    // `systemMessageMode: "system"` keeps the system role.
    expect(calls[0]?.body.input).toEqual([
      { role: "system", content: "You are the Langfuse assistant." },
      { role: "user", content: [{ type: "input_text", text: "hi" }] },
    ]);
  });

  it("does not force reasoning for non-Claude custom model ids", async () => {
    Object.assign(env, { LANGFUSE_AI_USE_RESPONSES_API: "true" });

    const config = {
      provider: "openai" as const,
      modelId: "custom-chat-model",
      titleModelId: "custom-chat-model",
      apiKey: "sk-test",
      baseURL: "https://ai-gateway.internal/v1",
    };
    const { calls, fetch } = createCaptureFetch(OPENAI_RESPONSES_RESPONSE);
    vi.stubGlobal("fetch", fetch);

    const model = await createInAppAgentLanguageModel({ config });
    await model.doGenerate({
      prompt: userPrompt(),
      providerOptions: getInAppAgentReasoningProviderOptions(config),
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).not.toHaveProperty("reasoning");
    expect(calls[0]?.body.store).toBe(false);
  });
});

describe("Anthropic Messages request shape", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("puts adaptive summarized thinking on the Messages request body", async () => {
    // Older @ai-sdk/anthropic pins accepted thinking.type=adaptive but
    // stripped display from the wire body, so Opus omitted summaries and
    // the UI dropped empty completed thinking blocks. Capture the real
    // SDK request instead of asserting the helper object we pass in.
    const config = {
      provider: "anthropic" as const,
      modelId: "claude-opus-4-8",
      titleModelId: "claude-haiku-4-5",
      apiKey: "sk-ant-test",
      baseURL: "https://anthropic.test/v1",
    };
    const { calls, fetch } = createCaptureFetch({
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: config.modelId,
      content: [{ type: "text", text: "ok" }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    });
    vi.stubGlobal("fetch", fetch);

    const model = await createInAppAgentLanguageModel({ config });
    await model.doGenerate({
      prompt: userPrompt(),
      providerOptions: getInAppAgentReasoningProviderOptions(config),
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://anthropic.test/v1/messages");
    expect(calls[0]?.body.thinking).toEqual({
      type: "adaptive",
      display: "summarized",
    });
  });
});

const OPENAI_CHAT_RESPONSE = {
  id: "chatcmpl-1",
  object: "chat.completion",
  choices: [
    {
      index: 0,
      message: { role: "assistant", content: "ok" },
      finish_reason: "stop",
    },
  ],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
};

const OPENAI_RESPONSES_RESPONSE = {
  id: "resp_1",
  object: "response",
  created_at: 1,
  status: "completed",
  error: null,
  incomplete_details: null,
  model: "gpt-5.6-sol",
  output: [
    {
      type: "message",
      id: "msg_1",
      status: "completed",
      role: "assistant",
      content: [{ type: "output_text", text: "ok", annotations: [] }],
    },
  ],
  usage: {
    input_tokens: 1,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens: 1,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: 2,
  },
};

function userPrompt() {
  return [
    {
      role: "user" as const,
      content: [{ type: "text" as const, text: "hi" }],
    },
  ];
}

describe("getInAppAgentReasoningProviderOptions on Vertex", () => {
  // Claude on Vertex runs the Anthropic Messages model, so it takes the same
  // canonical "anthropic" provider options as the direct Anthropic path even
  // though the provider name is "vertex.anthropic.messages".
  it.each([
    "claude-sonnet-4-5@20250929",
    "claude-opus-4-8",
    "claude-haiku-4-5@20251001",
  ])("returns adaptive summarized thinking for %s", (modelId) => {
    expect(
      getInAppAgentReasoningProviderOptions({
        provider: "vertex",
        modelId,
        titleModelId: modelId,
        location: "us-east5",
      }),
    ).toEqual({
      anthropic: {
        thinking: { type: "adaptive", display: "summarized" },
        effort: "medium",
      },
    });
  });

  it("returns undefined for a Gemini model", () => {
    expect(
      getInAppAgentReasoningProviderOptions({
        provider: "vertex",
        modelId: "gemini-2.5-pro",
        titleModelId: "gemini-2.5-flash",
      }),
    ).toBeUndefined();
  });
});

describe("Vertex Claude request shape", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps adaptive summarized thinking on the Vertex rawPredict body", async () => {
    // Claude on Vertex is the Anthropic Messages model behind a rawPredict
    // URL: the version moves into the body and the model into the URL. Capture
    // the real SDK request so a provider change that drops thinking.display —
    // or the ADC-resolved project — fails here rather than in production.
    const config = {
      provider: "vertex" as const,
      modelId: "claude-sonnet-4-5@20250929",
      titleModelId: "gemini-2.5-flash",
      location: "us-east5",
    };
    const { calls, fetch } = createCaptureFetch({
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: config.modelId,
      content: [{ type: "text", text: "ok" }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    });
    vi.stubGlobal("fetch", fetch);

    const model = await createInAppAgentLanguageModel({ config });
    await model.doGenerate({
      prompt: [
        {
          role: "user",
          content: [{ type: "text", text: "hi" }],
        },
      ],
      providerOptions: getInAppAgentReasoningProviderOptions(config),
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.headers.get("authorization")).toBe(
      "Bearer fake-gcp-token",
    );
    expect(decodeURIComponent(calls[0]?.url ?? "")).toBe(
      "https://us-east5-aiplatform.googleapis.com/v1/projects/adc-project/locations/us-east5/publishers/anthropic/models/claude-sonnet-4-5@20250929:rawPredict",
    );
    expect(calls[0]?.body.thinking).toEqual({
      type: "adaptive",
      display: "summarized",
    });
    // Adaptive thinking is inert without an effort level: the model answers
    // with no thinking at all, and these models reject thinking.type.enabled,
    // so this field is what actually turns reasoning on.
    expect(calls[0]?.body.output_config).toEqual({ effort: "medium" });
    expect(calls[0]?.body.anthropic_version).toBeTruthy();
    expect(calls[0]?.body.model).toBeUndefined();
  });
});

// Generates once against an opaque application inference profile ARN and
// returns the real Converse request the SDK built. Stubbed env credentials
// keep SigV4 signing off the network and away from ~/.aws.
async function captureArnConverseCall(capabilityModelId?: string) {
  const arn =
    "arn:aws:bedrock:us-east-1:111122223333:application-inference-profile/1a2b3c4d";
  const config = {
    provider: "bedrock" as const,
    modelId: arn,
    titleModelId: arn,
    region: "us-east-1",
    ...(capabilityModelId ? { capabilityModelId } : {}),
  };
  vi.stubEnv("AWS_ACCESS_KEY_ID", "test-access-key");
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", "test-secret-key");
  // A developer machine may point AWS at a local endpoint; pin the host.
  vi.stubEnv("AWS_ENDPOINT_URL", undefined);
  vi.stubEnv("AWS_ENDPOINT_URL_BEDROCK_RUNTIME", undefined);

  const { calls, fetch } = createCaptureFetch({
    output: { message: { role: "assistant", content: [{ text: "ok" }] } },
    stopReason: "end_turn",
    usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
  });
  vi.stubGlobal("fetch", fetch);

  const model = await createInAppAgentLanguageModel({ config });
  await model.doGenerate(
    applyPromptCacheToCall({
      provider: String(model.provider),
      modelId: model.modelId,
      capabilityModelId: config.capabilityModelId,
      options: {
        prompt: [
          {
            role: "system" as const,
            content: "You are the Langfuse assistant.",
          },
          {
            role: "user" as const,
            content: [{ type: "text" as const, text: "hello" }],
          },
        ],
        providerOptions: getInAppAgentReasoningProviderOptions(config),
      },
    }),
  );

  expect(calls).toHaveLength(1);
  return calls[0]!;
}

function createCaptureFetch(response: unknown) {
  const calls: Array<{
    url: string;
    body: Record<string, unknown>;
    headers: Headers;
  }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    calls.push({
      url: request.url,
      body: JSON.parse(await request.text()) as Record<string, unknown>,
      headers: request.headers,
    });
    return new Response(JSON.stringify(response), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  return { calls, fetch: fetchImpl };
}
