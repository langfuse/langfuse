import { Agent } from "@mastra/core/agent";
import { createTool } from "@mastra/core/tools";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createFinalAnswerReprompt } from "./finalAnswerReprompt";

type StreamPart = Record<string, unknown>;
type ModelCall = {
  prompt: { role: string; content: unknown }[];
  tools?: { name: string }[];
  toolChoice?: { type: string };
};

const finish = (unified: string, raw: string): StreamPart => ({
  type: "finish",
  usage: {
    inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 2, text: 2, reasoning: 0 },
  },
  finishReason: { unified, raw },
});

const lookupCall: StreamPart = {
  type: "tool-call",
  toolCallId: "call-1",
  toolName: "lookup",
  input: JSON.stringify({ q: "q" }),
};

async function runTurn(
  script: (callIndex: number) => StreamPart[],
  { disableTools = true } = {},
) {
  const calls: ModelCall[] = [];
  const model = {
    specificationVersion: "v3",
    provider: "anthropic.messages",
    modelId: "claude-test",
    supportedUrls: {},
    doGenerate: async () => {
      throw new Error("not used");
    },
    doStream: async (options: ModelCall) => {
      const parts = [
        { type: "stream-start", warnings: [] },
        script(calls.length),
      ].flat();
      calls.push(options);
      return {
        stream: new ReadableStream({
          start(controller) {
            parts.forEach((part) => controller.enqueue(part));
            controller.close();
          },
        }),
      };
    },
  };
  const reprompt = createFinalAnswerReprompt({ disableTools });
  const agent = new Agent({
    id: "final-answer-reprompt-test",
    name: "test",
    instructions: "You are a test agent.",
    model: model as never,
    tools: {
      lookup: createTool({
        id: "lookup",
        description: "lookup",
        inputSchema: z.object({ q: z.string() }),
        execute: async () => ({ value: 42 }),
      }),
    },
    inputProcessors: [reprompt.processor],
  });
  const output = await agent.stream("question", {
    maxSteps: 20,
    onIterationComplete: reprompt.onIterationComplete,
  });
  for await (const _chunk of output.fullStream) {
    // drain
  }
  return { calls, text: await output.text };
}

describe("createFinalAnswerReprompt", () => {
  it("re-prompts once with tools off when the final step has only reasoning", async () => {
    const { calls } = await runTurn((callIndex) =>
      callIndex === 0
        ? [lookupCall, finish("tool-calls", "tool_use")]
        : callIndex === 1
          ? [
              { type: "reasoning-start", id: "r1" },
              { type: "reasoning-delta", id: "r1", delta: "The answer is 42." },
              { type: "reasoning-end", id: "r1" },
              finish("stop", "end_turn"),
            ]
          : [finish("stop", "end_turn")],
    );

    expect(calls).toHaveLength(3);
    expect(calls[1].toolChoice).toEqual({ type: "auto" });
    expect(calls[2].toolChoice).toEqual({ type: "none" });
    expect(JSON.stringify(calls[2].prompt.at(-1))).toContain(
      "Write your final reply to the user now.",
    );
  });

  it("keeps tools on the re-prompt when the provider cannot honour toolChoice none", async () => {
    const { calls } = await runTurn(
      (callIndex) =>
        callIndex === 0
          ? [lookupCall, finish("tool-calls", "tool_use")]
          : [finish("stop", "end_turn")],
      { disableTools: false },
    );

    expect(calls).toHaveLength(3);
    expect(calls[2].toolChoice).toEqual({ type: "auto" });
    expect(calls[2].tools?.map((tool) => tool.name)).toContain("lookup");
    expect(JSON.stringify(calls[2].prompt.at(-1))).toContain(
      "Write your final reply to the user now.",
    );
  });

  it("resends a pause_turn step with tools, then still re-prompts an empty reply", async () => {
    const { calls, text } = await runTurn((callIndex) =>
      callIndex === 0
        ? [
            {
              type: "tool-call",
              toolCallId: "search-1",
              toolName: "toolSearch",
              input: JSON.stringify({ query: "scores" }),
              providerExecuted: true,
            },
            {
              type: "tool-result",
              toolCallId: "search-1",
              toolName: "toolSearch",
              result: { tools: ["lookup"] },
              providerExecuted: true,
            },
            finish("stop", "pause_turn"),
          ]
        : callIndex === 1
          ? [finish("stop", "end_turn")]
          : [
              { type: "text-start", id: "t1" },
              { type: "text-delta", id: "t1", delta: "The answer is 42." },
              { type: "text-end", id: "t1" },
              finish("stop", "end_turn"),
            ],
    );

    expect(calls).toHaveLength(3);
    expect(calls[1].toolChoice).toEqual({ type: "auto" });
    expect(calls[1].prompt.at(-1)?.role).toBe("assistant");
    expect(calls[2].toolChoice).toEqual({ type: "none" });
    expect(text).toBe("The answer is 42.");
  });
});
