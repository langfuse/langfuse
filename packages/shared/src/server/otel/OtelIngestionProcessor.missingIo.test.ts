import { describe, expect, it } from "vitest";

import { OtelIngestionProcessor } from "./OtelIngestionProcessor";

const stringAttribute = (key: string, value: string) => ({
  key,
  value: { stringValue: value },
});

const processSpan = (scopeName: string, attributes: unknown[]) => {
  const events = new OtelIngestionProcessor({
    projectId: "project-1",
    publicKey: "pk-test",
    sdkName: "test",
    sdkVersion: "1.0.0",
  }).processToEvent([
    {
      scopeSpans: [
        {
          scope: { name: scopeName, version: "1.0.0" },
          spans: [
            {
              traceId: Buffer.from("0123456789abcdef0123456789abcdef", "hex"),
              spanId: Buffer.from("0123456789abcdef", "hex"),
              name: "chat gpt-4o",
              kind: 3,
              startTimeUnixNano: "1752384000000000000",
              endTimeUnixNano: "1752384001000000000",
              attributes,
              status: {},
            },
          ],
        },
      ],
    },
  ] as any);

  expect(events).toHaveLength(1);
  return events[0];
};

describe("OtelIngestionProcessor missing input or output", () => {
  it.each([
    {
      name: "TraceLoop prompt without completion",
      scope: "opentelemetry.instrumentation.openai",
      attributes: [
        stringAttribute("gen_ai.prompt.0.role", "user"),
        stringAttribute("gen_ai.prompt.0.content", "hi"),
      ],
      expected: { input: [{ role: "user", content: "hi" }], output: null },
    },
    {
      name: "TraceLoop completion without prompt",
      scope: "opentelemetry.instrumentation.openai",
      attributes: [
        stringAttribute("gen_ai.completion.0.role", "assistant"),
        stringAttribute("gen_ai.completion.0.content", "hello"),
      ],
      expected: {
        input: null,
        output: [{ role: "assistant", content: "hello" }],
      },
    },
    {
      name: "OpenInference output messages without input messages",
      scope: "openinference.instrumentation.openai",
      attributes: [
        stringAttribute("llm.output_messages.0.message.role", "assistant"),
        stringAttribute("llm.output_messages.0.message.content", "hello"),
      ],
      expected: {
        input: null,
        output: [{ message: { role: "assistant", content: "hello" } }],
      },
    },
  ])("$name", ({ scope, attributes, expected }) => {
    const event = processSpan(scope, attributes);

    expect(event.input).toEqual(expected.input);
    expect(event.output).toEqual(expected.output);
  });
});
