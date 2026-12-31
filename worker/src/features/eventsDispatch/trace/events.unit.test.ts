import { describe, expect, it } from "vitest";
import type { EventsDispatchEventRow } from "@langfuse/shared/src/server";
import { traceEventPayloadBytes } from "./events";

const row = (
  overrides: Partial<EventsDispatchEventRow> = {},
): EventsDispatchEventRow => ({
  project_id: "project-1",
  trace_id: "trace-1",
  session_id: "",
  environment: "default",
  trace_name: "",
  span_id: "span-1",
  parent_span_id: null,
  start_time: "2026-01-01 00:00:00.000",
  event_ts: "2026-01-01 00:00:00.000",
  type: "GENERATION",
  name: "generation",
  input: "",
  output: "",
  metadata: {},
  tool_definitions: {},
  tool_calls: [],
  tool_call_names: [],
  level: "DEFAULT",
  status_message: null,
  ...overrides,
});

describe("traceEventPayloadBytes", () => {
  it("counts input, output, metadata and the tool columns a dispatch read loads", () => {
    const input = "in";
    const output = "out";
    const metadata = { key: "value" };
    const toolDefinitions = { search: '{"description":"find things"}' };
    const toolCalls = ['{"id":"call-1","arguments":"{}"}'];
    const toolCallNames = ["search"];

    expect(
      traceEventPayloadBytes(
        row({
          input,
          output,
          metadata,
          tool_definitions: toolDefinitions,
          tool_calls: toolCalls,
          tool_call_names: toolCallNames,
        }),
      ),
    ).toBe(
      Buffer.byteLength(input) +
        Buffer.byteLength(output) +
        Buffer.byteLength("key") +
        Buffer.byteLength("value") +
        Buffer.byteLength("search") +
        Buffer.byteLength('{"description":"find things"}') +
        Buffer.byteLength('{"id":"call-1","arguments":"{}"}') +
        Buffer.byteLength("search"),
    );
  });

  it("adds nothing for rows without tool columns", () => {
    expect(traceEventPayloadBytes(row({ input: "in", output: "out" }))).toBe(
      Buffer.byteLength("in") + Buffer.byteLength("out"),
    );
  });
});
