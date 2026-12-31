import { EventType } from "@ag-ui/core";
import { MastraAgent } from "@ag-ui/mastra";
import { Agent } from "@mastra/core/agent";
import type { MastraModelConfig } from "@mastra/core/llm";
import { createTool } from "@mastra/core/tools";
import { expect, it } from "vitest";
import { z } from "zod";

import type { AgUiEvent } from "@langfuse/shared/in-app-agent";
import {
  createInAppAgentToolPolicy,
  withInAppAgentToolApproval,
} from "@langfuse/shared/in-app-agent/server/mcpPolicy";
import { IN_APP_AGENT_TOOL_CALL_CONCURRENCY } from "@langfuse/shared/in-app-agent/server/tunables";
import { normalizeMastraEvent, toMastraRunInput } from "./mastraAdapter";

type ScriptedModel = Extract<MastraModelConfig, { specificationVersion: "v3" }>;

type ToolCall = { id: string; toolName: string; durationMs: number };

// Calls every tool in the first step, then stops on the next one.
function createScriptedModel(calls: ToolCall[]) {
  let step = 0;
  const respond = async () => {
    const isFirstStep = step++ === 0;

    return {
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "stream-start", warnings: [] });
          for (const { id, toolName, durationMs } of isFirstStep ? calls : []) {
            controller.enqueue({
              type: "tool-call",
              toolCallId: id,
              toolName,
              input: JSON.stringify({ id, durationMs }),
            });
          }
          controller.enqueue({
            type: "finish",
            finishReason: isFirstStep
              ? { unified: "tool-calls", raw: "tool_calls" }
              : { unified: "stop", raw: "stop" },
            usage: {
              inputTokens: {
                total: 0,
                noCache: 0,
                cacheRead: 0,
                cacheWrite: 0,
              },
              outputTokens: { total: 0, text: 0, reasoning: 0 },
            },
          });
          controller.close();
        },
      }),
    };
  };

  return {
    specificationVersion: "v3",
    provider: "openai.responses",
    modelId: "gpt-4.1",
    supportedUrls: {},
    doGenerate: respond,
    doStream: respond,
  } satisfies ScriptedModel;
}

async function runStep(calls: ToolCall[]) {
  let running = 0;
  let maxRunning = 0;
  const createTimedTool = (id: string) =>
    createTool({
      id,
      description: id,
      inputSchema: z.object({ id: z.string(), durationMs: z.number() }),
      execute: async (input) => {
        maxRunning = Math.max(maxRunning, ++running);
        await new Promise((resolve) => setTimeout(resolve, input.durationMs));
        running--;
        return { answeredCall: input.id };
      },
    });
  const agent = new Agent({
    id: "parallel-tool-calls",
    name: "parallel-tool-calls",
    instructions: "test",
    model: createScriptedModel(calls),
    tools: withInAppAgentToolApproval(
      {
        langfuse_listObservations: createTimedTool("langfuse_listObservations"),
        langfuse_createTextPrompt: createTimedTool("langfuse_createTextPrompt"),
        langfuse_createScoreConfig: createTimedTool(
          "langfuse_createScoreConfig",
        ),
      },
      createInAppAgentToolPolicy({
        userAccess: { projectRole: "OWNER" },
        alwaysAllowedTools: ["langfuse_createTextPrompt"],
      }),
    ),
    defaultOptions: { toolCallConcurrency: IN_APP_AGENT_TOOL_CALL_CONCURRENCY },
  });
  const adapter = new MastraAgent({ agent, resourceId: "conversation-1" });
  const events: AgUiEvent[] = [];
  await new Promise<void>((resolve, reject) => {
    adapter
      .run(
        toMastraRunInput({
          threadId: "conversation-1",
          runId: "run-1",
          messages: [{ id: "user-1", role: "user", content: "hello" }],
          tools: [],
          context: [],
          state: {},
          forwardedProps: {},
        }),
      )
      .subscribe({
        next: (event) => events.push(...normalizeMastraEvent(event, {})),
        complete: resolve,
        error: reject,
      });
  });

  return {
    maxRunning,
    answers: events
      .filter((event) => event.type === EventType.TOOL_CALL_RESULT)
      .map((event) => [
        event.toolCallId,
        JSON.parse(String(event.content)).answeredCall,
      ]),
  };
}

it("runs a step's read-only calls together and matches each result to its call", async () => {
  const { maxRunning, answers } = await runStep([
    { id: "slow", toolName: "langfuse_listObservations", durationMs: 60 },
    { id: "medium", toolName: "langfuse_listObservations", durationMs: 40 },
    { id: "fast", toolName: "langfuse_listObservations", durationMs: 20 },
  ]);

  expect(maxRunning).toBe(3);
  expect(Object.fromEntries(answers)).toEqual({
    slow: "slow",
    medium: "medium",
    fast: "fast",
  });
});

it("never overlaps a write that runs without approval with another call", async () => {
  const { maxRunning, answers } = await runStep([
    { id: "read-1", toolName: "langfuse_listObservations", durationMs: 20 },
    { id: "write", toolName: "langfuse_createTextPrompt", durationMs: 20 },
    { id: "read-2", toolName: "langfuse_listObservations", durationMs: 20 },
  ]);

  expect(maxRunning).toBe(1);
  expect(answers.map(([toolCallId]) => toolCallId)).toEqual([
    "read-1",
    "write",
    "read-2",
  ]);
});
