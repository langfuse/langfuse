import { describe, expect, it } from "vitest";

import { normalizeSpanIO } from "../../../parser";
import { mixedNormalizedIOFixtures } from "./__tests__/fixtures";

describe("mixed normalized I/O", () => {
  it("skips empty records after extracting side-band fields while preserving unparsed input", () => {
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
    expect(definitionsOnly.additionalInput).toBeUndefined();

    const outputDefinitionsOnly = normalizeSpanIO({
      input: null,
      output: { tools: [definition] },
      metadata: undefined,
    });
    expect(outputDefinitionsOnly.messages).toEqual([]);
    expect(outputDefinitionsOnly.toolDefinitions).toMatchObject([
      { name: "editDesignPages", inputSchema: definition.function.parameters },
    ]);

    const emptyObject = normalize({});
    expect(emptyObject.messages).toEqual([]);
    expect(emptyObject.toolDefinitions).toEqual([]);
    expect(emptyObject.additionalInput).toBeUndefined();

    const systemOnly = normalize({ system: "You are helpful." });
    expect(systemOnly.messages).toEqual([
      {
        role: "system",
        source: "input",
        parts: [{ type: "text", text: "You are helpful." }],
      },
    ]);
    expect(systemOnly.additionalInput).toBeUndefined();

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
    expect(toolsAndSystem.additionalInput).toBeUndefined();

    const unsupportedTools = { tools: [{ unsupported: true }] };
    expect(normalize(unsupportedTools).messages).toEqual([
      {
        role: "user",
        source: "input",
        parts: [{ type: "data", value: unsupportedTools }],
      },
    ]);
  });

  it.each(mixedNormalizedIOFixtures)("$name", ({ spanIO, expected }) => {
    expect(normalizeSpanIO(spanIO)).toEqual({
      ...expected,
      span: spanIO,
    });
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
