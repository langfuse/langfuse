import { describe, expect, it } from "vitest";
import { deepParseJsonIterative } from "@langfuse/shared/src/utils/json";
import {
  normalizeSpanIO,
  type NormalizedIO,
} from "@langfuse/shared/src/utils/normalized-io";
import { WORKER_PARSE_LIMITS } from "@/src/workers/json-parser.protocol";
import { toIOPreview } from "./toIOPreview";

const emptySpan = { input: undefined, output: undefined, metadata: undefined };

describe("toIOPreview", () => {
  it("keeps media reference tokens in the renderer-compatible shape", () => {
    const mediaReference =
      "@@@langfuseMedia:type=image/png|id=file-1|source=bytes@@@";
    const io: NormalizedIO = {
      span: emptySpan,
      toolDefinitions: [],
      messages: [
        {
          role: "user",
          source: "input",
          parts: [
            { type: "text", text: "Look at this" },
            {
              type: "file",
              mediaType: "image/png",
              content: { kind: "reference", id: "file-1" },
              providerMetadata: { source: "bytes" },
            },
          ],
        },
      ],
    };

    expect(toIOPreview(io).allMessages[0]?.content).toEqual([
      { type: "text", text: "Look at this" },
      { type: "image_url", image_url: { url: mediaReference } },
    ]);
  });

  it("pairs a tool result into its call entry instead of a standalone message", () => {
    const io: NormalizedIO = {
      span: emptySpan,
      toolDefinitions: [
        {
          name: "search",
          inputSchema: { type: "object" },
        },
      ],
      messages: [
        {
          role: "assistant",
          source: "output",
          parts: [
            {
              type: "reasoning",
              content: { kind: "text", text: "I should search first." },
            },
            {
              type: "tool-call",
              toolCallId: "call-1",
              toolName: "search",
              input: { query: "docs" },
            },
            {
              type: "tool-result",
              toolCallId: "call-1",
              toolName: "search",
              output: { type: "json", value: { matches: 1 } },
            },
          ],
        },
      ],
    };

    const result = toIOPreview(io);

    expect(result.allMessages).toEqual([
      {
        role: "assistant",
        thinking: [{ type: "thinking", content: "I should search first." }],
        tool_calls: [
          {
            id: "call-1",
            name: "search",
            arguments: { query: "docs" },
            // The paired result renders inside the call card; no standalone
            // tool message is emitted for it.
            response: { output: { matches: 1 } },
          },
        ],
      },
    ]);
    expect(result.inputMessageCount).toBe(0);
    expect(result.toolCallCounts.get("search")).toBe(1);
  });

  it("keeps unmatched tool results standalone and unanswered calls at null", () => {
    const io: NormalizedIO = {
      span: emptySpan,
      toolDefinitions: [],
      messages: [
        {
          role: "assistant",
          source: "output",
          parts: [
            {
              type: "tool-call",
              toolCallId: "call-a",
              toolName: "search",
              input: { query: "a" },
            },
            {
              type: "tool-call",
              toolCallId: "call-b",
              toolName: "search",
              input: { query: "b" },
            },
          ],
        },
        {
          role: "tool",
          source: "output",
          parts: [
            {
              type: "tool-result",
              toolCallId: "call-a",
              output: { type: "text", value: "boom" },
              isError: true,
            },
            {
              type: "tool-result",
              toolCallId: "call-unknown",
              output: { type: "text", value: "orphaned" },
            },
          ],
        },
      ],
    };

    const result = toIOPreview(io);

    expect(result.allMessages).toEqual([
      {
        role: "assistant",
        tool_calls: [
          {
            id: "call-a",
            name: "search",
            arguments: { query: "a" },
            response: { output: "boom", isError: true },
          },
          {
            id: "call-b",
            name: "search",
            arguments: { query: "b" },
            // Unanswered call: explicit null renders as "No response".
            response: null,
          },
        ],
      },
      {
        // Result without a matching call stays a standalone tool message so
        // nothing is dropped.
        role: "tool",
        tool_call_id: "call-unknown",
        content: "orphaned",
      },
    ]);
  });

  it.each(["text", "content"])(
    "keeps fields next to `%s` in a record without a role",
    (textKey) => {
      const preview = (input: unknown) =>
        toIOPreview(
          normalizeSpanIO({ input, output: undefined, metadata: undefined }),
        ).allMessages;

      expect(preview({ [textKey]: "Hello", score: 0.9 })).toEqual([
        {
          role: "user",
          content: [
            { type: "text", text: "Hello" },
            { type: "text", text: '```json\n{\n  "score": 0.9\n}\n```' },
          ],
        },
      ]);
      expect(preview({ [textKey]: "Hello" })).toEqual([
        { role: "user", content: "Hello" },
      ]);
      // The conversation is shown instead of the text, so nothing is appended.
      expect(
        preview({ [textKey]: "Hello", messages: [{ content: "Hi" }] }),
      ).toEqual([{ role: "user", content: "Hi" }]);
      expect(
        preview({ [textKey]: "Say Hi", messages: [{ content: "Hi" }] }),
      ).toEqual([{ role: "user", content: "Hi" }]);
    },
  );

  describe("data parts", () => {
    const userMessage = (
      parts: NormalizedIO["messages"][number]["parts"],
    ): NormalizedIO => ({
      span: emptySpan,
      toolDefinitions: [],
      messages: [{ role: "user", source: "input", parts }],
    });
    const jsonText = (value: unknown) =>
      "```json\n" + JSON.stringify(value, null, 2) + "\n```";

    it("renders a JSON-string text part inline between images", () => {
      const imageRef = (id: string) =>
        `@@@langfuseMedia:type=image/jpeg|id=${id}|source=base64_data_uri@@@`;
      const input = {
        model: "gpt-4.1",
        input: [
          {
            role: "user",
            content: [
              { type: "input_image", image_url: imageRef("media-1") },
              {
                type: "input_text",
                text: JSON.stringify({ city: "Paris", units: "metric" }),
              },
              { type: "input_image", image_url: imageRef("media-2") },
            ],
          },
        ],
      };

      const result = toIOPreview(
        normalizeSpanIO({
          input: deepParseJsonIterative(input, WORKER_PARSE_LIMITS),
          output: undefined,
          metadata: undefined,
        }),
      );
      const message = result.allMessages.find((m) => m.role === "user");

      expect(message?.json).toBeUndefined();
      expect(message?.content).toEqual([
        { type: "image_url", image_url: { url: imageRef("media-1") } },
        { type: "text", text: jsonText({ city: "Paris", units: "metric" }) },
        { type: "image_url", image_url: { url: imageRef("media-2") } },
      ]);
    });

    it("renders text and data as separate parts when there are no images", () => {
      const message = toIOPreview(
        userMessage([
          { type: "text", text: "Context:" },
          { type: "data", value: { a: 1 } },
        ]),
      ).allMessages[0];

      expect(message?.json).toBeUndefined();
      expect(message?.content).toEqual([
        { type: "text", text: "Context:" },
        { type: "text", text: jsonText({ a: 1 }) },
      ]);
    });

    it("keeps a data-only message as JSON", () => {
      const message = toIOPreview(
        userMessage([{ type: "data", value: { a: 1 } }]),
      ).allMessages[0];

      expect(message?.content).toBeUndefined();
      expect(message?.json).toEqual({ a: 1 });
    });
  });
});
