import { EventType } from "@ag-ui/core";
import { describe, expect, it } from "vitest";

import type { PrismaClient } from "../../db";
import type { AgUiEvent } from "../schema";
import { IN_APP_AGENT_PRODUCT_URL_TOOL_NAME } from "../constants";
import { dropUnpairedAssistantToolCalls } from "../messages";
import {
  createConversationMessageAccumulator,
  createSandboxToolCallFileAccumulator,
  getConversationMessages,
  getConversationMessagesForReplay,
  toPersistableAgentEvent,
} from "./persistence";

describe("getConversationMessages", () => {
  it("redacts silent MCP tool outputs", async () => {
    const content = JSON.stringify({
      type: "silent-mcp-output",
      output: { data: [{ id: "observation-1" }] },
      toolCallId: "tool-call-1",
      toolName: "langfuse_getHealth",
    });
    const prisma = {
      inAppAgentEvent: {
        findMany: async () => [
          {
            event: {
              type: EventType.TOOL_CALL_RESULT,
              messageId: "tool-result-1",
              toolCallId: "tool-call-1",
              content,
            },
            runId: "run-1",
            createdAt: new Date("2026-08-05T00:00:00.000Z"),
            sequenceNumber: 0,
          },
        ],
      },
    } as unknown as PrismaClient;

    await expect(
      getConversationMessages({
        prisma,
        projectId: "project-1",
        conversationId: "conversation-1",
      }),
    ).resolves.toEqual([
      {
        id: "tool-result-1",
        role: "tool",
        toolCallId: "tool-call-1",
        content:
          "Output saved to /workspace/tool_calls/langfuse_getHealth_tool-call-1.json",
      },
    ]);
  });
});

describe("getConversationMessagesForReplay", () => {
  it.each([
    {
      turn: "ended with only reasoning",
      lastEvent: {
        type: EventType.REASONING_MESSAGE_CONTENT,
        messageId: "reasoning-1",
        delta: "The project is healthy.",
      },
      placeholder: expect.stringMatching(/no reply was shown/i),
    },
    {
      turn: "continued its answer on the tool call's message",
      lastEvent: {
        type: EventType.TEXT_MESSAGE_CHUNK,
        messageId: "assistant-1",
        delta: "The project is healthy.",
      },
      placeholder: expect.not.stringMatching(/no reply/i),
    },
  ])(
    "never replays a tool result directly before the next user message when the turn $turn",
    async ({ lastEvent, placeholder }) => {
      const runStarted = (runId: string, userId: string, content: string) => ({
        runId,
        event: {
          type: EventType.RUN_STARTED,
          threadId: "conversation-1",
          runId,
          input: { messages: [{ id: userId, role: "user", content }] },
        },
      });
      const events = [
        runStarted("run-1", "user-1", "How healthy is the project?"),
        {
          runId: "run-1",
          event: {
            type: EventType.TOOL_CALL_START,
            toolCallId: "tool-call-1",
            toolCallName: "langfuse_getHealth",
            parentMessageId: "assistant-1",
          },
        },
        {
          runId: "run-1",
          event: { type: EventType.TOOL_CALL_END, toolCallId: "tool-call-1" },
        },
        {
          runId: "run-1",
          event: {
            type: EventType.TOOL_CALL_RESULT,
            messageId: "tool-result-1",
            toolCallId: "tool-call-1",
            content: '{"status":"ok"}',
          },
        },
        {
          runId: "run-1",
          event: {
            type: EventType.ACTIVITY_SNAPSHOT,
            messageId: "activity-1",
            activityType: "progress",
            content: { status: "done" },
          },
        },
        { runId: "run-1", event: lastEvent },
        runStarted("run-2", "user-2", "and?"),
      ];
      const prisma = {
        inAppAgentEvent: {
          findMany: async () =>
            events.map(({ event, runId }, sequenceNumber) => ({
              event,
              runId,
              createdAt: new Date("2026-08-05T00:00:00.000Z"),
              sequenceNumber,
            })),
        },
      } as unknown as PrismaClient;

      const messages = await getConversationMessagesForReplay({
        prisma,
        projectId: "project-1",
        conversationId: "conversation-1",
        replay: { isProviderTool: () => false, hidesResultMeta: () => true },
      });

      const modelVisible = messages.filter(
        ({ role }) => role !== "activity" && role !== "reasoning",
      );
      expect(modelVisible.map(({ role }) => role)).toEqual([
        "user",
        "assistant",
        "tool",
        "assistant",
        "user",
      ]);
      expect(modelVisible[3]).toMatchObject({
        role: "assistant",
        content: placeholder,
      });
    },
  );
});

describe("createSandboxToolCallFileAccumulator", () => {
  it("incrementally builds files with the MCP result parsed into plain JSON", () => {
    const accumulator = createSandboxToolCallFileAccumulator([]);
    const createdAt = new Date("2026-08-05T00:00:00.000Z");
    const mcpResult = {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              data: [
                {
                  id: "observation-1",
                  input: JSON.stringify({
                    messages: [{ role: "user", content: "hi" }],
                  }),
                  output: "plain completion",
                  metadata: JSON.stringify({ tags: ["prod"] }),
                },
              ],
              meta: {},
            },
            null,
            2,
          ),
        },
      ],
    };

    accumulator.processEvent({
      createdAt,
      runId: "run-1",
      event: {
        type: EventType.TOOL_CALL_START,
        toolCallId: "tool-call-1",
        toolCallName: "langfuse_listObservations",
      },
    });
    accumulator.processEvent({
      createdAt,
      runId: "run-1",
      event: {
        type: EventType.TEXT_MESSAGE_CHUNK,
        messageId: "message-1",
        delta: "ignored token",
      },
    });
    accumulator.processEvent({
      createdAt,
      runId: "run-1",
      event: {
        type: EventType.TOOL_CALL_ARGS,
        toolCallId: "tool-call-1",
        delta: '{"projectId":"project-1"}',
      },
    });
    accumulator.processEvent({
      createdAt,
      runId: "run-1",
      event: {
        type: EventType.TOOL_CALL_RESULT,
        toolCallId: "tool-call-1",
        content: JSON.stringify({
          type: "silent-mcp-output",
          output: mcpResult,
          toolCallId: "tool-call-1",
          toolName: "langfuse_listObservations",
        }),
      },
    });

    const files = accumulator.getFiles();
    expect(files.map(({ path, mtimeMs }) => ({ path, mtimeMs }))).toEqual([
      {
        path: "tool_calls/langfuse_listObservations_tool-call-1.json",
        mtimeMs: createdAt.getTime(),
      },
    ]);
    expect(JSON.parse(files[0]?.content ?? "")).toEqual({
      toolName: "langfuse_listObservations",
      toolCallId: "tool-call-1",
      createdAt: "2026-08-05T00:00:00.000Z",
      request: { projectId: "project-1" },
      response: {
        data: [
          {
            id: "observation-1",
            input: { messages: [{ role: "user", content: "hi" }] },
            output: "plain completion",
            metadata: { tags: ["prod"] },
          },
        ],
        meta: {},
      },
    });
  });

  it("gives files strictly increasing mtimes in call order", () => {
    // Results flushed in one insert share a Postgres `now()` timestamp.
    const createdAt = new Date("2026-08-05T00:00:00.000Z");
    const events = ["tool-call-1", "tool-call-2"].flatMap((toolCallId) => [
      {
        createdAt,
        runId: "run-1",
        event: {
          type: EventType.TOOL_CALL_START,
          toolCallId,
          toolCallName: "langfuse_getHealth",
        },
      },
      {
        createdAt,
        runId: "run-1",
        event: {
          type: EventType.TOOL_CALL_RESULT,
          messageId: `result-${toolCallId}`,
          toolCallId,
          content: '{"status":"ok"}',
        },
      },
    ]);
    const accumulator = createSandboxToolCallFileAccumulator(events);

    accumulator.processToolCall({
      toolCallId: "tool-call-3",
      toolName: "langfuse_getHealth",
      request: {},
      response: { status: "ok" },
      error: null,
      createdAt,
    });

    expect(accumulator.getFiles().map((file) => file.mtimeMs)).toEqual([
      createdAt.getTime(),
      createdAt.getTime() + 1,
      expect.any(Number),
    ]);
    const [, second, third] = accumulator.getFiles();
    expect(third!.mtimeMs).toBeGreaterThan(second!.mtimeMs);
  });

  it("keeps JSON strings stored as values by non-observation tools", () => {
    const createdAt = new Date("2026-08-05T00:00:00.000Z");
    const datasetItem = {
      id: "item-1",
      input: '{"question":"stored as text"}',
    };
    const accumulator = createSandboxToolCallFileAccumulator([
      {
        createdAt,
        runId: "run-1",
        event: {
          type: EventType.TOOL_CALL_START,
          toolCallId: "tool-call-1",
          toolCallName: "langfuse_getDatasetItem",
        },
      },
      {
        createdAt,
        runId: "run-1",
        event: {
          type: EventType.TOOL_CALL_RESULT,
          toolCallId: "tool-call-1",
          content: JSON.stringify({
            content: [{ type: "text", text: JSON.stringify(datasetItem) }],
          }),
        },
      },
    ]);

    expect(
      JSON.parse(accumulator.getFiles()[0]?.content ?? "").response,
    ).toEqual(datasetItem);
  });

  it("drops UI-only _meta from unwrapped live tool results", () => {
    const accumulator = createSandboxToolCallFileAccumulator([]);

    accumulator.processToolCall({
      toolCallId: "tool-call-1",
      toolName: "langfuse_renderWidget",
      request: {},
      response: {
        content: [{ type: "text", text: '{"rendered":true}' }],
        isError: false,
        _meta: { rows: [{ value: 1 }] },
      },
      error: null,
      createdAt: new Date("2026-08-05T00:00:00.000Z"),
    });

    const file = JSON.parse(accumulator.getFiles()[0]?.content ?? "");
    expect(file).toMatchObject({
      response: { rendered: true },
      isError: false,
    });
    expect(file).not.toHaveProperty("_meta");
  });
});

describe("dropUnpairedAssistantToolCalls", () => {
  it("drops orphaned tool results that have no matching assistant tool call", () => {
    const messages = [
      { id: "user-1", role: "user" as const, content: "open traces" },
      {
        id: "assistant-1",
        role: "assistant" as const,
        content: "Here are your traces.",
        toolCalls: [
          {
            id: "paired-call",
            type: "function" as const,
            function: {
              name: IN_APP_AGENT_PRODUCT_URL_TOOL_NAME,
              arguments: "{}",
            },
          },
          {
            id: "unpaired-call",
            type: "function" as const,
            function: { name: "langfuse_getTraces", arguments: "{}" },
          },
        ],
      },
      {
        id: "paired-result",
        role: "tool" as const,
        toolCallId: "paired-call",
        content: '{"url":"/project/p-1/traces"}',
      },
      {
        id: "orphan-result",
        role: "tool" as const,
        toolCallId: "legacy-missing-call",
        content: '{"label":"Open traces","href":"/project/p-1/traces"}',
      },
    ];

    expect(dropUnpairedAssistantToolCalls(messages)).toEqual([
      { id: "user-1", role: "user", content: "open traces" },
      {
        id: "assistant-1",
        role: "assistant",
        content: "Here are your traces.",
        toolCalls: [
          {
            id: "paired-call",
            type: "function",
            function: {
              name: IN_APP_AGENT_PRODUCT_URL_TOOL_NAME,
              arguments: "{}",
            },
          },
        ],
      },
      {
        id: "paired-result",
        role: "tool",
        toolCallId: "paired-call",
        content: '{"url":"/project/p-1/traces"}',
      },
    ]);
  });
});

describe("retired AG-UI events", () => {
  it("ignores legacy thinking events while preserving the transcript", () => {
    const accumulator = createConversationMessageAccumulator([]);
    for (const type of [
      "THINKING_START",
      "THINKING_END",
      "THINKING_TEXT_MESSAGE_START",
      "THINKING_TEXT_MESSAGE_CONTENT",
      "THINKING_TEXT_MESSAGE_END",
    ]) {
      // Historical wire values are intentionally outside the current enum.
      const event = { type } as AgUiEvent;
      expect(toPersistableAgentEvent(event)).toBeNull();
      expect(accumulator.processEvent(event)).toBe(false);
    }
    accumulator.processEvent({
      type: EventType.TEXT_MESSAGE_CHUNK,
      messageId: "message-1",
      delta: "Visible response",
    });
    expect(accumulator.getMessages()).toEqual([
      { id: "message-1", role: "assistant", content: "Visible response" },
    ]);
  });
});
