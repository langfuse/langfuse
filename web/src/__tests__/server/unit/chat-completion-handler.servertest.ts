import { NextRequest } from "next/server";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import type * as SharedServer from "@langfuse/shared/src/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  createOutput: vi.fn(),
  createToolSet: vi.fn(),
  findConnection: vi.fn(),
  generate: vi.fn(),
  mapLegacyParams: vi.fn(),
  stream: vi.fn(),
}));

vi.mock("@/src/env.mjs", () => ({
  env: {
    LANGFUSE_BLOCKED_USERIDS_CHATCOMPLETION: new Map(),
  },
}));

vi.mock("@/src/server/auth", () => ({
  getServerAuthSessionForRequest: mocks.session,
}));

vi.mock("@opentelemetry/api", () => ({
  context: {
    with: (_context: unknown, callback: () => unknown) => callback(),
  },
}));

vi.mock("@langfuse/shared/src/server", async (importOriginal) => {
  const actual = await importOriginal<typeof SharedServer>();

  return {
    ...actual,
    LLMApiKeySchema: {
      safeParse: (connection: unknown) => ({ success: true, data: connection }),
    },
    contextWithLangfuseProps: vi.fn(() => ({})),
    createLLMOutput: mocks.createOutput,
    createLLMToolSet: mocks.createToolSet,
    generateLLMText: mocks.generate,
    mapLegacyLLMCompletionParams: mocks.mapLegacyParams,
    resolveLlmApiKey: mocks.findConnection,
    streamLLMText: mocks.stream,
  };
});

import chatCompletionHandler from "@/src/features/playground/server/chatCompletionHandler";
import {
  getClientInitiatedNonStreamingLlmTimeoutMs,
  LLMValidationError,
} from "@langfuse/shared/src/server";

const AISDK_ERROR_MARKER = Symbol.for("vercel.ai.error");
const API_CALL_ERROR_MARKER = Symbol.for("vercel.ai.error.AI_APICallError");
const STREAM_PROVIDER_ERROR_MARKER = Symbol.for(
  "vercel.ai.error.AI_StreamProviderError",
);

function createAiSdkError(name: string, message: string): Error {
  const error = new Error(message);
  error.name = name;
  Object.assign(error, { [AISDK_ERROR_MARKER]: true });
  return error;
}

function createProviderApiError(message: string, statusCode: number): Error {
  const error = createAiSdkError("AI_APICallError", message);
  Object.assign(error, {
    [API_CALL_ERROR_MARKER]: true,
    statusCode,
    url: "https://api.example.com/v1/messages",
    isRetryable: false,
  });
  return error;
}

/** AI SDK 7 `StreamProviderError`: an in-stream provider payload with no HTTP status. */
function createStreamProviderError(message: string): Error {
  const error = createAiSdkError("AI_StreamProviderError", message);
  Object.assign(error, { [STREAM_PROVIDER_ERROR_MARKER]: true });
  return error;
}

type StreamPart = {
  type: string;
  id?: string;
  text?: string;
  error?: unknown;
};

// Mirrors the AI SDK stream result: `stream` carries every part, while
// `textStream` keeps only text deltas and drops error parts.
function createStreamResult(parts: StreamPart[]) {
  const [stream, source] = new ReadableStream<StreamPart>({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  }).tee();
  const textStream = source.pipeThrough(
    new TransformStream<StreamPart, string>({
      transform(part, controller) {
        if (part.type === "text-delta") controller.enqueue(part.text ?? "");
      },
    }),
  );
  return { stream, textStream };
}

const baseBody = {
  projectId: "project-1",
  messages: [{ role: "user", type: "user", content: "Hello" }],
  modelParams: {
    provider: "openai",
    adapter: "openai",
    model: "gpt-4.1",
  },
  streaming: false,
};

function createRequest(body: Record<string, unknown>) {
  return new NextRequest("http://localhost/api/chatCompletion", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

function adminSession(projectId = baseBody.projectId) {
  return createSession({
    organizations: [
      { id: "org-1", role: "ADMIN", projects: [{ id: projectId }] },
    ],
  });
}

describe("chatCompletionHandler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session.mockResolvedValue(adminSession());
    mocks.findConnection.mockResolvedValue({
      id: "connection-1",
      secretKey: "encrypted-key",
    });
    mocks.mapLegacyParams.mockReturnValue({
      model: { adapter: "openai", id: "gpt-4.1" },
      connection: { secretKey: "encrypted-key" },
      messages: [{ role: "user", content: "Hello" }],
    });
  });

  it("maps a native text result to the existing playground JSON response", async () => {
    mocks.generate.mockResolvedValue({
      text: "Hello back",
      finalStep: { reasoningText: "A short reason" },
    });

    const response = await chatCompletionHandler(createRequest(baseBody));

    await expect(response.json()).resolves.toEqual({
      content: "Hello back",
      reasoning: "A short reason",
    });
    expect(mocks.generate).toHaveBeenCalledWith({
      model: { adapter: "openai", id: "gpt-4.1" },
      connection: { secretKey: "encrypted-key" },
      messages: [{ role: "user", content: "Hello" }],
      timeout: 95_000,
    });
  });

  it("returns only the generated structured output", async () => {
    const output = { kind: "object-output" };
    mocks.createOutput.mockReturnValue(output);
    mocks.generate.mockResolvedValue({ output: { answer: 42 } });

    const response = await chatCompletionHandler(
      createRequest({
        ...baseBody,
        structuredOutputSchema: {
          type: "object",
          properties: { answer: { type: "number" } },
          required: ["answer"],
        },
      }),
    );

    await expect(response.json()).resolves.toEqual({ answer: 42 });
    expect(mocks.generate).toHaveBeenCalledWith(
      expect.objectContaining({ output }),
    );
  });

  it("maps native tool calls to the legacy playground tool_calls shape", async () => {
    const toolSet = { lookup: { description: "Look up a value" } };
    mocks.createToolSet.mockReturnValue(toolSet);
    mocks.generate.mockResolvedValue({
      text: "",
      finalStep: { reasoningText: "I need the tool" },
      toolCalls: [
        {
          toolName: "lookup",
          toolCallId: "call-1",
          input: { key: "value" },
        },
      ],
    });

    const response = await chatCompletionHandler(
      createRequest({
        ...baseBody,
        tools: [
          {
            name: "lookup",
            description: "Look up a value",
            parameters: {
              type: "object",
              properties: { key: { type: "string" } },
              required: ["key"],
            },
          },
        ],
      }),
    );

    await expect(response.json()).resolves.toEqual({
      content: "",
      tool_calls: [{ name: "lookup", id: "call-1", args: { key: "value" } }],
      reasoning: "I need the tool",
    });
    expect(mocks.generate).toHaveBeenCalledWith(
      expect.objectContaining({ tools: toolSet }),
    );
  });

  it("preserves extracted tool names for provider validation", async () => {
    const toolSet = { "ns:get_time": { description: "Get the time" } };
    mocks.createToolSet.mockReturnValue(toolSet);
    mocks.generate.mockResolvedValue({
      text: "",
      finalStep: {},
      toolCalls: [],
    });

    const toolDefinition = {
      name: "ns:get_time",
      description: "Get the time",
      parameters: { type: "object", properties: {} },
    };
    const response = await chatCompletionHandler(
      createRequest({
        ...baseBody,
        tools: [toolDefinition],
      }),
    );

    expect(response.status).toBe(200);
    expect(mocks.createToolSet).toHaveBeenCalledWith([toolDefinition]);
    expect(mocks.generate).toHaveBeenCalledWith(
      expect.objectContaining({ tools: toolSet }),
    );
  });

  describe("with both tools and a structured output schema", () => {
    const toolSet = { lookup: { description: "Look up a value" } };
    const output = { kind: "object-output" };
    const body = {
      ...baseBody,
      tools: [
        {
          name: "lookup",
          description: "Look up a value",
          parameters: {
            type: "object",
            properties: { key: { type: "string" } },
            required: ["key"],
          },
        },
      ],
      structuredOutputSchema: {
        type: "object",
        properties: { answer: { type: "number" } },
        required: ["answer"],
      },
    };

    beforeEach(() => {
      mocks.createToolSet.mockReturnValue(toolSet);
      mocks.createOutput.mockReturnValue(output);
    });

    it("returns the tool calls when the model calls a tool", async () => {
      mocks.generate.mockResolvedValue({
        text: "Let me look that up",
        finalStep: {},
        toolCalls: [
          {
            toolName: "lookup",
            toolCallId: "call-1",
            input: { key: "value" },
          },
        ],
        // The AI SDK getter throws when the model has not answered yet.
        get output() {
          throw createAiSdkError(
            "AI_NoOutputGeneratedError",
            "No output generated.",
          );
        },
      });

      const response = await chatCompletionHandler(createRequest(body));

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        content: "Let me look that up",
        tool_calls: [{ name: "lookup", id: "call-1", args: { key: "value" } }],
      });
      expect(mocks.generate).toHaveBeenCalledWith(
        expect.objectContaining({ tools: toolSet, output }),
      );
    });

    it("returns the structured output when the model answers", async () => {
      mocks.generate.mockResolvedValue({
        text: '{"answer":42}',
        finalStep: {},
        // Provider-executed calls are already resolved, so this is an answer.
        toolCalls: [
          {
            toolName: "web_search",
            toolCallId: "call-1",
            input: { query: "value" },
            providerExecuted: true,
          },
        ],
        output: { answer: 42 },
      });

      const response = await chatCompletionHandler(createRequest(body));

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        content: JSON.stringify({ answer: 42 }, null, 2),
        tool_calls: [],
      });
    });
  });

  it("preserves the text/plain streaming response", async () => {
    mocks.stream.mockResolvedValue(
      createStreamResult([
        { type: "start" },
        { type: "text-delta", id: "t", text: "streamed " },
        { type: "finish-step" },
        { type: "start-step" },
        { type: "text-delta", id: "t", text: "text" },
        { type: "finish" },
      ]),
    );

    const request = createRequest({ ...baseBody, streaming: true });
    const response = await chatCompletionHandler(request);

    await expect(response.text()).resolves.toBe("streamed text");
    expect(response.headers.get("content-type")).toBe(
      "text/plain; charset=utf-8",
    );
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.stream).toHaveBeenCalledWith({
      model: { adapter: "openai", id: "gpt-4.1" },
      connection: { secretKey: "encrypted-key" },
      messages: [{ role: "user", content: "Hello" }],
      // A client disconnect aborts the provider call.
      abortSignal: request.signal,
    });
  });

  it("returns the provider error when a stream fails before any text", async () => {
    mocks.stream.mockResolvedValue(
      createStreamResult([
        { type: "start" },
        { type: "start-step" },
        {
          type: "error",
          error: createProviderApiError("Invalid model name", 400),
        },
        { type: "finish-step" },
        { type: "finish" },
      ]),
    );

    const response = await chatCompletionHandler(
      createRequest({ ...baseBody, streaming: true }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "AI_APICallError",
      message: "Invalid model name",
    });
  });

  it("returns 502 with the provider message for an in-stream error payload", async () => {
    mocks.stream.mockResolvedValue(
      createStreamResult([
        { type: "start" },
        {
          type: "error",
          error: { type: "overloaded_error", message: "Overloaded" },
        },
        { type: "finish" },
      ]),
    );

    const response = await chatCompletionHandler(
      createRequest({ ...baseBody, streaming: true }),
    );

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({
      error: "BadGatewayError",
      message: "Overloaded",
    });
  });

  it("returns 502 when the SDK wraps an in-stream provider error", async () => {
    mocks.stream.mockResolvedValue(
      createStreamResult([
        { type: "start" },
        { type: "error", error: createStreamProviderError("Overloaded") },
        { type: "finish" },
      ]),
    );

    const response = await chatCompletionHandler(
      createRequest({ ...baseBody, streaming: true }),
    );

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({
      error: "BadGatewayError",
      message: "Overloaded",
    });
  });

  it("fails the response body when a stream errors after text", async () => {
    mocks.stream.mockResolvedValue(
      createStreamResult([
        { type: "start" },
        { type: "text-delta", id: "t", text: "partial " },
        {
          type: "error",
          error: createProviderApiError("Provider disconnected", 500),
        },
        { type: "finish" },
      ]),
    );

    const response = await chatCompletionHandler(
      createRequest({ ...baseBody, streaming: true }),
    );

    expect(response.status).toBe(200);
    await expect(response.text()).rejects.toThrow("Provider disconnected");
  });

  it("preserves terminal LLM configuration status codes", async () => {
    const error = new LLMValidationError({
      code: "invalid-request",
      message: "Unsupported provider options: unknown_parameter",
    });
    mocks.generate.mockRejectedValue(error);

    const response = await chatCompletionHandler(createRequest(baseBody));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "LLMValidationError",
      message: "Unsupported provider options: unknown_parameter",
    });
  });

  it("maps structured-output AI SDK failures to 400 instead of 500", async () => {
    mocks.createOutput.mockReturnValue({ kind: "object-output" });
    mocks.generate.mockRejectedValue(
      createAiSdkError(
        "AI_NoOutputGeneratedError",
        "The model did not generate output",
      ),
    );

    const response = await chatCompletionHandler(
      createRequest({
        ...baseBody,
        structuredOutputSchema: {
          type: "object",
          properties: { answer: { type: "number" } },
          required: ["answer"],
        },
      }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "AI_NoOutputGeneratedError",
      message: "The model did not generate output",
    });
  });

  it("maps a client-initiated LLM timeout to 504 instead of 500", async () => {
    mocks.generate.mockRejectedValue(
      new DOMException("The operation timed out", "TimeoutError"),
    );

    const timeoutSeconds = getClientInitiatedNonStreamingLlmTimeoutMs() / 1000;
    const response = await chatCompletionHandler(createRequest(baseBody));

    expect(response.status).toBe(504);
    await expect(response.json()).resolves.toEqual({
      error: "TimeoutError",
      message: `The model did not respond within ${timeoutSeconds} seconds. Try enabling streaming or shortening the prompt.`,
    });
  });

  it("does not recommend streaming when a tools timeout cannot stream", async () => {
    mocks.createToolSet.mockReturnValue({
      lookup: { description: "Look up a value" },
    });
    mocks.generate.mockRejectedValue(
      new DOMException("The operation timed out", "TimeoutError"),
    );

    const timeoutSeconds = getClientInitiatedNonStreamingLlmTimeoutMs() / 1000;
    const response = await chatCompletionHandler(
      createRequest({
        ...baseBody,
        tools: [
          {
            name: "lookup",
            description: "Look up a value",
            parameters: {
              type: "object",
              properties: { key: { type: "string" } },
              required: ["key"],
            },
          },
        ],
      }),
    );

    expect(response.status).toBe(504);
    await expect(response.json()).resolves.toEqual({
      error: "TimeoutError",
      message: `The model did not respond within ${timeoutSeconds} seconds.`,
    });
  });

  it("preserves upstream provider 5xx status codes", async () => {
    mocks.generate.mockRejectedValue(
      createProviderApiError("Provider unavailable", 500),
    );

    const response = await chatCompletionHandler(createRequest(baseBody));

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: "AI_APICallError",
      message: "Provider unavailable",
    });
  });
});
