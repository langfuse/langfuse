import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseAnswer } from "../src/runner/answer.ts";
import { claudeCode } from "../src/runner/agents/claude-code.ts";
import { codex } from "../src/runner/agents/codex.ts";
import type { TimedEvent } from "../src/runner/agents/types.ts";

// Streams recorded from real runs (claude 2.1.335 stream-json, codex-cli 0.170.0 exec --json)
// of the count-max-steps question against a local stack; long strings and paths are scrubbed.
function load(name: string): TimedEvent[] {
  return readFileSync(join(import.meta.dirname, "fixtures", name), "utf8")
    .trim()
    .split("\n")
    .map((l) => {
      const { t, ...data } = JSON.parse(l);
      return { t, data };
    });
}

const answerSchema = z.object({
  rows: z.array(z.object({ domain: z.string(), count: z.number() })),
});
const expectedRows = [
  { domain: "airline", count: 0 },
  { domain: "retail", count: 0 },
  { domain: "telecom", count: 1 },
];

describe("claude-code adapter", () => {
  const events = load("claude-code.stream.jsonl");
  const trace = claudeCode.parse(events, events[0]!.t, events.at(-1)!.t);

  it("extracts MCP calls in order with response sizes and the CLI-reported totals", () => {
    expect(trace.mcpCalls.map((c) => c.tool)).toEqual([
      "getMetricsSchema",
      "queryMetrics",
      "queryMetrics",
      "queryMetrics",
    ]);
    expect(
      trace.mcpCalls.every(
        (c) => c.ok && c.responseBytes > 0 && c.endMs >= c.startMs,
      ),
    ).toBe(true);
    expect(trace.nonMcpToolCalls).toEqual([]);
    expect(trace.cliCostUsd).toBeCloseTo(0.3340376, 6);
    expect(trace.numTurns).toBe(5);
    expect(trace.turnsSource).toBe("reported");
    expect(trace.usage).toEqual({
      input: 8,
      output: 1379,
      cacheRead: 207356,
      cacheWrite: 74874,
    });
    expect(trace.error).toBeUndefined();
  });

  it("yields a final answer that parses", () => {
    expect(parseAnswer(trace.finalText, answerSchema)).toEqual({
      ok: true,
      value: { rows: expectedRows },
    });
  });

  it("reports a missing result event as an error", () => {
    const cut = events.filter((e) => e.data.type !== "result");
    expect(claudeCode.parse(cut, cut[0]!.t, cut.at(-1)!.t).error).toMatch(
      /no result event/,
    );
  });
});

describe("codex adapter", () => {
  const events = load("codex.stream.jsonl");
  const trace = codex.parse(events, events[0]!.t, events.at(-1)!.t);

  it("extracts MCP calls and usage with cached input split out", () => {
    expect(trace.mcpCalls.map((c) => c.tool)).toEqual([
      "getMetricsSchema",
      "listObservations",
      "queryMetrics",
      "listObservations",
      "queryMetrics",
    ]);
    expect(trace.usage).toEqual({
      input: 35202,
      output: 678,
      cacheRead: 120704,
      cacheWrite: 0,
    });
    expect(trace.cliCostUsd).toBeUndefined();
    expect(trace.turnsSource).toBe("estimated");
    expect(trace.turns.at(-1)!.usage.output).toBe(678);
    expect(parseAnswer(trace.finalText, answerSchema)).toEqual({
      ok: true,
      value: { rows: expectedRows },
    });
  });
});
