import { describe, expect, it } from "vitest";

import { normalizeSpanIO } from "../../../parser";
import { normalizedMessageSchema } from "../../../schema";
import {
  capturedTraceFixtures,
  customerFixtures,
  documentedResponsesFixtures,
  openAiChatCompletionToolSequenceFixture,
  openAiChatMultimodalRichResponseFixture,
  openAiResponsesBuiltInToolsAndMediaFixture,
  openAiResponsesFunctionCallFixture,
  openAiResponsesReasoningWithParallelCallsFixture,
} from "./__tests__/fixtures";

describe("OpenAI normalized I/O", () => {
  it.each([
    ...capturedTraceFixtures,
    ...documentedResponsesFixtures,
    ...customerFixtures,
    openAiChatCompletionToolSequenceFixture,
    openAiChatMultimodalRichResponseFixture,
    openAiResponsesFunctionCallFixture,
    openAiResponsesBuiltInToolsAndMediaFixture,
    openAiResponsesReasoningWithParallelCallsFixture,
  ])("$name", ({ spanIO, expected }) => {
    const actual = normalizeSpanIO(spanIO);
    expect(actual).toEqual({
      ...expected,
      span: spanIO,
    });
    expect(normalizedMessageSchema.array().parse(actual.messages)).toEqual(
      actual.messages,
    );
  });

  it("preserves finite numeric tool_call_id and tool call id values as strings", () => {
    const spanIO = {
      input: [
        {
          role: "assistant",
          tool_calls: [
            {
              id: 123,
              type: "function",
              function: { name: "lookup", arguments: '{"q":"a"}' },
            },
          ],
        },
        { role: "tool", tool_call_id: 123, content: "ok" },
        { type: "tool", tool_call_id: 0, content: "zero" },
        { role: "tool", tool_call_id: Number.NaN, content: "invalid-id" },
      ],
      output: undefined,
      metadata: undefined,
    };

    const actual = normalizeSpanIO(spanIO);

    expect(actual.messages).toEqual([
      {
        role: "assistant",
        parts: [
          {
            type: "tool-call",
            toolCallId: "123",
            toolName: "lookup",
            input: { q: "a" },
            toolType: "function",
          },
        ],
        source: "input",
      },
      {
        role: "tool",
        parts: [
          {
            type: "tool-result",
            toolCallId: "123",
            output: { type: "text", value: "ok" },
          },
        ],
        source: "input",
      },
      {
        role: "tool",
        parts: [
          {
            type: "tool-result",
            toolCallId: "0",
            output: { type: "text", value: "zero" },
          },
        ],
        source: "input",
      },
      {
        role: "tool",
        parts: [
          {
            type: "tool-result",
            toolCallId: null,
            output: { type: "text", value: "invalid-id" },
          },
        ],
        source: "input",
      },
    ]);
    expect(normalizedMessageSchema.array().parse(actual.messages)).toEqual(
      actual.messages,
    );
  });
});
