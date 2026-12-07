import { EventType } from "@ag-ui/core";
import { MastraAgent } from "@ag-ui/mastra";
import { Agent } from "@mastra/core/agent";
import type { MastraModelConfig } from "@mastra/core/llm";
import { describe, expect, it } from "vitest";

import {
  IN_APP_AGENT_PAGE_URL_TOOL_NAME,
  type AgUiEvent,
} from "@langfuse/shared/in-app-agent";
import {
  EnsureFinalResponseProcessor,
  MAX_EMPTY_FINAL_TEXT_RETRIES,
  RequireVisibleFinalAnswerProcessor,
  patchMastraToolErrors,
  type FinalResponseState,
} from "./agent";
import { createPageUrlTool } from "./tools";

type FakeV3Model = Extract<MastraModelConfig, { specificationVersion: "v3" }>;
type CallOptions = Parameters<FakeV3Model["doStream"]>[0];

type ScriptedStep =
  | {
      kind: "reasoningOnlyStop";
      reasoning: string;
    }
  | {
      kind: "textStop";
      text: string;
    }
  | {
      kind: "toolCall";
      toolCallId: string;
      toolName: string;
      input: Record<string, unknown>;
    };

const zeroUsage = {
  inputTokens: {
    total: 10,
    noCache: 10,
    cacheRead: 0,
    cacheWrite: 0,
  },
  outputTokens: { total: 5, text: 0, reasoning: 5 },
};

function createScriptedModel(steps: ScriptedStep[]) {
  const calls: CallOptions[] = [];
  let index = 0;

  const respond = async (options: CallOptions) => {
    calls.push(options);
    const step = steps[index++] ?? { kind: "textStop", text: "Fallback" };

    return {
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "stream-start", warnings: [] });

          if (step.kind === "reasoningOnlyStop") {
            controller.enqueue({ type: "reasoning-start", id: "r-1" });
            controller.enqueue({
              type: "reasoning-delta",
              id: "r-1",
              delta: step.reasoning,
            });
            controller.enqueue({ type: "reasoning-end", id: "r-1" });
            controller.enqueue({
              type: "finish",
              finishReason: { unified: "stop", raw: "end_turn" },
              usage: zeroUsage,
            });
          } else if (step.kind === "textStop") {
            controller.enqueue({ type: "text-start", id: "t-1" });
            controller.enqueue({
              type: "text-delta",
              id: "t-1",
              delta: step.text,
            });
            controller.enqueue({ type: "text-end", id: "t-1" });
            controller.enqueue({
              type: "finish",
              finishReason: { unified: "stop", raw: "end_turn" },
              usage: zeroUsage,
            });
          } else {
            controller.enqueue({
              type: "tool-call",
              toolCallId: step.toolCallId,
              toolName: step.toolName,
              input: JSON.stringify(step.input),
            });
            controller.enqueue({
              type: "finish",
              finishReason: { unified: "tool-calls", raw: "tool_use" },
              usage: zeroUsage,
            });
          }

          controller.close();
        },
      }),
    };
  };

  const model = {
    specificationVersion: "v3",
    provider: "openai.responses",
    modelId: "test-model",
    supportedUrls: {},
    doGenerate: respond,
    doStream: respond,
  } satisfies FakeV3Model;

  return { model, calls };
}

async function runStreamThroughAgUi(steps: ScriptedStep[]) {
  const { model, calls } = createScriptedModel(steps);
  const finalResponseState: FinalResponseState = {
    hasVisibleText: false,
    emptyFinalTextRetried: false,
    emptyFinalTextRescued: false,
    lastToolName: undefined,
    retryNextStepWithoutTools: false,
  };

  const agent = new Agent({
    id: "empty-final-response-test",
    name: "empty-final-response-test",
    instructions: "You are a helpful assistant.",
    model,
    tools: {
      [IN_APP_AGENT_PAGE_URL_TOOL_NAME]: createPageUrlTool({
        projectId: "project-1",
        isV4Enabled: true,
      }),
    },
    inputProcessors: [new EnsureFinalResponseProcessor(10, finalResponseState)],
    outputProcessors: [
      new RequireVisibleFinalAnswerProcessor(10, finalResponseState),
    ],
    defaultOptions: {
      maxSteps: 10,
      maxProcessorRetries: MAX_EMPTY_FINAL_TEXT_RETRIES,
    },
  });

  const adapter = new MastraAgent({
    agentId: agent.id,
    agent: agent as unknown as ConstructorParameters<
      typeof MastraAgent
    >[0]["agent"],
  });
  patchMastraToolErrors(adapter);

  const events: AgUiEvent[] = [];
  await new Promise<void>((resolve, reject) => {
    adapter
      .run({
        threadId: "thread-1",
        runId: "run-1",
        messages: [
          {
            id: "msg-1",
            role: "user",
            content: "Where are my traces?",
          },
        ],
        tools: [],
        context: [],
        state: {},
        forwardedProps: {},
      })
      .subscribe({
        next: (event) => {
          events.push(event as AgUiEvent);
        },
        error: reject,
        complete: resolve,
      });
  });

  const visibleText = events
    .filter(
      (event): event is Extract<AgUiEvent, { delta: string }> =>
        (event.type === EventType.TEXT_MESSAGE_CONTENT ||
          event.type === EventType.TEXT_MESSAGE_CHUNK) &&
        typeof (event as { delta?: unknown }).delta === "string",
    )
    .map((event) => event.delta)
    .join("");

  return { events, calls, finalResponseState, visibleText };
}

describe("empty final response guard through Mastra + @ag-ui/mastra", () => {
  it("retries once on reasoning-only stop without tools and rescues visible text cleanly", async () => {
    const { events, calls, finalResponseState, visibleText } =
      await runStreamThroughAgUi([
        { kind: "reasoningOnlyStop", reasoning: "Thinking about traces..." },
        {
          kind: "textStop",
          text: "Open [Traces](/project/project-1/traces) to view them.",
        },
      ]);

    expect(calls).toHaveLength(2);
    // No prior tool history in prompt, so retry strips active tools.
    expect(calls[1]?.tools ?? []).toEqual([]);
    expect(finalResponseState.emptyFinalTextRetried).toBe(true);
    expect(finalResponseState.emptyFinalTextRescued).toBe(true);
    expect(finalResponseState.hasVisibleText).toBe(true);
    expect(visibleText).toBe(
      "Open [Traces](/project/project-1/traces) to view them.",
    );
    expect(events.some((event) => event.type === EventType.RUN_ERROR)).toBe(
      false,
    );
    expect(events.some((event) => event.type === EventType.RUN_FINISHED)).toBe(
      true,
    );
  });

  it("keeps tool definitions on retry when tool history exists for provider compatibility", async () => {
    const { events, calls, finalResponseState, visibleText } =
      await runStreamThroughAgUi([
        {
          kind: "toolCall",
          toolCallId: "tc-1",
          toolName: IN_APP_AGENT_PAGE_URL_TOOL_NAME,
          input: {
            label: "Open traces",
            destination: "traces",
            params: {},
          },
        },
        {
          kind: "reasoningOnlyStop",
          reasoning: "Got the URL, done!",
        },
        {
          kind: "textStop",
          text: "Here is the link: [Open traces](/project/project-1/traces).",
        },
      ]);

    expect(calls).toHaveLength(3);
    // Tool history exists in prompt: keep tool definitions so Bedrock/Anthropic
    // do not reject toolUse/toolResult blocks with a 400.
    expect(calls[2]?.tools?.length).toBeGreaterThan(0);
    expect(finalResponseState.lastToolName).toBe(
      IN_APP_AGENT_PAGE_URL_TOOL_NAME,
    );
    expect(finalResponseState.emptyFinalTextRetried).toBe(true);
    expect(finalResponseState.emptyFinalTextRescued).toBe(true);
    expect(visibleText).toBe(
      "Here is the link: [Open traces](/project/project-1/traces).",
    );
    expect(events.some((event) => event.type === EventType.RUN_ERROR)).toBe(
      false,
    );
  });

  it("bounds retries to 1 and never leaks internal retry instructions when retry is still empty", async () => {
    const { events, calls, finalResponseState, visibleText } =
      await runStreamThroughAgUi([
        { kind: "reasoningOnlyStop", reasoning: "First reasoning only" },
        { kind: "reasoningOnlyStop", reasoning: "Second reasoning only" },
      ]);

    expect(calls).toHaveLength(2);
    expect(finalResponseState.emptyFinalTextRetried).toBe(true);
    expect(finalResponseState.emptyFinalTextRescued).toBe(false);
    expect(finalResponseState.hasVisibleText).toBe(false);
    expect(visibleText).toBe("");
    expect(events.some((event) => event.type === EventType.RUN_ERROR)).toBe(
      false,
    );
    expect(events.some((event) => event.type === EventType.RUN_FINISHED)).toBe(
      true,
    );
  });
});
