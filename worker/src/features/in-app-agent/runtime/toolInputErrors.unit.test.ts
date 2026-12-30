import { Agent } from "@mastra/core/agent";
import { createTool } from "@mastra/core/tools";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { InAppAgentLanguageModel } from "./model";
import {
  createToolInputRetry,
  TOOL_INPUT_PROCESSOR_RETRIES,
} from "./toolInputErrors";

type Part =
  ReturnType<
    ReturnType<typeof createToolInputRetry>["createStreamGuard"]
  >["readable"] extends ReadableStream<infer T>
    ? T
    : never;

const finish = {
  type: "finish",
  finishReason: { unified: "length", raw: "max_tokens" },
  usage: {
    inputTokens: {
      total: 1,
      noCache: undefined,
      cacheRead: undefined,
      cacheWrite: undefined,
    },
    outputTokens: { total: 10, text: undefined, reasoning: undefined },
  },
} satisfies Part;
const stop = {
  ...finish,
  finishReason: { unified: "stop", raw: "stop" },
} satisfies Part;

const call = {
  type: "tool-call",
  toolCallId: "call-1",
  toolName: "createDataset",
  input: "{}",
} satisfies Part;

async function runAgent(...responses: Part[][]) {
  const execute = vi.fn(async (_input: { name?: string }) => "created");
  const retry = createToolInputRetry();
  const doStream = vi.fn<InAppAgentLanguageModel["doStream"]>();
  for (const parts of responses) {
    doStream.mockImplementationOnce(async () => ({
      stream: new ReadableStream<Part>({
        start(controller) {
          for (const part of parts) controller.enqueue(part);
          controller.close();
        },
      }).pipeThrough(retry.createStreamGuard()),
    }));
  }
  const agent = new Agent({
    id: "tool-input-test",
    name: "Tool input test",
    instructions: "Create a dataset.",
    outputProcessors: [retry.processor],
    maxProcessorRetries: TOOL_INPUT_PROCESSOR_RETRIES,
    model: {
      specificationVersion: "v3",
      provider: "test",
      modelId: "test",
      supportedUrls: {},
      doGenerate: vi.fn(),
      doStream,
    },
    tools: {
      [call.toolName]: createTool({
        id: call.toolName,
        description: "Create a dataset.",
        inputSchema: z.object({ name: z.string().optional() }),
        execute,
      }),
    },
  });
  const result = await agent.stream("Create a dataset.", {
    maxSteps: 3,
  });
  const chunks = await Array.fromAsync(result.fullStream);
  return { chunks, doStream, execute };
}

describe("tool input retry", () => {
  it.each([
    { input: undefined, outcome: finish, guidance: "cut off" },
    { input: '{"name":"', outcome: finish, guidance: "cut off" },
    { input: "", outcome: finish, guidance: "cut off" },
    { input: '{"name":"', outcome: stop, guidance: "invalid JSON" },
  ])("retries a failed step with $guidance feedback", async (scenario) => {
    const parts: Part[] = [
      { ...call, toolCallId: "sibling", input: '{"name":"discarded"}' },
      {
        type: "tool-input-start",
        id: call.toolCallId,
        toolName: call.toolName,
      },
      { type: "tool-input-delta", id: call.toolCallId, delta: '{"name":"' },
    ];
    if (scenario.input !== undefined) {
      parts.push({ ...call, input: scenario.input });
    }

    const { chunks, doStream, execute } = await runAgent(
      [...parts, scenario.outcome],
      [{ ...call, toolCallId: "retry", input: '{"name":"small"}' }, stop],
      [stop],
    );

    expect(JSON.stringify(doStream.mock.calls[1]?.[0].prompt)).toContain(
      scenario.guidance,
    );
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[0]).toEqual({ name: "small" });
    expect(
      chunks.flatMap((chunk) =>
        chunk.type === "tool-call" ? [chunk.payload.toolCallId] : [],
      ),
    ).toEqual(["retry"]);
  });

  it.each(["{}", "", " \t "])("executes empty arguments %j", async (input) => {
    const { execute } = await runAgent([{ ...call, input }, stop], [stop]);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[0]).toEqual({});
  });

  it("returns an explanation if the arguments are still truncated", async () => {
    const truncated = [{ ...call, input: '{"name":"' }, finish];
    const { chunks, doStream, execute } = await runAgent(truncated, truncated, [
      stop,
    ]);
    expect(doStream).toHaveBeenCalledTimes(2);
    expect(execute).not.toHaveBeenCalled();
    expect(chunks.find((chunk) => chunk.type === "finish")).toMatchObject({
      payload: expect.objectContaining({
        output: expect.objectContaining({
          steps: expect.arrayContaining([
            expect.objectContaining({
              tripwire: expect.objectContaining({
                reason: expect.stringContaining(
                  "couldn't complete the tool call",
                ),
              }),
            }),
          ]),
        }),
      }),
    });
  });

  it("retries a later step after an earlier retry succeeds", async () => {
    const truncated = [{ ...call, input: '{"name":"' }, finish];
    const { doStream, execute } = await runAgent(
      truncated,
      [call, stop],
      truncated,
      [{ ...call, toolCallId: "second", input: '{"name":"second"}' }, stop],
      [stop],
    );
    expect(JSON.stringify(doStream.mock.calls[3]?.[0].prompt)).toContain(
      "cut off",
    );
    expect(execute.mock.calls.map(([input]) => input)).toEqual([
      {},
      { name: "second" },
    ]);
  });

  it.each(["", " \t "])(
    "retries blank arguments %j at the output limit without executing",
    async (input) => {
      const { doStream, execute } = await runAgent(
        [{ ...call, input }, finish],
        [stop],
      );
      expect(JSON.stringify(doStream.mock.calls[1]?.[0].prompt)).toContain(
        "cut off",
      );
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it("accepts explicit empty JSON at the output limit", async () => {
    const { execute } = await runAgent([call, finish], [stop]);
    expect(execute).toHaveBeenCalledExactlyOnceWith({}, expect.anything());
  });

  it("only streams the successful attempt's text and reasoning", async () => {
    function draft(delta: string): Part[] {
      return [
        { type: "text-start", id: "text" },
        { type: "text-delta", id: "text", delta },
        { type: "text-end", id: "text" },
        { type: "reasoning-start", id: "reasoning" },
        { type: "reasoning-delta", id: "reasoning", delta },
        { type: "reasoning-end", id: "reasoning" },
      ];
    }
    const { chunks } = await runAgent(
      [...draft("discarded draft"), { ...call, input: '{"name":"' }, finish],
      [...draft("successful draft"), stop],
    );
    const output = JSON.stringify(chunks);
    expect(output).not.toContain("discarded draft");
    expect(output).toContain("successful draft");
  });

  it("replays provider-executed tool parts in the order the model emitted them", async () => {
    function reasoning(id: string): Part[] {
      return [
        { type: "reasoning-start", id },
        { type: "reasoning-delta", id, delta: `${id} thoughts` },
        { type: "reasoning-end", id },
      ];
    }
    const { doStream } = await runAgent(
      [
        ...reasoning("before-search"),
        {
          type: "tool-call",
          toolCallId: "search",
          toolName: "toolSearch",
          input: '{"query":"datasets"}',
          providerExecuted: true,
        },
        {
          type: "tool-result",
          toolCallId: "search",
          toolName: "toolSearch",
          result: [{ type: "tool_reference", toolName: call.toolName }],
        },
        ...reasoning("after-search"),
        call,
        stop,
      ],
      [stop],
    );

    const replayed = doStream.mock.calls[1]?.[0].prompt.flatMap((message) =>
      message.role === "assistant"
        ? message.content.map((part) =>
            part.type === "reasoning" ? part.text : part.type,
          )
        : [],
    );
    expect(replayed).toEqual([
      "before-search thoughts",
      "tool-call",
      "tool-result",
      "after-search thoughts",
      "tool-call",
    ]);
  });

  it.each(["error", "content-filter"] as const)(
    "does not execute local calls on a %s finish",
    async (unified) => {
      const { execute, doStream } = await runAgent([
        call,
        { ...stop, finishReason: { unified, raw: unified } },
      ]);
      expect(execute).not.toHaveBeenCalled();
      expect(doStream).toHaveBeenCalledTimes(1);
    },
  );

  it("reports a stream that closes without a finish event", async () => {
    const { chunks, execute } = await runAgent([call]);
    expect(execute).not.toHaveBeenCalled();
    expect(chunks.some((chunk) => chunk.type === "error")).toBe(true);
  });
});
