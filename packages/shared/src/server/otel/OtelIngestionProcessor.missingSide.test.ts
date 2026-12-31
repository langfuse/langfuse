import { describe, expect, it } from "vitest";

import { OtelIngestionProcessor } from "./OtelIngestionProcessor";

const processor = new OtelIngestionProcessor({
  projectId: "project-1",
  publicKey: "pk-test",
  sdkName: "openai",
  sdkVersion: "1",
});

const extractInputAndOutput = (attributes: Record<string, unknown>) =>
  (
    processor as unknown as {
      extractInputAndOutput: (params: {
        events: unknown[];
        attributes: Record<string, unknown>;
        instrumentationScopeName: string;
      }) => { input: unknown; output: unknown };
    }
  ).extractInputAndOutput({
    events: [],
    attributes,
    instrumentationScopeName: "opentelemetry.instrumentation.openai",
  });

describe("OtelIngestionProcessor input/output reconstruction", () => {
  it("TraceLoop prompt-only leaves output null", () => {
    const result = extractInputAndOutput({
      "gen_ai.prompt.0.role": "user",
      "gen_ai.prompt.0.content": "hi",
    });
    expect(result.input).toEqual([{ role: "user", content: "hi" }]);
    expect(result.output).toBeNull();
  });

  it("TraceLoop completion-only leaves input null", () => {
    const result = extractInputAndOutput({
      "gen_ai.completion.0.role": "assistant",
      "gen_ai.completion.0.content": "hello",
    });
    expect(result.input).toBeNull();
    expect(result.output).toEqual([{ role: "assistant", content: "hello" }]);
  });

  it("OpenInference input-only leaves output null", () => {
    const result = extractInputAndOutput({
      "llm.input_messages.0.message.role": "user",
      "llm.input_messages.0.message.content": "hi",
    });
    expect(result.input).not.toBeNull();
    expect(result.output).toBeNull();
  });

  it("OpenInference output-only leaves input null", () => {
    const result = extractInputAndOutput({
      "llm.output_messages.0.message.role": "assistant",
      "llm.output_messages.0.message.content": "hello",
    });
    expect(result.input).toBeNull();
    expect(result.output).not.toBeNull();
  });
});
