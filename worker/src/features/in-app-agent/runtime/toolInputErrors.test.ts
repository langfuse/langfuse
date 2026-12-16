import { Agent } from "@mastra/core/agent";
import { createTool } from "@mastra/core/tools";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { InAppAgentLanguageModel } from "./model";
import { createToolInputRetry } from "./toolInputErrors";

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
    maxProcessorRetries: 1,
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
    { input: "{}", outcome: finish, guidance: "cut off" },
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

  it("executes a legitimate empty object", async () => {
    const { execute } = await runAgent([call, stop], [stop]);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[0]).toEqual({});
  });

  it("stops after one retry if the arguments are still truncated", async () => {
    const truncated = [{ ...call, input: '{"name":"' }, finish];
    const { doStream, execute } = await runAgent(truncated, truncated, [stop]);
    expect(doStream).toHaveBeenCalledTimes(2);
    expect(execute).not.toHaveBeenCalled();
  });
});
