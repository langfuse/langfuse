import { EventType } from "@ag-ui/core";
import { describe, expect, it } from "vitest";

import type { AgUiEvent } from "../schema";
import { getModelReplayMessages } from "./modelReplay";

describe("getModelReplayMessages", () => {
  it("replays each model step as the model saw it", () => {
    const events: AgUiEvent[] = [
      {
        type: EventType.RUN_STARTED,
        threadId: "thread-1",
        runId: "run-1",
        input: {
          threadId: "thread-1",
          runId: "run-1",
          messages: [{ id: "user-1", role: "user", content: "Find traces" }],
          tools: [],
          context: [],
          state: {},
          forwardedProps: {},
        },
      },
      {
        type: EventType.REASONING_MESSAGE_START,
        messageId: "reasoning-1",
        role: "reasoning",
      },
      {
        type: EventType.REASONING_MESSAGE_CONTENT,
        messageId: "reasoning-1",
        delta: "Search first",
      },
      {
        type: EventType.REASONING_ENCRYPTED_VALUE,
        subtype: "message",
        entityId: "reasoning-1",
        encryptedValue: "signature-1",
      },
      {
        type: EventType.TEXT_MESSAGE_START,
        messageId: "assistant-1",
        role: "assistant",
      },
      {
        type: EventType.TEXT_MESSAGE_CONTENT,
        messageId: "assistant-1",
        delta: "Looking.",
      },
      {
        type: EventType.TOOL_CALL_START,
        toolCallId: "search-1",
        toolCallName: "tool_search",
        parentMessageId: "assistant-1",
      },
      {
        type: EventType.TOOL_CALL_ARGS,
        toolCallId: "search-1",
        delta: '{"query":"traces"}',
      },
      {
        type: EventType.TOOL_CALL_START,
        toolCallId: "list-1",
        toolCallName: "langfuse_listTraces",
        parentMessageId: "assistant-1",
      },
      { type: EventType.TOOL_CALL_ARGS, toolCallId: "list-1", delta: "{}" },
      {
        type: EventType.TOOL_CALL_RESULT,
        messageId: "result-list-1",
        toolCallId: "list-1",
        content: JSON.stringify({
          content: [{ type: "text", text: "[]" }],
          _meta: { hidden: true },
        }),
        role: "tool",
      },
      {
        type: EventType.TOOL_CALL_RESULT,
        messageId: "result-search-1",
        toolCallId: "search-1",
        content: "[]",
        role: "tool",
      },
      {
        type: EventType.TEXT_MESSAGE_START,
        messageId: "assistant-2",
        role: "assistant",
      },
      {
        type: EventType.TEXT_MESSAGE_CONTENT,
        messageId: "assistant-2",
        delta: "None found.",
      },
    ];

    const messages = getModelReplayMessages(
      events.map((event) => ({ event, runId: "run-1" })),
      {
        isProviderTool: (toolName) => toolName === "tool_search",
        hidesResultMeta: (toolName) => toolName.startsWith("langfuse_"),
      },
    );

    expect(messages).toEqual([
      { id: "user-1", role: "user", content: "Find traces" },
      {
        id: "reasoning-1",
        role: "reasoning",
        content: "Search first",
        encryptedValue: "signature-1",
      },
      {
        id: "assistant-1",
        role: "assistant",
        content: "Looking.",
        toolCalls: [
          {
            id: "list-1",
            type: "function",
            function: { name: "langfuse_listTraces", arguments: "{}" },
          },
        ],
      },
      {
        id: "result-list-1",
        role: "tool",
        toolCallId: "list-1",
        content: JSON.stringify({ content: [{ type: "text", text: "[]" }] }),
      },
      {
        id: "assistant-1",
        role: "assistant",
        toolCalls: [
          {
            id: "search-1",
            type: "function",
            function: { name: "tool_search", arguments: '{"query":"traces"}' },
          },
        ],
      },
      {
        id: "result-search-1",
        role: "tool",
        toolCallId: "search-1",
        content: "[]",
      },
      { id: "assistant-2", role: "assistant", content: "None found." },
    ]);
  });
});
