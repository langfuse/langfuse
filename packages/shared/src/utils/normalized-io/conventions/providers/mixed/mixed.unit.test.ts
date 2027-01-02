import { describe, expect, it } from "vitest";

import { normalizeSpanIO } from "../../../parser";
import { toToolColumns } from "../../../../../server/normalized-io/projections/tool-call-columns";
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

  it.each(mixedNormalizedIOFixtures)(
    "$name",
    ({ spanIO, expected }: (typeof mixedNormalizedIOFixtures)[number]) => {
      expect(normalizeSpanIO(spanIO)).toEqual({
        ...expected,
        span: spanIO,
      });
    },
  );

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

  it("keeps JSON-encoded tool-call examples as text outside legacy tool messages", () => {
    const call = {
      type: "function",
      id: "call_example",
      function: { name: "get_weather", arguments: '{"city":"Berlin"}' },
    };
    const content = JSON.stringify([call]);
    const ordinaryMessageSpans = [
      {
        input: [{ role: "user", content }],
        output: undefined,
      },
      {
        input: [{ role: "system", content }],
        output: undefined,
      },
      {
        input: undefined,
        output: { role: "assistant", content },
      },
    ];

    for (const { input, output } of ordinaryMessageSpans) {
      const io = normalizeSpanIO({ input, output, metadata: undefined });

      expect(io.messages[0]?.parts).toEqual([{ type: "text", text: content }]);
      expect(toToolColumns(io).tool_call_names).toEqual([]);
    }

    const legacyToolBatch = normalizeSpanIO({
      input: [{ role: "tool", content }],
      output: undefined,
      metadata: undefined,
    });
    expect(legacyToolBatch.messages[0]?.parts).toMatchObject([
      { type: "tool-call" },
    ]);

    const nativeToolCall = normalizeSpanIO({
      input: undefined,
      output: { role: "assistant", content: "", tool_calls: [call] },
      metadata: undefined,
    });
    expect(toToolColumns(nativeToolCall).tool_call_names).toEqual([
      "get_weather",
    ]);
  });
});
