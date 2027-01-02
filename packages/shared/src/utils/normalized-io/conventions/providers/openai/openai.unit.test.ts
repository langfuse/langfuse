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
});

describe("OpenAI custom tool call input", () => {
  // Custom tool input is free-form text, so JSON-looking strings must stay
  // verbatim instead of being parsed into JSON values.
  const rawInputs = [
    '{\n  "x": 1\n}',
    '"hello"',
    "123",
    "true",
    "[1, 2]",
    "ordinary text",
  ];

  it.each(rawInputs)(
    "keeps %j verbatim on Responses custom_tool_call",
    (raw) => {
      const spanIO = {
        input: undefined,
        output: [
          {
            type: "custom_tool_call",
            call_id: "call_custom_1",
            name: "run_python",
            input: raw,
          },
        ],
        metadata: undefined,
      };
      const actual = normalizeSpanIO(spanIO);
      const part = actual.messages
        .flatMap((message) => message.parts)
        .find((messagePart) => messagePart.type === "tool-call");
      expect(part?.input).toBe(raw);
      expect(normalizedMessageSchema.array().parse(actual.messages)).toEqual(
        actual.messages,
      );
    },
  );

  it.each(rawInputs)(
    "keeps %j verbatim on Chat Completions custom tool calls",
    (raw) => {
      const spanIO = {
        input: undefined,
        output: [
          {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "call_custom_2",
                type: "custom",
                custom: { name: "run_python", input: raw },
              },
            ],
          },
        ],
        metadata: undefined,
      };
      const actual = normalizeSpanIO(spanIO);
      const part = actual.messages
        .flatMap((message) => message.parts)
        .find((messagePart) => messagePart.type === "tool-call");
      expect(part?.input).toBe(raw);
      expect(normalizedMessageSchema.array().parse(actual.messages)).toEqual(
        actual.messages,
      );
    },
  );

  it("still parses JSON arguments for function calls", () => {
    const spanIO = {
      input: undefined,
      output: [
        {
          type: "function_call",
          call_id: "call_fn_1",
          name: "get_weather",
          arguments: '{"city":"Zurich"}',
        },
      ],
      metadata: undefined,
    };
    const actual = normalizeSpanIO(spanIO);
    const part = actual.messages
      .flatMap((message) => message.parts)
      .find((messagePart) => messagePart.type === "tool-call");
    expect(part?.input).toEqual({ city: "Zurich" });
  });
});
