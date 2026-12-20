import { describe, expect, it } from "vitest";

import { normalizeSpanIO } from "../../../parser";
import { mixedNormalizedIOFixtures } from "./__tests__/fixtures";

describe("mixed normalized I/O", () => {
  it("skips records emptied by side-band extraction while preserving raw input", () => {
    const definition = {
      type: "function",
      function: {
        name: "editDesignPages",
        parameters: { type: "object", properties: {} },
      },
    };
    const normalize = (input: unknown) =>
      normalizeSpanIO({ input, output: null, metadata: undefined });

    const definitionsOnly = normalize({ tools: [definition] });
    expect(definitionsOnly.messages).toEqual([]);
    expect(definitionsOnly.toolDefinitions).toMatchObject([
      { name: "editDesignPages", inputSchema: definition.function.parameters },
    ]);

    const toolsAndSystem = normalize({
      tools: [definition],
      system: "You are helpful.",
    });
    expect(toolsAndSystem.messages).toEqual([
      {
        role: "system",
        source: "input",
        parts: [{ type: "text", text: "You are helpful." }],
      },
    ]);
    expect(toolsAndSystem.toolDefinitions).toMatchObject([
      { name: "editDesignPages", inputSchema: definition.function.parameters },
    ]);

    for (const input of [{}, { tools: [{ unsupported: true }] }]) {
      expect(normalize(input).messages).toEqual([
        {
          role: "user",
          source: "input",
          parts: [{ type: "data", value: input }],
        },
      ]);
    }
  });

  it.each(mixedNormalizedIOFixtures)("$name", ({ spanIO, expected }) => {
    expect(normalizeSpanIO(spanIO)).toEqual({
      ...expected,
      span: spanIO,
    });
  });

  it("keeps extra fields of a role-less record on its text part", () => {
    const result = normalizeSpanIO({
      input: { content: "Hello", raw: { source: "upstream" } },
      output: { text: "Hi", raw: { source: "downstream" } },
      metadata: undefined,
    });

    expect(result.messages).toHaveLength(2);
    expect(result.messages[0]?.parts).toEqual([
      {
        type: "text",
        text: "Hello",
        providerMetadata: { raw: { source: "upstream" } },
      },
    ]);
    expect(result.messages[1]?.parts).toEqual([
      {
        type: "text",
        text: "Hi",
        providerMetadata: { raw: { source: "downstream" } },
      },
    ]);
  });

  it("keeps explicit metadata ahead of incidental fields on role-less text", () => {
    const result = normalizeSpanIO({
      input: {
        content: "Hello",
        source: "raw",
        providerOptions: { source: "options", tag: "kept" },
        providerMetadata: { source: "explicit" },
      },
      output: { role: "assistant", content: "Hi", source: "raw" },
      metadata: undefined,
    });

    expect(result.messages[0]?.parts).toEqual([
      {
        type: "text",
        text: "Hello",
        providerMetadata: { source: "explicit", tag: "kept" },
      },
    ]);
    expect(result.messages[1]?.parts).toEqual([{ type: "text", text: "Hi" }]);
  });

  it("prefers root messages over nested params messages", () => {
    const params = { messages: [{ role: "user", content: "Nested" }] };
    const result = normalizeSpanIO({
      input: { messages: [{ role: "user", content: "Root" }], params },
      output: undefined,
      metadata: undefined,
    });
    expect(result.messages).toEqual([
      {
        role: "user",
        source: "input",
        parts: [{ type: "text", text: "Root" }],
      },
    ]);
    expect(result.additionalInput).toEqual({ params });
  });

  it("leaves unrelated params messages as raw data", () => {
    const input = { params: { messages: [{ status: "queued" }] } };
    const result = normalizeSpanIO({
      input,
      output: undefined,
      metadata: undefined,
    });
    expect(result.messages).toEqual([
      {
        role: "user",
        source: "input",
        parts: [{ type: "data", value: input }],
      },
    ]);
  });
});
