import { createHash } from "node:crypto";
import { prisma } from "@langfuse/shared/src/db";
import {
  assembleTranscriptContext,
  getTopicCostEstimateEventStream,
  getTopicCostEstimateSample,
  getTracingReadinessSettings,
  logger,
  orderObservations,
  TRACE_TRANSCRIPT_MAX_CHARACTERS,
  type EventsDispatchEventRow,
} from "@langfuse/shared/src/server";
import {
  getTopicsModels,
  prepareAssembledTopicTranscript,
  readTopicFacetTest,
  renderStoredTopicText,
  topicMatchingTraceIdsQuery,
  writeTopicFacetTest,
  type StoredTopicFacetTest,
} from "@langfuse/shared/topics/server";
import {
  TOPICS_FACET_TEST_MAX_TRACES,
  topicProcessingConfigSchema,
  type TopicFacetTestResult,
  type TopicFacetVersion,
} from "@langfuse/shared/topics";
import { toTraceEventObservation } from "../eventsDispatch/traceEvents";
import {
  DEFAULT_IDLE_MS,
  MAX_TRACE_BYTES,
  MAX_TRACE_ROWS,
} from "./costEstimate";
import { summarizeTopicTraceFacets, TopicInputTooLarge } from "./llm/models";
import { TopicsProviderUnavailable } from "./provider-error";
import { keyTopicTraceFacets } from "./summarizeAssembledTrace";
import { topicSummaryOutputError } from "./summaryResult";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
// Tests share the setup queue; traces not started by then are skipped.
const DEADLINE_MS = 2 * 60_000;
const CONCURRENCY = 3;

/** An error whose message is shown to the user. */
class FacetTestError extends Error {}

type FacetOutput = {
  summary: string;
  status: "applicable" | "not_applicable" | "insufficient_input";
  label?: string;
};
type TestTrace = {
  traceId: string;
  timestamp: string;
  minStart: number;
  maxStart: number;
};
type TraceOutcome = Omit<TopicFacetTestResult, "traceId" | "timestamp">;

const skipped = (reason: string): TraceOutcome => ({
  status: "skipped",
  summary: "",
  label: null,
  outcome: null,
  reason,
});
const failed = (reason: string): TraceOutcome => ({
  ...skipped(reason),
  status: "failed",
});

/** Maps one model answer or summarize error to what the test shows, as stored summaries would read. */
export function facetTestOutcome(
  result: { output: FacetOutput | undefined } | { error: unknown },
  categories: readonly string[] | undefined,
): TraceOutcome {
  if ("error" in result) {
    if (result.error instanceof TopicInputTooLarge)
      return skipped("This trace is too large to summarize.");
    if (result.error instanceof TopicsProviderUnavailable)
      return failed(result.error.message);
    return failed("The model call failed.");
  }
  const { output } = result;
  if (!output) return failed("The model's answer was missing this question.");
  const summary = output.summary.trim();
  // An applicable status without a description says nothing, as in stored summaries.
  if (output.status === "applicable" && !summary)
    return {
      status: "done",
      summary: "",
      label: null,
      outcome: "insufficient_input",
      reason: null,
    };
  if (topicSummaryOutputError(output, categories))
    return failed("The model's answer did not fit the question's format.");
  const applicable = output.status === "applicable";
  return {
    status: "done",
    summary: applicable ? summary : "",
    label: applicable && output.label?.trim() ? output.label.trim() : null,
    outcome: output.status,
    reason: null,
  };
}

/**
 * Runs an unsaved facet on a few traces and writes each result to the test's
 * Redis record as it finishes; nothing is persisted elsewhere.
 */
export async function runTopicFacetTest(
  projectId: string,
  testId: string,
  runId: string,
): Promise<void> {
  const loaded = await readTopicFacetTest(projectId, testId);
  if (!loaded || loaded.status !== "running" || loaded.runId !== runId) return;
  // A redelivered job starts from zero.
  const record: StoredTopicFacetTest = { ...loaded, total: 0, results: [] };
  if (!(await writeTopicFacetTest(projectId, record))) return;
  const deadline = Date.now() + DEADLINE_MS;

  try {
    const models = await getTopicsModels(projectId);
    if (!models)
      throw new FacetTestError(
        "Pick a summary model in Topics settings first.",
      );
    const { prompt, outputDefinition } = record.inputs;
    const version: TopicFacetVersion = {
      projectId,
      facetId: "draft",
      version: 0,
      prompt,
      outputDefinition,
      createdAt: new Date(record.startedAt).toISOString(),
    };
    const keyed = keyTopicTraceFacets([
      { name: "draft", version, builtIn: false },
    ]);
    const config = topicProcessingConfigSchema.parse({});
    const categories = outputDefinition?.labels?.categories;

    const traces = await selectTraces(projectId, record);
    record.total = traces.length;
    if (!(await writeTopicFacetTest(projectId, record))) return;

    const testTrace = async (trace: TestTrace): Promise<TraceOutcome> => {
      if (Date.now() > deadline) return skipped("The test ran out of time.");
      let rows: EventsDispatchEventRow[] = [];
      try {
        for await (const row of getTopicCostEstimateEventStream({
          projectId,
          traces: [trace],
        })) {
          rows.push(row);
          if (rows.length > MAX_TRACE_ROWS) break;
        }
      } catch (error) {
        logger.warn("Topics facet test could not read a trace", {
          projectId,
          error,
        });
        return failed("Could not read this trace.");
      }
      if (rows.length === 0)
        return skipped("No events were found for this trace.");
      if (rows.length > MAX_TRACE_ROWS)
        return skipped("This trace is too large to summarize.");
      const context = assembleTranscriptContext(
        orderObservations(rows.map(toTraceEventObservation)),
      );
      rows = [];
      if (
        !context?.transcript ||
        !prepareAssembledTopicTranscript(context.transcript).hasContent
      )
        return skipped("This trace has no content to summarize.");
      if (JSON.stringify(context).length > TRACE_TRANSCRIPT_MAX_CHARACTERS)
        return skipped("This trace is too large to summarize.");
      const { text } = renderStoredTopicText(
        context.transcript,
        context.executionIssues,
      );
      try {
        const generated = await summarizeTopicTraceFacets(
          models,
          keyed,
          text,
          config,
          { source_trace_id: trace.traceId, facet_test_id: testId },
        );
        const output = (generated.output as Record<string, FacetOutput>)[
          keyed[0].key
        ];
        return facetTestOutcome({ output }, categories);
      } catch (error) {
        if (!(error instanceof TopicInputTooLarge))
          logger.warn("Topics facet test summary failed", { projectId, error });
        return facetTestOutcome({ error }, categories);
      }
    };

    // Workers share the record; a lost write means a newer run or expiry, so all stop.
    const pending = [...traces];
    let stopped = false;
    await Promise.all(
      Array.from(
        { length: Math.min(CONCURRENCY, pending.length) },
        async () => {
          for (let trace = pending.shift(); trace; trace = pending.shift()) {
            const outcome = await testTrace(trace);
            if (stopped) return;
            record.results.push({
              traceId: trace.traceId,
              timestamp: trace.timestamp,
              ...outcome,
            });
            if (!(await writeTopicFacetTest(projectId, record))) stopped = true;
          }
        },
      ),
    );
    if (stopped) return;

    record.status = "done";
    record.finishedAt = Date.now();
    await writeTopicFacetTest(projectId, record);
  } catch (error) {
    logger.error("Topics facet test failed", { projectId, error });
    record.status = "failed";
    record.finishedAt = Date.now();
    record.error =
      error instanceof FacetTestError
        ? error.message
        : "The test failed. Try again.";
    await writeTopicFacetTest(projectId, record);
  }
}

async function selectTraces(
  projectId: string,
  record: StoredTopicFacetTest,
): Promise<TestTrace[]> {
  const selection = record.inputs.traces;
  if (selection.type === "picked")
    return selection.traces
      .slice(0, TOPICS_FACET_TEST_MAX_TRACES)
      .map(({ id, timestamp }) => {
        const start = new Date(timestamp).getTime();
        // The trace timestamp is its first event; long agent runs can add events for up to a day after.
        return {
          traceId: id,
          timestamp,
          minStart: start - HOUR_MS,
          maxStart: start + DAY_MS,
        };
      });

  const now = new Date(record.startedAt);
  const { filter } = selection;
  const matching =
    filter.length === 0
      ? undefined
      : await topicMatchingTraceIdsQuery(
          {
            projectId,
            filter,
            from: new Date(now.getTime() - 7 * DAY_MS - HOUR_MS),
            to: now,
          },
          prisma,
        );
  if (matching === null) return [];
  const { traceIdleMs } = await getTracingReadinessSettings(projectId);
  const sample = await getTopicCostEstimateSample({
    projectId,
    idleMs: traceIdleMs ?? DEFAULT_IDLE_MS,
    now,
    limit: TOPICS_FACET_TEST_MAX_TRACES,
    seed: parseInt(
      createHash("sha256").update(record.runId).digest("hex").slice(0, 8),
      16,
    ),
    matching,
  });
  return sample
    .filter(
      (trace) =>
        trace.rows <= MAX_TRACE_ROWS && trace.eventBytes <= MAX_TRACE_BYTES,
    )
    .map(({ traceId, minStart, maxStart }) => ({
      traceId,
      timestamp: new Date(minStart).toISOString(),
      minStart,
      maxStart,
    }));
}
