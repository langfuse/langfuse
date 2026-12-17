import React from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatMessageRole, ChatMessageType, LLMAdapter } from "@langfuse/shared";

import { PlaygroundProvider, usePlaygroundContext } from "./PlaygroundProvider";

const { mockCapture } = vi.hoisted(() => ({
  mockCapture: vi.fn(),
}));

vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => mockCapture,
}));

vi.mock("@/src/hooks/useProjectIdFromURL", () => ({
  default: () => "project-1",
}));

vi.mock(
  "@/src/components/ChatMessages/messageSearch/MessageSearchProvider",
  () => ({
    useSyncMessageSearchMessages: vi.fn(),
  }),
);

vi.mock("../hooks/usePlaygroundCache", () => ({
  default: () => ({
    playgroundCache: null,
    setPlaygroundCache: vi.fn(),
  }),
}));

vi.mock("../hooks/useModelParams", () => ({
  useModelParams: () => ({
    modelParams: {
      provider: { value: "openai", enabled: true },
      adapter: { value: LLMAdapter.OpenAI, enabled: true },
      model: { value: "gpt-4.1", enabled: true },
      temperature: { value: 0, enabled: false },
      maxTemperature: { value: 2, enabled: false },
      max_tokens: { value: 4096, enabled: false },
      top_p: { value: 1, enabled: false },
      maxReasoningTokens: { value: 0, enabled: false },
      providerOptions: { value: {}, enabled: false },
    },
    setModelParams: vi.fn(),
    availableProviders: ["openai"],
    availableModels: ["gpt-4.1"],
    updateModelParamValue: vi.fn(),
    setModelParamEnabled: vi.fn(),
    providerModelCombinations: ["openai: gpt-4.1"],
  }),
}));

const createWrapper = (windowId: string) => {
  const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <PlaygroundProvider windowId={windowId}>{children}</PlaygroundProvider>
  );
  return Wrapper;
};

describe("PlaygroundProvider inline run errors", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("stores provider errors per window and clears them on retry", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ message: "Incorrect API key provided" }),
          {
            status: 401,
            headers: { "Content-Type": "application/json" },
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ content: "Hello back" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    globalThis.fetch = fetchMock;

    const { result: windowA } = renderHook(() => usePlaygroundContext(), {
      wrapper: createWrapper("window-a"),
    });
    const { result: windowB } = renderHook(() => usePlaygroundContext(), {
      wrapper: createWrapper("window-b"),
    });

    expect(windowA.current.hasContent).toBe(false);

    act(() => {
      windowA.current.setMessages([
        {
          id: "msg-1",
          type: ChatMessageType.User,
          role: ChatMessageRole.User,
          content: "Say hello",
        },
      ]);
    });

    expect(windowA.current.hasContent).toBe(true);
    expect(windowB.current.hasContent).toBe(false);

    await act(async () => {
      await windowA.current.handleSubmit(false);
    });

    expect(windowA.current.outputError).toBe("Incorrect API key provided");
    expect(windowB.current.outputError).toBeNull();
    expect(mockCapture).toHaveBeenCalledTimes(1);
    expect(mockCapture).toHaveBeenCalledWith("playground:run_failed", {
      errorOrigin: "backend",
      errorCategory: "permission",
      httpStatus: 401,
      modelAdapter: LLMAdapter.OpenAI,
      isStreaming: false,
      toolCount: 0,
      isStructuredOutput: false,
    });

    await act(async () => {
      await windowA.current.handleSubmit(false);
    });

    expect(windowA.current.outputError).toBeNull();
    expect(windowA.current.output).toBe("Hello back");
  });

  it("shows an inline error when a streamed run finishes with an empty body", async () => {
    const encoder = new TextEncoder();
    const createStreamResponse = (chunks: string[]) =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (const chunk of chunks) {
              controller.enqueue(encoder.encode(chunk));
            }
            controller.close();
          },
        }),
        {
          status: 200,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        },
      );

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(createStreamResponse([]))
      .mockResolvedValueOnce(createStreamResponse(["Streamed ", "reply"]));
    globalThis.fetch = fetchMock;

    const { result } = renderHook(() => usePlaygroundContext(), {
      wrapper: createWrapper("window-stream"),
    });

    act(() => {
      result.current.setMessages([
        {
          id: "msg-1",
          type: ChatMessageType.User,
          role: ChatMessageRole.User,
          content: "Say hello",
        },
      ]);
    });

    await act(async () => {
      await result.current.handleSubmit(true);
    });

    expect(result.current.outputError).toBe(
      "The model returned no output. Check the model settings, API key, or token limit, then retry.",
    );
    expect(mockCapture).toHaveBeenCalledTimes(1);
    expect(mockCapture).toHaveBeenCalledWith("playground:run_failed", {
      errorOrigin: "backend",
      errorCategory: "empty_stream",
      modelAdapter: LLMAdapter.OpenAI,
      isStreaming: true,
      toolCount: 0,
      isStructuredOutput: false,
    });

    await act(async () => {
      await result.current.handleSubmit(true);
    });

    expect(result.current.outputError).toBeNull();
    expect(result.current.output).toBe("Streamed reply");
  });
});
