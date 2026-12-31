import {
  ClickHouseResourceError,
  recordDistribution,
  recordIncrement,
} from "@langfuse/shared/src/server";
import type { ClaimRebaseReason } from "./continuity";
import { TopicsProviderUnavailable } from "./provider-error";

type TopicStage =
  | "execution"
  | "trace"
  | "summary"
  | "embedding"
  | "clustering"
  | "naming"
  | "assignment"
  | "clustering_step"
  | "storage";
export type TopicResult =
  | "generated"
  | "applicable"
  | "not_applicable"
  | "insufficient_input"
  | "empty_input"
  | "invalid_output"
  | "input_too_large"
  | "topics_found"
  | "no_topics"
  | "insufficient_data"
  | "no_applicable_summaries"
  | "assigned"
  | "outlier"
  | "name_conflict"
  | "name_kept"
  | "duplicate_name";
type TopicErrorReason =
  | TopicsProviderUnavailable["reason"]
  | "storage"
  | "numerical"
  | "input_too_large"
  | "definition_readback"
  | "assignment_visibility"
  | "unknown";

export type TopicClaimSkipReason =
  | "single_topic"
  | "incompatible"
  | "provisional"
  | "exploratory"
  | "collapsed"
  | "no_previous_topics"
  | ClaimRebaseReason;

type TopicClaim =
  | { applied: true }
  | { applied: false; reason: TopicClaimSkipReason };

export type TopicRefitMapMetrics = {
  /** One decision per map, or per label of a per-label map. */
  claims: TopicClaim[];
  /** Per decision, the traces that had a topic on the previous map: still in it, in another one, or in none. */
  traceMoves: {
    /** `unlabeled`: traces without a label on a per-label map, which no label's decision covers. */
    claim: TopicClaim | { applied: false; reason: "unlabeled" };
    kept: number;
    moved: number;
    unassigned: number;
  }[];
  perLabel: boolean;
  claimCounts?: {
    carried: number;
    added: number;
    driftSuccessors: number;
    retired: number;
  };
  /** Topics of this refit's own fit, before the claim rule; with topicCount it shows granularity lag. */
  freshTopicCount: number;
  topicCount: number;
  largestTopicShare: number;
  /** The rule behind each collapsed fit, and whether its map was published or a carried one kept. */
  collapsed: { rule: string; published: boolean }[];
};

/** Who has to act on a failure. Topics builds the request, so rejected input is ours; a trace over the size limit or unusable output from the customer's model is the customer's. */
export function topicFailureOwner(
  reason: string,
): "platform" | "upstream" | "customer" {
  if (
    [
      "authentication",
      "configuration",
      "rate_limit",
      "content_filter",
      "context_length_exceeded",
      "input_too_large",
      "invalid_output",
    ].includes(reason)
  )
    return "customer";
  if (["timeout", "provider_error"].includes(reason)) return "upstream";
  return "platform";
}

/** The failure reason of an error, from its type; unrecognized errors keep the fallback. */
function topicErrorReason(
  error: unknown,
  fallbackReason: TopicErrorReason = "unknown",
): TopicErrorReason {
  let reason: TopicErrorReason =
    error instanceof TopicsProviderUnavailable ? error.reason : fallbackReason;
  if (!(error instanceof Error)) return reason;
  if (
    [
      "AI_NoObjectGeneratedError",
      "AI_NoOutputGeneratedError",
      "ZodError",
    ].includes(error.name)
  )
    reason = "invalid_output";
  if (["AbortError", "TimeoutError"].includes(error.name)) reason = "timeout";
  if (error.name === "TopicInputTooLarge") reason = "input_too_large";
  if (error.name === "TopicDefinitionReadbackError")
    reason = "definition_readback";
  if (error.name === "TopicAssignmentVisibilityError")
    reason = "assignment_visibility";
  if (
    [
      "PrismaClientKnownRequestError",
      "PrismaClientUnknownRequestError",
      "PrismaClientInitializationError",
      "PrismaClientRustPanicError",
      "ClickHouseError",
    ].includes(error.name)
  )
    reason = "storage";
  if (ClickHouseResourceError.is(error))
    reason = error.errorType === "TIMEOUT" ? "timeout" : "storage";
  return reason;
}

/** Provider errors and model output decide by reason; any other error, such as our own timeout, is ours. */
function topicErrorOwner(
  error: unknown,
  reason: TopicErrorReason,
): "platform" | "upstream" | "customer" {
  return error instanceof TopicsProviderUnavailable ||
    reason === "input_too_large" ||
    reason === "invalid_output"
    ? topicFailureOwner(reason)
    : "platform";
}

// Statuses with their own operational meaning; exact codes are on the span.
const COUNTED_HTTP_STATUSES = new Set([400, 401, 403, 429]);

/** Which feature a model call serves: the merge judge and parent topics run on the naming model. */
export type TopicModelCallKind =
  | "summary"
  | "embedding"
  | "naming"
  | "merge_judge"
  | "hierarchy";

export type TopicSummaryTags = {
  attempt: "first" | "retry";
  facet_bucket: "le_6" | "7_8" | "gt_8";
};

/** Provider usage is counted per call, before local validation or persistence. */
export function recordTopicTokenUsage(
  stage: "summary" | "embedding" | "naming",
  usage: { input?: number; output?: number },
  call: TopicModelCallKind = stage,
  summary?: TopicSummaryTags,
): void {
  for (const [direction, tokens] of Object.entries(usage)) {
    const tags = { stage, call, direction, ...summary };
    if (
      typeof tokens === "number" &&
      Number.isSafeInteger(tokens) &&
      tokens >= 0
    )
      recordIncrement("langfuse.topics.tokens", tokens, tags);
    else recordIncrement("langfuse.topics.token_usage_missing", 1, tags);
  }
}

/** Counts every provider request with a bounded status tag. */
export function recordTopicModelCall(
  stage: "summary" | "embedding" | "naming",
  adapter: string,
  outcome: { httpStatus?: number; reason?: string },
  call: TopicModelCallKind = stage,
  summary?: TopicSummaryTags & { provider_attempt: "first" | "retry" },
): void {
  const { httpStatus = 0, reason } = outcome;
  let status = reason ?? "ok";
  if (COUNTED_HTTP_STATUSES.has(httpStatus)) status = String(httpStatus);
  else if (httpStatus >= 400 && httpStatus < 500) status = "4xx";
  else if (httpStatus >= 500 && httpStatus < 600) status = "5xx";
  recordIncrement("langfuse.topics.llm_calls", 1, {
    stage,
    call,
    adapter,
    status,
    ...summary,
  });
  if (reason === "context_length_exceeded") {
    recordIncrement("langfuse.topics.context_length_exceeded", 1, {
      stage,
      adapter,
    });
  }
}

/** Request body size of one model call, counted when it is sent, whether or not it succeeds. */
export function recordTopicRequestBytes(
  stage: "summary" | "embedding" | "naming",
  adapter: string,
  bytes: number,
  call: TopicModelCallKind = stage,
): void {
  recordDistribution("langfuse.topics.llm_request_bytes", bytes, {
    stage,
    call,
    adapter,
    unit: "bytes",
  });
}

/** One cost estimate from the user's click to its end, queue wait included; the count per outcome is the success rate. */
/** Estimates are rare, so per-project and per-org tags stay low-cardinality. */
export function recordTopicCostEstimate(
  outcome: "done" | "failed" | "superseded",
  startedAt: number,
  tenant: { projectId: string; orgId: string | undefined },
  per1000TracesUsd?: number,
): void {
  const tags = {
    projectId: tenant.projectId,
    ...(tenant.orgId && { orgId: tenant.orgId }),
  };
  recordDistribution(
    "langfuse.topics.cost_estimate_duration_ms",
    Date.now() - startedAt,
    { ...tags, outcome, unit: "milliseconds" },
  );
  if (per1000TracesUsd !== undefined)
    recordDistribution(
      "langfuse.topics.cost_estimate_per_1000_traces_usd",
      per1000TracesUsd,
      tags,
    );
}

/** One instance per execution attempt prevents nested catches counting an error twice. */
export class TopicMetrics {
  private readonly reportedErrors = new WeakSet<object>();
  private summaryTags?: TopicSummaryTags;

  /** `tags` go on every stage metric, e.g. first attempt versus retry. */
  constructor(private readonly tags: Record<string, string> = {}) {}

  execution(
    outcome: "started" | "completed" | "completed_with_errors" | "failed",
  ): void {
    recordIncrement("langfuse.topics.executions", 1, { outcome });
  }

  result(
    stage: TopicStage,
    result: TopicResult,
    count = 1,
    // Summary outcomes say whether the model or a local rule decided, and for which facet.
    tags: { source?: "model" | "rule"; facet?: string } = {},
  ): void {
    if (count > 0)
      recordIncrement("langfuse.topics.results", count, {
        ...this.tags,
        stage,
        result,
        ...tags,
      });
  }

  /** Summary input size per format: the rendered text sent, and the JSON projection it replaced. */
  summaryInputCharacters(
    format: "text" | "json",
    characters: number,
    overLimit?: boolean,
  ): void {
    recordDistribution("langfuse.topics.summary_input_characters", characters, {
      ...this.tags,
      format,
      ...(overLimit !== undefined && { over_limit: String(overLimit) }),
    });
  }

  /** Approximate tokens of the text sent, from the cost estimate's characters-per-token ratio. */
  summaryInputEstimatedTokens(tokens: number): void {
    recordDistribution(
      "langfuse.topics.summary_input_estimated_tokens",
      tokens,
      this.tags,
    );
  }

  /** One request per trace attempt, regardless of retries inside the provider loop. */
  summaryRequest(
    facets: number,
    customFacets: number,
    maps: number,
  ): TopicSummaryTags {
    let bucket: TopicSummaryTags["facet_bucket"] = "le_6";
    if (facets > 8) bucket = "gt_8";
    else if (facets > 6) bucket = "7_8";
    const tags: TopicSummaryTags = {
      attempt: this.tags.attempt === "retry" ? "retry" : "first",
      facet_bucket: bucket,
    };
    this.summaryTags = tags;
    recordDistribution("langfuse.topics.summary_facet_count", facets, tags);
    recordDistribution(
      "langfuse.topics.summary_custom_facet_count",
      customFacets,
      tags,
    );
    recordDistribution("langfuse.topics.summary_map_count", maps, tags);
    return tags;
  }

  /** One fit of a rule's map, whether nightly, from setup or a manual refresh. */
  ruleFit(
    outcome: string,
    trigger: "automatic" | "manual",
    durationMs?: number,
    failure?: unknown,
  ): void {
    const tags = {
      outcome,
      trigger,
      // An interrupted fit has no failure, so it is ours.
      ...(outcome === "failed" || outcome === "interrupted"
        ? { owner: topicErrorOwner(failure, topicErrorReason(failure)) }
        : {}),
    };
    recordIncrement("langfuse.topics.rule_fits", 1, tags);
    if (durationMs === undefined) return;
    recordDistribution("langfuse.topics.rule_fit_duration_ms", durationMs, {
      outcome,
      trigger,
      unit: "milliseconds",
    });
  }

  /** Per-refit claim decision, topic transitions, and published map shape. */
  refitMap(input: TopicRefitMapMetrics): void {
    const per_label = String(input.perLabel);
    const claimTags = (
      claim: TopicRefitMapMetrics["traceMoves"][number]["claim"],
    ) => ({
      applied: String(claim.applied),
      per_label,
      ...(claim.applied ? {} : { reason: claim.reason }),
    });
    for (const claim of input.claims)
      recordIncrement("langfuse.topics.refit_claim", 1, claimTags(claim));
    for (const { claim, ...counts } of input.traceMoves)
      for (const [result, count] of Object.entries(counts))
        if (count > 0)
          recordIncrement("langfuse.topics.refit_traces", count, {
            ...claimTags(claim),
            result,
          });
    const claimApplied = String(input.claims.some((claim) => claim.applied));
    if (input.claimCounts) {
      const actions = [
        ["carried", input.claimCounts.carried],
        ["added", input.claimCounts.added],
        ["drift_successor", input.claimCounts.driftSuccessors],
        ["retired", input.claimCounts.retired],
      ] as const;
      for (const [action, count] of actions) {
        if (count > 0)
          recordIncrement("langfuse.topics.refit_claim_topics", count, {
            action,
          });
      }
    }
    recordDistribution("langfuse.topics.refit_topic_count", input.topicCount, {
      claim_applied: claimApplied,
    });
    recordDistribution(
      "langfuse.topics.refit_fresh_topic_count",
      input.freshTopicCount,
      { claim_applied: claimApplied },
    );
    recordDistribution(
      "langfuse.topics.refit_largest_topic_share",
      input.largestTopicShare,
      { claim_applied: claimApplied },
    );
    for (const { rule, published } of input.collapsed)
      recordIncrement("langfuse.topics.refit_collapsed", 1, {
        rule,
        published: String(published),
        per_label,
      });
  }

  clusteringWorkload(vectors: number, dimensions: number): void {
    const tags = { dimensions: String(dimensions) };
    recordIncrement("langfuse.topics.clustering_vectors", vectors, tags);
    recordDistribution("langfuse.topics.clustering_cohort_size", vectors, tags);
  }

  /** Native fit step durations, tagged by step, apart from the total clustering stage. */
  clusteringSteps(steps: Record<string, number>, outcome: string): void {
    for (const [step, durationMs] of Object.entries(steps))
      recordDistribution("langfuse.topics.stage_duration_ms", durationMs, {
        ...this.tags,
        stage: "clustering_step",
        step,
        outcome,
        unit: "milliseconds",
      });
  }

  async measure<T>(
    stage: TopicStage,
    action: () => Promise<T>,
    fallbackReason: TopicErrorReason = "unknown",
  ): Promise<T> {
    const startedAt = performance.now();
    let outcome = "success";
    const summary = stage === "summary" ? this.summaryTags : undefined;
    let invalidOutput = false;
    try {
      return await action();
    } catch (error) {
      outcome = "failed";
      if (summary) invalidOutput = topicErrorReason(error) === "invalid_output";
      this.error(stage, error, fallbackReason);
      throw error;
    } finally {
      recordDistribution(
        "langfuse.topics.stage_duration_ms",
        performance.now() - startedAt,
        {
          ...this.tags,
          stage,
          outcome,
          unit: "milliseconds",
          // Count invalid responses once, even if several facets failed validation.
          ...(summary && { ...summary, invalid_output: String(invalidOutput) }),
        },
      );
    }
  }

  error(
    stage: TopicStage,
    error: unknown,
    fallbackReason: TopicErrorReason = "unknown",
  ): void {
    if (error && typeof error === "object") {
      if (this.reportedErrors.has(error)) return;
      this.reportedErrors.add(error);
    }
    const reason = topicErrorReason(error, fallbackReason);
    recordIncrement("langfuse.topics.errors", 1, {
      ...this.tags,
      stage,
      reason,
      owner: topicErrorOwner(error, reason),
    });
  }
}
