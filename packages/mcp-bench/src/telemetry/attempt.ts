import { startObservation } from "@langfuse/tracing";
import { trace } from "@opentelemetry/api";
import type { Attempt } from "../report/schema.ts";
import type { AgentTrace } from "../runner/agents/types.ts";

/** Metadata key set to the run id on every telemetry trace and on the dataset run. */
export const RUN_ID_METADATA_KEY = "mcp_bench_run_id";

/**
 * Traces-table filter in the Langfuse UI's `filter` URL syntax. The SDK's
 * experiment runner records traces in the `sdk-experiment` environment, which
 * the table hides unless it is selected.
 */
function runTracesFilter(runId: string): string {
  return [
    "environment;stringOptions;;any of;sdk-experiment",
    `metadata;stringObject;${RUN_ID_METADATA_KEY};=;${runId}`,
  ].join(",");
}

export function runTracesUrl(
  host: string,
  projectId: string,
  runId: string,
): string {
  return `${host.replace(/\/+$/, "")}/project/${encodeURIComponent(projectId)}/traces?filter=${encodeURIComponent(runTracesFilter(runId))}`;
}

/** Tags the active experiment-item span as the `mcp-bench.attempt` trace. */
export function tagAttemptTrace(opts: { runId: string; tags: string[] }): void {
  trace.getActiveSpan()?.setAttributes({
    "langfuse.trace.name": "mcp-bench.attempt",
    "session.id": opts.runId,
    "langfuse.trace.tags": opts.tags,
    [`langfuse.trace.metadata.${RUN_ID_METADATA_KEY}`]: opts.runId,
  });
}

/**
 * Records what the agent did as children of the active span: one generation
 * per model turn and one tool observation per MCP call, with their real timing.
 */
export function recordAgentTrace(agentTrace: AgentTrace, model: string): void {
  for (const turn of agentTrace.turns) {
    startObservation(
      `model-turn-${turn.index + 1}`,
      {
        model: turn.model ?? model,
        usageDetails: {
          input: turn.usage.input,
          output: turn.usage.output,
          cache_read_input_tokens: turn.usage.cacheRead,
          cache_creation_input_tokens: turn.usage.cacheWrite,
        },
        output: turn.text ? turn.text.slice(0, 4000) : undefined,
        metadata: { toolCallIds: turn.toolCallIds },
      },
      { asType: "generation", startTime: new Date(turn.startMs) },
    ).end(new Date(turn.endMs));
  }
  for (const call of agentTrace.mcpCalls) {
    startObservation(
      call.tool,
      {
        input: call.args,
        output: call.responsePreview,
        metadata: {
          responseBytes: call.responseBytes,
          latencyMs: call.endMs - call.startMs,
        },
        ...(call.ok
          ? {}
          : { level: "ERROR" as const, statusMessage: call.error }),
      },
      { asType: "tool", startTime: new Date(call.startMs) },
    ).end(new Date(call.endMs));
  }
}

export function attemptScores(a: Attempt) {
  const scores: {
    name: string;
    value: number | string;
    dataType?: "NUMERIC" | "CATEGORICAL" | "BOOLEAN";
    comment?: string;
  }[] = [
    {
      name: "correct",
      value: a.outcome === "correct" ? 1 : 0,
      dataType: "BOOLEAN",
      comment: a.gradeDetail ?? undefined,
    },
    { name: "outcome", value: a.outcome, dataType: "CATEGORICAL" },
    { name: "mcp_calls", value: a.mcpCalls, dataType: "NUMERIC" },
    { name: "mcp_bytes", value: a.mcpBytes, dataType: "NUMERIC" },
    { name: "turns", value: a.numTurns, dataType: "NUMERIC" },
    { name: "duration_s", value: a.wallTimeS, dataType: "NUMERIC" },
  ];
  if (a.costUsd !== null) {
    scores.push({
      name: "cost_usd",
      value: a.costUsd,
      dataType: "NUMERIC",
      comment: a.costSource,
    });
  }
  return scores;
}
