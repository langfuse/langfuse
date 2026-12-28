import {
  buildTopicSummaryRequest,
  generateTopicText,
  getTopicsModels,
  prepareAssembledTopicTranscript,
  renderStoredTopicText,
  topicSummaryOutputError,
} from "@langfuse/shared/topics/server";
import {
  stripLeadingTopicLabel,
  topicFacetLabelValues,
  topicProcessingConfigSchema,
  type TopicFacetOutputDefinition,
} from "@langfuse/shared/topics";
import {
  getTraceByIdFromEventsTable,
  logger,
} from "@langfuse/shared/src/server";
import { loadTraceTranscript } from "@/src/features/events/server/loadTraceTranscript";

/** What one test run shows for one trace. */
export type TopicFacetTestResult =
  | {
      status: "done";
      outcome: "applicable" | "not_applicable" | "insufficient_input";
      summary: string;
      label: string | null;
      notes: string;
    }
  | { status: "skipped" | "failed"; reason: string };

type FacetOutput = {
  notes?: string;
  summary: string;
  status: "applicable" | "not_applicable" | "insufficient_input";
  label?: string | null;
};

const DRAFT_KEY = "draft";

/** Summarizes one trace with an unsaved facet, as a trace-level evaluator test does; nothing is stored. */
export async function testTopicFacet(input: {
  projectId: string;
  prompt: string;
  outputDefinition: TopicFacetOutputDefinition | null;
  traceId: string;
  timestamp: Date;
}): Promise<TopicFacetTestResult> {
  const models = await getTopicsModels(input.projectId);
  if (!models)
    return {
      status: "failed",
      reason: "Pick a summary model in Topics settings first.",
    };
  const trace = await getTraceByIdFromEventsTable({
    traceId: input.traceId,
    projectId: input.projectId,
    fromTimestamp: input.timestamp,
    excludeInputOutput: true,
    excludeMetadata: true,
  });
  const { transcript, executionIssues, cutoff, tooLarge } =
    await loadTraceTranscript({
      projectId: input.projectId,
      traceId: input.traceId,
      timestamp: trace?.timestamp ?? input.timestamp,
      context: "other",
      checkSizeLimit: { trace },
    });
  if (tooLarge || cutoff)
    return { status: "skipped", reason: "This trace is too large to test." };
  if (!transcript || !prepareAssembledTopicTranscript(transcript).hasContent)
    return { status: "skipped", reason: "This trace has no content to test." };
  const { text } = renderStoredTopicText(transcript, executionIssues ?? []);
  const request = buildTopicSummaryRequest(
    [
      {
        key: DRAFT_KEY,
        builtIn: false,
        facet: {
          projectId: input.projectId,
          facetId: DRAFT_KEY,
          version: 0,
          prompt: input.prompt,
          outputDefinition: input.outputDefinition,
          createdAt: new Date().toISOString(),
        },
      },
    ],
    text,
    topicProcessingConfigSchema.parse({}),
  );
  let output: FacetOutput | undefined;
  try {
    const generated = await generateTopicText({
      model: models.summary,
      ...request,
    });
    output = (generated.output as Record<string, FacetOutput>)[DRAFT_KEY];
  } catch (error) {
    logger.warn("Topics facet test call failed", {
      projectId: input.projectId,
      error,
    });
    return { status: "failed", reason: "The model call failed. Try again." };
  }
  if (!output)
    return { status: "failed", reason: "The model returned no answer." };
  const summary = output.summary.trim();
  if (
    topicSummaryOutputError(
      output,
      topicFacetLabelValues(input.outputDefinition),
    )
  )
    return {
      status: "failed",
      reason: "The model's answer did not fit the facet's format.",
    };
  // An applicable status without a description says nothing, as stored summaries treat it.
  const outcome =
    output.status === "applicable" && !summary
      ? "insufficient_input"
      : output.status;
  const applicable = outcome === "applicable";
  const label = applicable && output.label?.trim() ? output.label.trim() : null;
  return {
    status: "done",
    outcome,
    // Stored summaries drop a repeated label prefix the same way.
    summary: applicable
      ? stripLeadingTopicLabel(summary, label ? [label] : [])
      : "",
    label,
    notes: output.notes?.trim() ?? "",
  };
}
