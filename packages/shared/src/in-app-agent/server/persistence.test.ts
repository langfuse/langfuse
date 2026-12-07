import { EventType } from "@ag-ui/core";
import { describe, expect, it } from "vitest";

import type { PrismaClient } from "../../db";
import type { AgUiEvent } from "../schema";
import {
  IN_APP_AGENT_PRODUCT_URL_TOOL_NAME,
  IN_APP_AGENT_REDIRECT_TOOL_NAME,
} from "../constants";
import { IN_APP_AGENT_AUTO_APPROVED_EXTERNAL_TOOL_NAMES } from "./mcpPolicy";
import { buildInAppAgentToolApprovalEvent } from "../approvalEvents";
import {
  createConversationMessageAccumulator,
  createSandboxToolCallFileAccumulator,
  getConversationMessages,
  partitionPendingRunEvents,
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

describe("createSandboxToolCallFileAccumulator", () => {
  it("incrementally builds files from tool-call events", () => {
    const accumulator = createSandboxToolCallFileAccumulator([]);
    const createdAt = new Date("2026-08-05T00:00:00.000Z");

    accumulator.processEvent({
      createdAt,
      runId: "run-1",
      event: {
        type: EventType.TOOL_CALL_START,
        toolCallId: "tool-call-1",
        toolCallName: "langfuse_getHealth",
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
        content: '{"status":"ok"}',
      },
    });

    expect(accumulator.getFiles()).toEqual([
      {
        path: "tool_calls/langfuse_getHealth_tool-call-1.json",
        content: JSON.stringify(
          {
            request: { projectId: "project-1" },
            response: { status: "ok" },
            error: null,
          },
          null,
          2,
        ),
        mtimeMs: createdAt.getTime(),
      },
    ]);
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
});

describe("partitionPendingRunEvents", () => {
  it("retains a redirect approval sidecar until the redirect result arrives", () => {
    const sidecar = buildInAppAgentToolApprovalEvent({
      toolCallId: "redirect-1",
      toolName: IN_APP_AGENT_REDIRECT_TOOL_NAME,
      source: "auto",
    });
    const start = {
      type: EventType.TOOL_CALL_START,
      toolCallId: "redirect-1",
      toolCallName: IN_APP_AGENT_REDIRECT_TOOL_NAME,
    };
    const args = {
      type: EventType.TOOL_CALL_ARGS,
      toolCallId: "redirect-1",
      delta: "{}",
    };
    const end = {
      type: EventType.TOOL_CALL_END,
      toolCallId: "redirect-1",
    };

    expect(partitionPendingRunEvents([start, sidecar, args, end])).toEqual({
      eventsToAppend: [],
      retainedEvents: [start, sidecar, args, end],
    });
  });

  it("appends product URL helper tool events immediately and keeps it auto-approved", () => {
    expect(
      IN_APP_AGENT_AUTO_APPROVED_EXTERNAL_TOOL_NAMES.has(
        IN_APP_AGENT_PRODUCT_URL_TOOL_NAME,
      ),
    ).toBe(true);

    const start = {
      type: EventType.TOOL_CALL_START,
      toolCallId: "product-url-1",
      toolCallName: IN_APP_AGENT_PRODUCT_URL_TOOL_NAME,
    };
    const args = {
      type: EventType.TOOL_CALL_ARGS,
      toolCallId: "product-url-1",
      delta: '{"label":"Open traces","destination":"traces","params":{}}',
    };
    const end = {
      type: EventType.TOOL_CALL_END,
      toolCallId: "product-url-1",
    };

    expect(partitionPendingRunEvents([start, args, end])).toEqual({
      eventsToAppend: [start, args, end],
      retainedEvents: [],
    });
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
