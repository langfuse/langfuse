import assert from "node:assert/strict";
import { test } from "node:test";
import { buildIOSpan } from "./dependabot-tracing.mjs";

test("attach only the workflow input and final reply to the existing agent trace", () => {
  const traceId = "1".repeat(32);
  const parentSpanId = "2".repeat(16);
  const input = {
    prompt: "Check alerts",
    npm: [413],
    rust: [],
    codeScanning: [],
  };
  const log = [
    "harness starting",
    JSON.stringify({
      type: "user",
      message: { content: "private tool output" },
    }),
    JSON.stringify({
      type: "assistant",
      message: { content: "private reasoning" },
    }),
    JSON.stringify({
      type: "result",
      subtype: "success",
      result: "Already covered by an open PR.",
      usage: { output_tokens_details: { thinking_tokens: 42 } },
      modelUsage: { opus: { inputTokens: 123 } },
      permission_denials: ["private command"],
    }),
    "harness exited",
  ].join("\n");

  const span = buildIOSpan(input, log, {
    GITHUB_AW_OTEL_TRACE_ID: traceId,
    GITHUB_AW_OTEL_PARENT_SPAN_ID: parentSpanId,
    GH_AW_OTLP_ATTRIBUTES: JSON.stringify({ "langfuse.session.id": "run-123" }),
  });
  assert.equal(span.traceId, traceId);
  assert.equal(span.parentSpanId, parentSpanId);
  const attrs = Object.fromEntries(
    span.attributes.map(({ key, value }) => [key, value.stringValue]),
  );
  assert.equal(attrs["langfuse.session.id"], "run-123");
  assert.equal(attrs["langfuse.observation.metadata.thinking_tokens"], "42");
  assert.deepEqual(JSON.parse(attrs["langfuse.observation.input"]), input);
  assert.equal(
    attrs["langfuse.observation.output"],
    "Already covered by an open PR.",
  );
  assert.doesNotMatch(JSON.stringify(span), /private|inputTokens|modelUsage/);
});
