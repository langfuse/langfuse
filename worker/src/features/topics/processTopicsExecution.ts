import Decimal from "decimal.js";
import type { Span } from "@opentelemetry/api";
import { setImmediate as yieldToEventLoop } from "node:timers/promises";
import pLimit from "p-limit";
import { LangfuseNotFoundError } from "@langfuse/shared";
import {
  getCurrentSpan,
  instrumentAsync,
  logger,
  traceException,
} from "@langfuse/shared/src/server";
import {
  readTopicExecution,
  writeTopicExecution,
  getTopicFacetVersion,
  listTopicFacets,
  writeTopicAssignments,
  readTopicAssignments,
  readUntilVisible,
  countTopicAssignmentSources,
  TopicAssignmentVisibilityError,
  readTopicRunTraceIds,
  createTopicRun,
  getTopicRun,
  getTopicRule,
  getTopicRuleMap,
  topicAnalysisCohort,
  readTopicMapAssignments,
  getTopicClusteringSummaries,
  getSampledTopicClusteringSummaries,
  type TopicClusteringSummary,
  summarizedTopicMatchesQuery,
  saveTopicRun,
  enqueueTopicWindowAssignment,
  checkUnsetTopicModelParams,
  getTopicsModels,
  type TopicsModels,
} from "@langfuse/shared/topics/server";
import {
  type TopicEmbeddingConfig,
  type TopicExecution,
  type TopicFacet,
  type TopicFacetVersion,
  type TopicRun,
  type TopicRule,
  type TopicFacetProgress,
  type TopicDefinition,
  type TopicTimeRange,
  primaryTopicLabel,
  reportedTopicSummaryState,
  sameTopicGeometry,
  topicFacetLabelValues,
  topicTimeRangeSchema,
  TOPICS_SLICE_MAX_TRACES,
} from "@langfuse/shared/topics";
import { prisma } from "@langfuse/shared/src/db";
import {
  nameTopicGroup,
  prepareTopicNamingGroup,
  type NamingConflict,
} from "./llm/models";
import {
  isRejectedConnection,
  pauseForRejectedConnection,
  TopicsProviderUnavailable,
} from "./provider-error";
import {
  buildTopicPrototypes,
  buildNamingEvidence,
  createTopicClassifier,
  retainPopulatedTopics,
  topicHash,
} from "./classifier";
import { topicAssignmentRows } from "./assignments";
import {
  fallbackIslandCoordinates,
  isSmallPartition,
  packDisjointLabelIslands,
  partitionClusterSettings,
  runTopicClustering,
  SINGLE_TOPIC_PARTITION_SIZE,
  TopicsFitKilled,
  TopicsFitTimeout,
  type TopicFitProfile,
  topicClusterSettings,
  TOPICS_NUMERIC_VERSION,
} from "./numeric";
import { env } from "../../env";
import { topicRefitsStopping } from "./refitShutdown";
import {
  carryClaimedTopics,
  type ClaimBase,
  type ClaimCarryCounts,
  type ClaimTopicState,
  collapsedFit,
  COLLAPSE_CHECK_VERSION,
  type CollapsedFit,
  evaluateClaimBase,
  matchTopicContinuity,
} from "./continuity";
import { createEventLoopYielder } from "./event-loop";
import { mergeDuplicateLeaves, type MergeVerdict } from "./mergeJudge";
import { buildTopicHierarchy } from "./hierarchy";
import {
  TopicMetrics,
  type TopicClaimSkipReason,
  type TopicRefitMapMetrics,
} from "./metrics";

/** Where a fit's run and assignments belong. */
type FitScope = Pick<
  TopicExecution["input"],
  | "projectId"
  | "embeddingConfig"
  | "timeRange"
  | "exploratory"
  | "minimumTraceCount"
> &
  Partial<Pick<TopicExecution["input"], "analysis">> & {
    /** Rule of a continuous map; null for a one-off snapshot. */
    ruleId: string | null;
    /** Execution of a one-off snapshot; null for a continuous map. */
    batchActionId: string | null;
    /** A setup fit on few or not yet all summaries; the next nightly refit replaces it. */
    provisional?: boolean;
    save: (phase: string) => Promise<void>;
  };
type AssignmentScope = Pick<FitScope, "projectId" | "embeddingConfig">;

// Admission policy for full-cohort fitting; excludes child-process and runtime overhead.
export const MAX_CLUSTERING_ROWS = 20_000;
// Share of a run's sources that must be readable before its map is published.
const ASSIGNMENT_COVERAGE = 0.99;
// Sized so a full cohort keeps the per-row room it had at 10,000 summaries.
const MAX_CLUSTERING_BYTES = 512 * 1024 * 1024;
/** Naming calls in flight per map; first maps and rebuilds name hundreds of topics. */
const NAMING_CONCURRENCY = 4;

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "Topics processing failed.";
class TopicsRefitStopped extends Error {}
/** Ends a rule refit between steps once the worker shuts down; called only before its topics are saved. */
function stopForShutdown(scope: Pick<FitScope, "ruleId">) {
  if (scope.ruleId !== null && topicRefitsStopping())
    throw new TopicsRefitStopped("Topics rule refit stopped for shutdown");
}
/** A deploy stops the worker and its fit process together; the run saved no topics yet. */
const interruptedByShutdown = (error: unknown) =>
  error instanceof TopicsRefitStopped ||
  (error instanceof TopicsFitKilled && topicRefitsStopping());
const isExecutionFailure = (error: unknown) =>
  error instanceof TopicsProviderUnavailable;
async function saveProgress(
  metrics: TopicMetrics,
  execution: TopicExecution,
  phase: string,
) {
  execution.phase = phase;
  await metrics.measure(
    "storage",
    () => writeTopicExecution(execution),
    "storage",
  );
}

function countSummaries(
  progress: TopicFacetProgress,
  summaries: TopicClusteringSummary[],
) {
  progress.counts.complete = summaries.filter(
    (row) => row.state === "complete",
  ).length;
  progress.counts.nonApplicable = summaries.filter(
    (row) => row.state === "not_applicable",
  ).length;
  progress.counts.insufficientInput = summaries.filter(
    (row) => reportedTopicSummaryState(row.state) === "insufficient_input",
  ).length;
}

function summaryTimeRange(summaries: TopicClusteringSummary[]): TopicTimeRange {
  let from = Infinity;
  let to = -Infinity;
  for (const summary of summaries) {
    const timestamp = Date.parse(summary.unitStartTime);
    from = Math.min(from, timestamp);
    to = Math.max(to, timestamp + 1);
  }
  return topicTimeRangeSchema.parse({ from: new Date(from), to: new Date(to) });
}

async function assignSummaries(
  metrics: TopicMetrics,
  scope: AssignmentScope,
  facet: TopicFacetVersion,
  progress: TopicFacetProgress,
  summaries: TopicClusteringSummary[],
  run: TopicRun,
  coordinates: Map<string, [number, number]> = new Map(),
  createdAt = new Date().toISOString(),
) {
  return instrumentAsync(
    { name: "topics.assignment", traceScope: "topics" },
    (span) => {
      span.setAttribute("langfuse.topics.summaries", summaries.length);
      return metrics.measure("assignment", async () => {
        let assignedCount = 0;
        const sources = new Set<string>();
        const topicByTrace = new Map<string, string | null>();
        // Keep classification scratch bounded; one insert per batch keeps parts large.
        for (let start = 0; start < summaries.length; start += 10_000) {
          const batch = summaries.slice(start, start + 10_000);
          const rows: ReturnType<typeof topicAssignmentRows> = [];
          for (let offset = 0; offset < batch.length; offset += 64) {
            rows.push(
              ...topicAssignmentRows({
                projectId: scope.projectId,
                facet: { facetId: facet.facetId, version: facet.version },
                embeddingConfig: scope.embeddingConfig,
                summaries: batch.slice(offset, offset + 64),
                run,
                ruleId: run.ruleId ?? null,
                origin: "initial",
                createdAt,
                coordinates,
              }),
            );
            await yieldToEventLoop();
          }
          await metrics.measure(
            "storage",
            () => writeTopicAssignments(rows),
            "storage",
          );
          for (const row of rows) {
            sources.add(JSON.stringify([row.traceId, row.sessionId]));
            if (row.traceId !== null)
              topicByTrace.set(row.traceId, row.topicId);
          }
          assignedCount += rows.filter((row) => row.topicId !== null).length;
          await yieldToEventLoop();
        }
        // Publish once nearly every source is readable; the rest appear as the replica catches up.
        const required = Math.ceil(ASSIGNMENT_COVERAGE * sources.size);
        const visible =
          required === 0
            ? 0
            : await readUntilVisible(
                "assignments",
                { projectId: scope.projectId, runId: run.id },
                () =>
                  countTopicAssignmentSources(
                    scope.projectId,
                    { facetId: facet.facetId, version: facet.version },
                    run.id,
                    summaryTimeRange(summaries),
                  ),
                (count) => count >= required,
              );
        if (visible < required)
          throw new TopicAssignmentVisibilityError(
            `Topic assignments are not fully visible (${visible} of ${sources.size} sources); map publication is deferred.`,
          );
        progress.counts.assigned = assignedCount;
        progress.counts.outlier = summaries.length - assignedCount;
        metrics.result("assignment", "assigned", progress.counts.assigned);
        metrics.result("assignment", "outlier", progress.counts.outlier);
        return topicByTrace;
      });
    },
  );
}

/** Where a fit spent its time, on its span and the step-duration metric. */
function recordFitProfile(
  span: Span,
  metrics: TopicMetrics,
  profile: TopicFitProfile,
  outcome: "success" | "timeout",
) {
  metrics.clusteringSteps(profile.steps, outcome);
  span.setAttributes({
    ...Object.fromEntries(
      Object.entries(profile.steps).map(([step, durationMs]) => [
        `langfuse.topics.clustering.step.${step}_ms`,
        durationMs,
      ]),
    ),
    "langfuse.topics.clustering.wall_ms": Math.round(profile.wallMs),
    ...(profile.cpuMs !== null
      ? { "langfuse.topics.clustering.cpu_ms": profile.cpuMs }
      : {}),
    ...(profile.cpuModel
      ? { "langfuse.topics.clustering.cpu_model": profile.cpuModel }
      : {}),
    "langfuse.topics.clustering.cores": profile.cores,
  });
}

// Continued maps keep every previous topic and add only novel fit topics.
function evaluateClaimCarry(
  previous: TopicRun | null,
  compatiblePrevious: boolean,
): { applied: true } | { applied: false; reason: TopicClaimSkipReason } {
  if (previous === null)
    return { applied: false, reason: "no_previous_topics" };
  if (!compatiblePrevious) return { applied: false, reason: "incompatible" };
  if (previous.topics.length === 0)
    return { applied: false, reason: "no_previous_topics" };
  // A small-sample map is replaced by the next standard fit, not carried.
  if (previous.config.provisional)
    return { applied: false, reason: "provisional" };
  if (previous.config.exploratory)
    return { applied: false, reason: "exploratory" };
  // Carried only when known not collapsed: finer topics inside a collapsed map's few large ones count as claimed.
  if (previous.config.collapsed !== false)
    return { applied: false, reason: "collapsed" };
  return { applied: true };
}

/**
 * The previous run as one label's map: that label's topics, collapse marker and claim entries, so the claim
 * rule decides each label like a global map.
 */
function labelMap(
  previous: TopicRun,
  label: string,
  rows: number,
  exploratory: boolean,
): TopicRun {
  const entry = (key: string) =>
    (previous.config[key] as Record<string, unknown> | undefined)?.[label];
  const base = entry("claimBase") as { cohort?: unknown } | undefined;
  const sizeRule = (size: number, small: boolean) => {
    if (size < SINGLE_TOPIC_PARTITION_SIZE) return 0;
    return small ? 1 : 2;
  };
  return {
    ...previous,
    topics: previous.topics.filter(
      (topic) => primaryTopicLabel(topic.labels) === label,
    ),
    config: {
      ...previous.config,
      collapsed: entry("collapsedPartitions"),
      claimBase: base,
      claimState: entry("claimState"),
      // A label that outgrew the size rule of its base is a small-sample map: the larger fit replaces it.
      exploratory:
        previous.config.exploratory === true ||
        (typeof base?.cohort === "number" &&
          sizeRule(base.cohort, isSmallPartition(base.cohort, false)) <
            sizeRule(rows, isSmallPartition(rows, exploratory))),
    },
  };
}

/** Resolves whether a refit carries the previous map or rebases onto a publishable fresh fit. */
function resolveClaim(input: {
  scope: FitScope;
  facet: TopicFacetVersion;
  runId: string;
  /** The label of a per-label map's partition, whose map `previous` then is; null for a global map. */
  label: string | null;
  previous: TopicRun | null;
  compatiblePrevious: boolean;
  fittedRows: number;
  numericVersion: string;
  freshTopics: number | null;
  publishableFreshFit: boolean;
}): {
  claim: ReturnType<typeof evaluateClaimCarry>;
  claimBase: ClaimBase | undefined;
  /** A carried map was replaced by this fresh fit. */
  rebased?: true;
  /** Carried through an unusable fit before the current collapse check judged it. */
  unchecked?: true;
} {
  const {
    scope,
    facet,
    runId,
    label,
    previous,
    compatiblePrevious,
    fittedRows,
    numericVersion,
    freshTopics,
    publishableFreshFit,
  } = input;
  const eligibility = evaluateClaimCarry(previous, compatiblePrevious);
  const freshBase: ClaimBase = { cohort: fittedRows, runId, numericVersion };
  if (!eligibility.applied || previous === null)
    return { claim: eligibility, claimBase: freshBase };

  // A merged leaf counts once per leaf it holds, so merges don't read as granularity lag.
  const previousTopics = previous.topics.reduce(
    (count, topic) =>
      count +
      1 +
      ((topic.metadata.merge as { from?: string[] } | undefined)?.from
        ?.length ?? 0),
    0,
  );
  const decision = evaluateClaimBase({
    previousRunId: previous.id,
    previousConfig: previous.config,
    fittedRows,
    numericVersion,
    previousTopics,
    freshTopics,
  });
  if (decision.carry) return { claim: eligibility, claimBase: decision.base };
  // Never rebase onto an empty or few-topics fit; keep carrying and retry on the next refit.
  if (!publishableFreshFit)
    return {
      claim: { applied: true },
      claimBase: decision.previousBase ?? undefined,
      ...(decision.reason === "collapse_unchecked" && { unchecked: true }),
    };

  logger.info("Topics claim rule rebased map", {
    projectId: scope.projectId,
    ruleId: scope.ruleId,
    runId,
    previousRunId: previous.id,
    facetId: facet.facetId,
    facetVersion: facet.version,
    ...(label !== null ? { label } : {}),
    reason: decision.reason,
    fittedRows,
    previousTopics,
    freshTopics,
    baseCohort: decision.previousBase?.cohort ?? null,
    baseRunId: decision.previousBase?.runId ?? null,
    baseNumericVersion: decision.previousBase?.numericVersion ?? null,
    numericVersion,
  });
  return {
    claim: { applied: false, reason: decision.reason },
    claimBase: freshBase,
    rebased: true,
  };
}

/**
 * Carried labels of a per-label map without summaries in the window keep their topics: each counts a miss
 * until the retire rule ends it. Returns the kept topics and their labels' config entries.
 */
async function carryAbsentLabels(input: {
  scope: FitScope;
  facet: TopicFacetVersion;
  runId: string;
  /** Null for a global map or a first fit. */
  previous: TopicRun | null;
  presentLabels: (string | null)[];
  compatiblePrevious: boolean;
  exploratory: boolean;
}) {
  const { scope, facet, runId, previous, presentLabels } = input;
  const topics: TopicDefinition[] = [];
  const config = {
    collapsedPartitions: {} as Record<string, boolean>,
    claimBase: {} as Record<string, ClaimBase>,
    claimState: {} as Record<string, Record<string, ClaimTopicState>>,
  };
  const counts: ClaimCarryCounts = {
    carried: 0,
    added: 0,
    driftSuccessors: 0,
    retired: 0,
  };
  const labels = [
    ...new Set(
      (previous?.topics ?? []).flatMap(
        (topic) => primaryTopicLabel(topic.labels) ?? [],
      ),
    ),
  ].filter((label) => !presentLabels.includes(label));
  for (const label of labels) {
    const absent = labelMap(previous!, label, 0, input.exploratory);
    const eligibility = evaluateClaimCarry(absent, input.compatiblePrevious);
    let kept: TopicDefinition[] = [];
    if (eligibility.applied) {
      const carried = await carryClaimedTopics(
        [],
        [],
        absent.topics,
        (absent.config.claimState as
          | Record<string, ClaimTopicState>
          | undefined) ?? {},
        (topicVersionId) => topicVersionId,
      );
      kept = absent.topics.filter(({ topicId }) => topicId in carried.state);
      counts.carried += carried.counts.carried;
      counts.retired += carried.counts.retired;
      if (kept.length > 0) {
        config.collapsedPartitions[label] = false;
        config.claimBase[label] = absent.config.claimBase as ClaimBase;
        config.claimState[label] = carried.state;
      }
    }
    topics.push(...kept);
    logger.info("Topics label has no summaries in the window", {
      projectId: scope.projectId,
      ruleId: scope.ruleId,
      runId,
      facetId: facet.facetId,
      facetVersion: facet.version,
      label,
      previousTopics: absent.topics.length,
      keptTopics: kept.length,
      ...(!eligibility.applied ? { reason: eligibility.reason } : {}),
    });
  }
  return { topics, config, counts, labels: labels.length };
}

function largestTopicShare(groups: readonly { count: number }[]): number {
  let largest = 0;
  let assigned = 0;
  for (const group of groups) {
    assigned += group.count;
    if (group.count > largest) largest = group.count;
  }
  return assigned > 0 ? largest / assigned : 0;
}

/** Where the traces that had a topic on the previous map are now, by stable topic ID. */
function countTraceMoves(
  summaries: readonly TopicClusteringSummary[],
  previousTopicByTrace: ReadonlyMap<string, string>,
  topicByTrace: ReadonlyMap<string, string | null>,
) {
  const counts = { kept: 0, moved: 0, unassigned: 0 };
  for (const { traceId } of summaries) {
    const before = previousTopicByTrace.get(traceId ?? "");
    if (before === undefined) continue;
    const now = topicByTrace.get(traceId!) ?? null;
    if (now === null) counts.unassigned++;
    else if (now === before) counts.kept++;
    else counts.moved++;
  }
  return counts;
}

function recordRefitMapMetrics(
  metrics: TopicMetrics,
  input: TopicRefitMapMetrics,
): void {
  metrics.refitMap(input);
  const traces = (result: "kept" | "moved" | "unassigned") =>
    input.traceMoves.reduce((sum, counts) => sum + counts[result], 0);
  getCurrentSpan()?.setAttributes({
    "langfuse.topics.refit.traces_kept": traces("kept"),
    "langfuse.topics.refit.traces_moved": traces("moved"),
    "langfuse.topics.refit.traces_unassigned": traces("unassigned"),
    "langfuse.topics.refit.topic_count": input.topicCount,
    "langfuse.topics.refit.fresh_topic_count": input.freshTopicCount,
    "langfuse.topics.refit.largest_topic_share": input.largestTopicShare,
    "langfuse.topics.refit.collapsed": input.collapsed.some(
      ({ published }) => published,
    ),
  });
}

async function clusterFacet(
  metrics: TopicMetrics,
  models: TopicsModels,
  scope: FitScope,
  facet: TopicFacetVersion,
  definition: TopicFacet | undefined,
  progress: TopicFacetProgress,
  summaries: TopicClusteringSummary[],
  attempt: TopicRun | null,
  previousMap: TopicRun | null,
) {
  const facetName = definition?.name;
  // Parents are never fitted, carried or assigned: the leaf pipeline sees only leaves.
  const previousParents =
    previousMap?.topics.filter((topic) => topic.type === "parent") ?? [];
  const previousRun = previousMap && {
    ...previousMap,
    topics: previousMap.topics.filter((topic) => topic.type !== "parent"),
  };
  // Per label only when the facet asks for it; otherwise one fit across all summaries.
  const perLabel =
    topicFacetLabelValues(facet.outputDefinition).length > 0 &&
    definition?.outputConfig.clustering.mode === "per_label";
  // A map fit in the other clustering mode is not continued: the refit starts from scratch.
  const previous =
    (previousRun?.config.clusteringMode === "per_label") === perLabel
      ? previousRun
      : null;
  // A snapshot fits the summaries it has: below the standard minimum it clusters a small sample.
  const exploratory = scope.analysis
    ? summaries.length < topicClusterSettings(false).minimumCount
    : scope.exploratory;
  const numericConfig = {
    ...topicClusterSettings(
      exploratory,
      scope.minimumTraceCount,
      summaries.length,
    ),
    numericVersion: TOPICS_NUMERIC_VERSION,
  };
  const config = {
    ...numericConfig,
    exploratory,
    embeddingModel: scope.embeddingConfig.embeddingModel!,
    dimensions: scope.embeddingConfig.embeddingDimensions,
    classifierVersion: "original-cosine-loo95-eps1e-12-v3",
    // Serving classifies within the summary's label only for maps fit per label.
    ...(perLabel ? { clusteringMode: "per_label" } : {}),
    timeRange: {
      from: scope.timeRange.from.toISOString(),
      to: scope.timeRange.to.toISOString(),
    },
    // Keeps the analysis out of serving; see createTopicExecution.
    ...(scope.analysis ? { analysis: true } : {}),
    ...(scope.provisional ? { provisional: true } : {}),
    // Interrupted fits read it back to count the right trigger.
    ...(attempt?.config.refresh === true ? { refresh: true } : {}),
    ...(attempt?.config.manualRefresh === true ? { manualRefresh: true } : {}),
  };
  let run =
    attempt?.status === "pending"
      ? await saveTopicRun({ ...attempt, config })
      : await createTopicRun({
          projectId: scope.projectId,
          facetId: facet.facetId,
          facetVersion: facet.version,
          config,
          ruleId: scope.ruleId,
          batchActionId: scope.batchActionId,
        });
  progress.runId = run.id;
  // Persist the attempt and selected cohort before any terminal result or inference.
  await scope.save("clustering");
  if (summaries.length < numericConfig.minimumCount) {
    progress.outcome =
      summaries.length > 0 ? "insufficient_data" : "no_applicable_summaries";
    await saveTopicRun({
      ...run,
      status: "skipped",
      finishedAt: new Date().toISOString(),
    });
    metrics.result("clustering", progress.outcome);
    return;
  }
  run = await saveTopicRun({
    ...run,
    status: "running",
    startedAt: run.startedAt ?? new Date().toISOString(),
    finishedAt: null,
    error: null,
  });
  try {
    metrics.clusteringWorkload(
      summaries.length,
      scope.embeddingConfig.embeddingDimensions,
    );
    // A refit continues the previous map's layout, so traces still in the window keep their place.
    const previousCoordinates = new Map<string, [number, number]>();
    const previousTopicByTrace = new Map<string, string>();
    if (previous)
      for (const row of await readTopicMapAssignments(
        scope.projectId,
        { facetId: facet.facetId, version: facet.version },
        previous.id,
        topicTimeRangeSchema.parse(previous.config.timeRange),
      )) {
        if (row.traceId === null) continue;
        if (row.coordinates)
          previousCoordinates.set(row.traceId, row.coordinates);
        if (row.topicId !== null)
          previousTopicByTrace.set(row.traceId, row.topicId);
      }
    // Below a single-topic partition's size the previous positions may be its placeholder disc, not a layout.
    const previousLayout = (rows: TopicClusteringSummary[]) => {
      const layout = rows.map(
        (row) => previousCoordinates.get(row.traceId ?? "") ?? null,
      );
      return layout.filter(Boolean).length >= SINGLE_TOPIC_PARTITION_SIZE
        ? layout
        : undefined;
    };
    const fit = (
      rows: TopicClusteringSummary[],
      settings: Parameters<typeof runTopicClustering>[1],
      label?: string,
    ) =>
      instrumentAsync(
        { name: "topics.clustering", traceScope: "topics" },
        async (span) => {
          span.setAttributes({
            "langfuse.topics.clustering.vectors": rows.length,
            "langfuse.topics.clustering.dimensions":
              scope.embeddingConfig.embeddingDimensions,
            ...(label ? { "langfuse.topics.clustering.label": label } : {}),
          });
          try {
            stopForShutdown(scope);
            const result = await metrics.measure(
              "clustering",
              () =>
                runTopicClustering(
                  rows.map((row) => row.embedding),
                  settings,
                  previousLayout(rows),
                ),
              "numerical",
            );
            recordFitProfile(span, metrics, result.profile, "success");
            span.setAttribute(
              "langfuse.topics.clustering.status",
              result.status,
            );
            return result;
          } catch (error) {
            if (error instanceof TopicsFitTimeout)
              recordFitProfile(span, metrics, error.profile, "timeout");
            throw error;
          }
        },
      );
    const coordinates = new Map<string, [number, number]>();
    const setCoordinates = (
      rows: TopicClusteringSummary[],
      points: readonly [number, number][],
    ) =>
      rows.forEach((row, index) => {
        const point = points[index];
        if (typeof row.traceId === "string" && Array.isArray(point))
          coordinates.set(row.traceId, point);
      });
    const units: FitUnit[] = [];
    if (perLabel) {
      // Each label fits on its own and gets its own island on the map.
      const islands: { label: string; coordinates: [number, number][] }[] = [];
      const partitions = partitionSummariesByLabel(
        summaries,
        topicFacetLabelValues(facet.outputDefinition),
      );
      for (const partition of partitions) {
        const single = partition.summaries.length < SINGLE_TOPIC_PARTITION_SIZE;
        const settings = {
          ...partitionClusterSettings(partition.summaries.length, exploratory),
          numericVersion: TOPICS_NUMERIC_VERSION,
        };
        const numeric = single
          ? null
          : await fit(partition.summaries, settings, partition.label);
        islands.push({
          label: partition.label,
          coordinates:
            numeric?.coordinates ??
            fallbackIslandCoordinates(partition.summaries.length),
        });
        const built =
          numeric?.status === "no_topics"
            ? []
            : await retainPopulatedTopics(
                partition.summaries,
                (
                  await buildTopicPrototypes(
                    partition.summaries,
                    // A small label is one topic of all its summaries.
                    numeric?.labels ?? partition.summaries.map(() => 0),
                  )
                ).map((prototype) => ({
                  ...prototype,
                  id: topicHash([run.id, partition.label, prototype.id]).slice(
                    0,
                    48,
                  ),
                })),
              );
        units.push({
          label: partition.label,
          summaries: partition.summaries,
          prototypes: built.map((prototype) => ({
            ...prototype,
            labels: [partition.label],
          })),
          collapse: numeric ? collapsedFit(numeric.labels, true) : null,
          single,
        });
      }
      const packed = packDisjointLabelIslands(islands);
      for (const partition of partitions)
        setCoordinates(partition.summaries, packed.get(partition.label) ?? []);
    } else {
      const numeric = await fit(summaries, numericConfig);
      setCoordinates(summaries, numeric.coordinates);
      units.push({
        label: null,
        summaries,
        prototypes:
          numeric.status === "no_topics"
            ? []
            : (
                await retainPopulatedTopics(
                  summaries,
                  (await buildTopicPrototypes(summaries, numeric.labels)).map(
                    (prototype) => ({
                      ...prototype,
                      id: topicHash([run.id, prototype.id]).slice(0, 48),
                    }),
                  ),
                )
              ).map((prototype) => ({ ...prototype, labels: [] })),
        collapse: collapsedFit(numeric.labels),
        single: false,
      });
    }
    const prototypes = units.flatMap((unit) => unit.prototypes);
    const compatiblePrevious =
      previous !== null &&
      compatibleMap(scope.embeddingConfig, facet, previous);
    // A global map decides once; a per-label map decides label by label.
    const resolved = units.map((unit) => {
      const rows = unit.summaries.length;
      const unitPrevious =
        previous && unit.label !== null
          ? labelMap(previous, unit.label, rows, exploratory)
          : previous;
      const decision: ReturnType<typeof resolveClaim> = unit.single
        ? {
            claim: { applied: false, reason: "single_topic" },
            claimBase: {
              cohort: rows,
              runId: run.id,
              numericVersion: numericConfig.numericVersion,
            },
          }
        : resolveClaim({
            scope,
            facet,
            runId: run.id,
            label: unit.label,
            previous: unitPrevious,
            compatiblePrevious,
            fittedRows: rows,
            numericVersion: numericConfig.numericVersion,
            // A small-sample fit uses smaller clusters, so it finds more topics than a standard map ever had.
            freshTopics: (
              unit.label === null
                ? exploratory
                : isSmallPartition(rows, exploratory)
            )
              ? null
              : unit.prototypes.length,
            // A dominant topic can be in the data for good, so it must not hold a due rebase back:
            // the rebased map is published as collapsed and the next refit fits fresh.
            publishableFreshFit:
              unit.prototypes.length > 0 &&
              unit.collapse?.rule !== "few_topics",
          });
      if (unit.single && (unitPrevious?.topics.length ?? 0) > 1)
        logger.info("Topics label fell under the single-topic size", {
          projectId: scope.projectId,
          ruleId: scope.ruleId,
          runId: run.id,
          facetId: facet.facetId,
          label: unit.label,
          rows,
          previousTopics: unitPrevious!.topics.length,
        });
      if (unit.collapse)
        logger.info("Topics fit collapsed", {
          projectId: scope.projectId,
          ruleId: scope.ruleId,
          runId: run.id,
          facetId: facet.facetId,
          facetVersion: facet.version,
          ...(unit.label !== null ? { label: unit.label } : {}),
          ...unit.collapse,
          rows,
          carried: decision.claim.applied,
        });
      return { unit, previous: unitPrevious, ...decision };
    });
    const claims = resolved.map(({ claim }) => claim);
    const claimPrevious = claims.some((claim) => claim.applied);
    // The published map is collapsed only when it is this fit's; a carried map never is.
    const collapsedFits = resolved.flatMap(({ unit, claim }) =>
      unit.collapse
        ? [{ rule: unit.collapse.rule, published: !claim.applied }]
        : [],
    );
    const publishedCollapsed = ({ unit, claim }: (typeof resolved)[number]) =>
      !claim.applied && unit.collapse !== null;
    const absent = await carryAbsentLabels({
      scope,
      facet,
      runId: run.id,
      previous: perLabel ? previous : null,
      presentLabels: units.map((unit) => unit.label),
      compatiblePrevious,
      exploratory,
    });
    // Per-label maps keep the marker, base and state of each label under its name.
    const labelConfig = {
      collapsedPartitions: {
        ...Object.fromEntries(
          resolved.map((entry) => [
            entry.unit.label,
            publishedCollapsed(entry),
          ]),
        ),
        ...absent.config.collapsedPartitions,
      },
      claimBase: {
        ...Object.fromEntries(
          resolved.map(({ unit, claimBase }) => [unit.label, claimBase]),
        ),
        ...absent.config.claimBase,
      },
      claimState: { ...absent.config.claimState },
    };
    const absentTopics = absent.topics;
    const claimCounts = { ...absent.counts };
    const addClaimCounts = (counts: ClaimCarryCounts) => {
      for (const key of Object.keys(claimCounts) as (keyof ClaimCarryCounts)[])
        claimCounts[key] += counts[key];
    };
    if (scope.ruleId !== null) {
      const [only] = claims;
      getCurrentSpan()?.setAttributes({
        "langfuse.topics.claim.applied": claimPrevious,
        ...(claims.length === 1 && !only.applied
          ? { "langfuse.topics.claim.reason": only.reason }
          : {}),
      });
    }
    const refitMetrics = {
      claims,
      perLabel,
      collapsed: collapsedFits,
    };
    const traceMoves = (
      topicByTrace: Map<string, string | null>,
    ): TopicRefitMapMetrics["traceMoves"] => {
      const count = (rows: readonly TopicClusteringSummary[]) =>
        countTraceMoves(rows, previousTopicByTrace, topicByTrace);
      return [
        ...resolved.map(({ unit, claim }) => ({
          claim,
          ...count(unit.summaries),
        })),
        {
          claim: { applied: false, reason: "unlabeled" },
          ...count(
            perLabel
              ? summaries.filter(({ labels }) => !primaryTopicLabel(labels))
              : [],
          ),
        },
      ];
    };
    run = {
      ...run,
      config: {
        ...run.config,
        // A map carried before the current check judged it stays unchecked until a usable fit replaces it.
        collapseCheck: resolved.some((entry) => entry.unchecked)
          ? previous?.config.collapseCheck
          : COLLAPSE_CHECK_VERSION,
        ...(perLabel
          ? labelConfig
          : {
              collapsed: publishedCollapsed(resolved[0]),
              ...(resolved[0].claimBase
                ? { claimBase: resolved[0].claimBase }
                : {}),
            }),
      },
    };
    if (
      prototypes.length === 0 &&
      !claimPrevious &&
      absentTopics.length === 0
    ) {
      metrics.result("clustering", "no_topics");
      const topicByTrace = await assignSummaries(
        metrics,
        scope,
        facet,
        progress,
        summaries,
        run,
        coordinates,
      );
      await saveTopicRun({
        ...run,
        status: "completed",
        finishedAt: new Date().toISOString(),
      });
      if (scope.ruleId !== null)
        recordRefitMapMetrics(metrics, {
          ...refitMetrics,
          freshTopicCount: 0,
          topicCount: 0,
          largestTopicShare: 0,
          traceMoves: traceMoves(topicByTrace),
        });
      progress.outcome = "no_topics";
      return;
    }
    // Under the claim rule an empty fit counts as a miss for every carried topic.
    metrics.result(
      "clustering",
      prototypes.length > 0 ? "topics_found" : "no_topics",
    );
    const topicMetadata: Record<string, unknown> = perLabel
      ? { clusteringMode: "per_label" }
      : {};
    let candidates = prototypes.map((prototype) => ({
      topicVersionId: prototype.id,
      topicId: prototype.id,
      centroid: prototype.centroid,
      radius: prototype.radius,
      labels: prototype.labels,
      metadata: { ...topicMetadata },
    }));
    const ofUnit =
      (unit: FitUnit) =>
      ({ labels }: { labels: string[] }) =>
        unit.label === null || labels[0] === unit.label;
    if (claimPrevious) {
      const claimed: typeof candidates = [];
      for (const { unit, previous: unitPrevious, claim } of resolved) {
        if (!claim.applied || !unitPrevious) {
          claimed.push(...candidates.filter(ofUnit(unit)));
          continue;
        }
        const carried = await carryClaimedTopics(
          unit.summaries.map((summary) => summary.embedding),
          unit.prototypes,
          unitPrevious.topics,
          (unitPrevious.config.claimState as
            | Record<string, ClaimTopicState>
            | undefined) ?? {},
          (topicVersionId) => topicHash([run.id, topicVersionId]).slice(0, 48),
        );
        claimed.push(
          ...carried.candidates.map((candidate) => ({
            ...candidate,
            labels: unit.label === null ? [] : [unit.label],
            metadata: { ...candidate.metadata, ...topicMetadata },
          })),
        );
        addClaimCounts(carried.counts);
        // The next refit continues each carried topic's misses and peak share.
        if (unit.label !== null)
          labelConfig.claimState[unit.label] = carried.state;
        else
          run = {
            ...run,
            config: { ...run.config, claimState: carried.state },
          };
      }
      candidates = claimed;
      if (scope.ruleId !== null) {
        getCurrentSpan()?.setAttributes({
          "langfuse.topics.claim.carried": claimCounts.carried,
          "langfuse.topics.claim.added": claimCounts.added,
          "langfuse.topics.claim.drift_successors": claimCounts.driftSuccessors,
          "langfuse.topics.claim.retired": claimCounts.retired,
        });
      }
    }
    // Maps and labels the claim rule does not carry continue by membership.
    if (previous && claims.some((claim) => !claim.applied)) {
      const facetRef = { facetId: facet.facetId, version: facet.version };
      const previousTimeRange = topicTimeRangeSchema.parse(
        previous.config.timeRange,
      );
      const previousTraceIds = await readTopicRunTraceIds(
        scope.projectId,
        facetRef,
        previous.id,
        previousTimeRange,
        MAX_CLUSTERING_ROWS,
      );
      const previousMemberships: {
        traceId: string;
        topicVersionId: string | null;
      }[] = [];
      for (let start = 0; start < previousTraceIds.length; start += 1000) {
        const traceIds = previousTraceIds.slice(start, start + 1000);
        const previousAssignments = await readTopicAssignments(
          scope.projectId,
          facetRef,
          traceIds.map((traceId) => ({ traceId, sessionId: null })),
          previous.id,
          previousTimeRange,
        );
        for (const row of previousAssignments) {
          if (row.traceId !== null)
            previousMemberships.push({
              traceId: row.traceId,
              topicVersionId: row.topicVersionId,
            });
        }
      }
      const candidateMemberships: {
        traceId: string;
        topicVersionId: string | null;
      }[] = [];
      const yieldIfNeeded = createEventLoopYielder();
      const classify = labelClassifier(prototypes, perLabel);
      for (const summary of summaries) {
        if (summary.traceId === null)
          throw new Error("Topics processing requires a trace summary.");
        candidateMemberships.push({
          traceId: summary.traceId,
          topicVersionId: classify(summary),
        });
        const pause = yieldIfNeeded();
        if (pause) await pause;
      }
      if (!perLabel)
        candidates = matchTopicContinuity({
          previousTopics: previous.topics,
          candidateTopics: candidates,
          previousMemberships,
          candidateMemberships,
          exploratory,
          compatibleEmbeddingSpace: compatiblePrevious,
        });
      else {
        // Each label continues on its own, with the size rule its fit used.
        const continued: typeof candidates = [];
        for (const {
          unit: partition,
          previous: labelPrevious,
          claim,
        } of resolved) {
          const own = candidates.filter(ofUnit(partition));
          const previousTopics = labelPrevious?.topics ?? [];
          if (claim.applied) {
            continued.push(...own);
            continue;
          }
          if (partition.single) {
            // A small label's one topic continues the label's only previous topic.
            continued.push(
              ...own.map((candidate) => ({
                ...candidate,
                topicId:
                  previousTopics.length === 1
                    ? previousTopics[0].topicId
                    : candidate.topicId,
              })),
            );
            continue;
          }
          const previousIds = new Set(
            previousTopics.map((topic) => topic.topicVersionId),
          );
          const traceIds = new Set(
            partition.summaries.map((summary) => summary.traceId),
          );
          continued.push(
            ...matchTopicContinuity({
              previousTopics,
              candidateTopics: own,
              // Former outliers of this label count toward a candidate's shared population.
              previousMemberships: previousMemberships.filter((row) =>
                row.topicVersionId === null
                  ? traceIds.has(row.traceId)
                  : previousIds.has(row.topicVersionId),
              ),
              candidateMemberships: candidateMemberships.filter((row) =>
                traceIds.has(row.traceId),
              ),
              exploratory: isSmallPartition(
                partition.summaries.length,
                exploratory,
              ),
              compatibleEmbeddingSpace: compatiblePrevious,
            }),
          );
        }
        candidates = continued;
      }
    }
    const reused = new Map<string, TopicDefinition>();
    // Continued topics whose definition changed are named again with their previous name as context.
    const renamedFrom = new Map<string, TopicDefinition>();
    // A topic whose previous naming failed is named on shorter evidence.
    const shorterEvidence = new Set<string>();
    candidates = candidates.map((candidate) => {
      const old = previous?.topics.find(
        (topic) => topic.topicId === candidate.topicId,
      );
      if (compatiblePrevious && old?.metadata.namingFailure)
        shorterEvidence.add(candidate.topicVersionId);
      if (
        compatiblePrevious &&
        old &&
        !old.metadata.namingFailure &&
        sameTopicGeometry(old, candidate)
      ) {
        reused.set(old.topicVersionId, old);
        return {
          ...candidate,
          topicVersionId: old.topicVersionId,
          centroid: old.centroid,
          radius: old.radius,
        };
      }
      if (compatiblePrevious && old && !old.metadata.namingFailure)
        renamedFrom.set(candidate.topicVersionId, old);
      return candidate;
    });
    // Final version IDs also determine the serving classifier's distance ties.
    // Per-label maps gather each topic's examples and contrasts within its label.
    const evidence: Awaited<ReturnType<typeof buildNamingEvidence>> = [];
    for (const partition of perLabel
      ? partitionSummariesByLabel(
          summaries,
          topicFacetLabelValues(facet.outputDefinition),
        )
      : [{ label: null, summaries }])
      evidence.push(
        ...(await buildNamingEvidence(
          partition.summaries,
          await retainPopulatedTopics(
            partition.summaries,
            candidates
              .filter(
                (candidate) =>
                  partition.label === null ||
                  primaryTopicLabel(candidate.labels) === partition.label,
              )
              .map((candidate) => ({
                id: candidate.topicVersionId,
                centroid: candidate.centroid,
                radius: candidate.radius,
              })),
          ),
        )),
      );
    await scope.save("naming");
    let topics: TopicDefinition[] = [];
    const named: NamedTopics = new Map();
    for (const { name, description } of absentTopics)
      named.set(name.toLowerCase(), { name, description, summaries: [] });
    for (const group of evidence) {
      const retained = reused.get(group.id);
      if (retained)
        named.set(retained.name.toLowerCase(), {
          name: retained.name,
          description: retained.description,
          summaries: group.members.slice(0, 3).map((member) => member.summary),
        });
    }
    const nameGroup = async (group: (typeof evidence)[number]) => {
      const costDetails: Record<string, number> = {};
      const outcome = await instrumentAsync(
        { name: "topics.naming", traceScope: "topics" },
        (span) => {
          span.setAttributes({
            "langfuse.topics.group_id": group.id,
            "langfuse.topics.group_members": group.members.length,
          });
          return metrics.measure("naming", async () => {
            const prepared = await prepareTopicNamingGroup(
              {
                members: group.members,
                contrasts: group.contrasts.map((member, index) => ({
                  id: `c${index + 1}`,
                  summary: member.summary,
                })),
              },
              topicHash([run.id, group.id]),
              shorterEvidence.has(group.id),
            );
            const label = await nameGroupAvoidingConflicts(
              metrics,
              models,
              named,
              {
                ...prepared,
                facetName,
                categoryLabel:
                  primaryTopicLabel(
                    candidates.find(
                      (candidate) => candidate.topicVersionId === group.id,
                    )?.labels,
                  ) ?? undefined,
                previousTopic: renamedFrom.get(group.id),
              },
              {
                facet_id: facet.facetId,
                facet_name: facetName,
                facet_version: facet.version,
                execution_id: scope.batchActionId,
                rule_id: scope.ruleId,
                run_id: run.id,
                group_id: group.id,
                effective_member_count: group.count,
                selected_member_count: prepared.members.length,
              },
              (attemptCost) => {
                for (const [key, value] of Object.entries(attemptCost))
                  costDetails[key] = Decimal.add(
                    costDetails[key] ?? 0,
                    value,
                  ).toNumber();
              },
            );
            return {
              ...label,
              selectedMemberCount: prepared.members.length,
              namingSampled: prepared.sampled,
              representativeSummaries: label.evidenceSummaryIds.map((id) => {
                const { facetId, facetVersion, traceId, sessionId } =
                  prepared.members.find((member) => member.id === id)!.source;
                return {
                  facetId,
                  facetVersion,
                  traceId,
                  sessionId: traceId === null ? sessionId : null,
                };
              }),
            };
          });
        },
      ).then(
        (label) => ({ label, failure: null, error: null as unknown }),
        (error: unknown) => {
          const failure = topicNamingFailure(error);
          if (!failure) throw error;
          metrics.error("naming", error);
          return { label: null, failure, error };
        },
      );
      return { ...outcome, costDetails };
    };
    // A few topics are named at once. Each name is registered for conflicts as soon as it returns.
    const unnamed = evidence.filter((group) => !reused.has(group.id));
    const results = new Map<string, Awaited<ReturnType<typeof nameGroup>>>();
    const limit = pLimit(NAMING_CONCURRENCY);
    const fatal: unknown[] = [];
    // A run-failing error stops new calls; calls in flight settle before the run fails.
    await Promise.all(
      unnamed.map((group) =>
        limit(async () => {
          if (fatal.length > 0) return;
          try {
            stopForShutdown(scope);
          } catch (error) {
            fatal.push(error);
            return;
          }
          await nameGroup(group).then(
            (result) => results.set(group.id, result),
            (error: unknown) => fatal.push(error),
          );
        }),
      ),
    );
    if (fatal.length > 0) throw fatal[0];
    const failed = [...results.values()].filter(
      (result) => result.failure && result.failure !== "content_filter",
    );
    // A snapshot is never named again, and many failures mean the model is down: keep the previous map instead.
    if (
      failed.length > 0 &&
      // Counted against the whole map: under the claim rule most topics are carried and keep their names.
      (scope.analysis ||
        failed.length * 10 > evidence.length + absentTopics.length)
    )
      throw failed[0].error;
    let keptNames = 0;
    for (const group of evidence) {
      const retained = reused.get(group.id);
      if (retained) {
        topics.push(retained);
        continue;
      }
      const { label, costDetails, ...outcome } = results.get(group.id)!;
      const candidate = candidates.find(
        (topic) => topic.topicVersionId === group.id,
      )!;
      // A continued topic whose naming failed keeps its previous name unless another topic took it.
      const previousTopic = renamedFrom.get(group.id);
      const kept =
        !label && previousTopic && !named.has(previousTopic.name.toLowerCase())
          ? previousTopic
          : undefined;
      const failure = kept ? null : outcome.failure;
      if (kept) keptNames++;
      topics.push({
        ...candidate,
        projectId: scope.projectId,
        createdByRunId: run.id,
        createdAt: run.createdAt,
        costDetails,
        labels: candidate.labels,
        name: label?.name ?? kept?.name ?? `Unnamed topic ${topics.length + 1}`,
        description:
          label?.description ??
          kept?.description ??
          (failure === "content_filter"
            ? "The model's content filter prevented naming this topic. Its traces and assignments were preserved."
            : "Naming this topic failed. Its traces and assignments were preserved, and the next update retries naming."),
        representativeSummaries:
          label?.representativeSummaries ?? kept?.representativeSummaries ?? [],
        metadata: {
          ...candidate.metadata,
          effectiveMemberCount: group.count,
          ...(label && {
            selectedMemberCount: label.selectedMemberCount,
            namingSampled: label.namingSampled,
          }),
          namingModel: models.clustering.model,
          ...(failure && { namingFailure: failure }),
        },
      });
      if (label) metrics.result("naming", "generated");
      if (label && label.name === renamedFrom.get(group.id)?.name)
        metrics.result("naming", "name_kept");
    }
    // Topics of labels absent from this window have no members to judge; they join after merging.
    stopForShutdown(scope);
    const merged = await mergeDuplicateLeaves({
      models,
      runId: run.id,
      createdAt: run.createdAt,
      facetName,
      topics,
      perLabel,
      members: new Map(
        topics.map((topic) => [
          topic.topicId,
          evidence.find((group) => group.id === topic.topicVersionId)
            ?.members ?? [],
        ]),
      ),
      otherNames: absentTopics.map((topic) => topic.name),
      previousVerdicts:
        (previous?.config.mergeVerdicts as
          | Record<string, MergeVerdict>
          | undefined) ?? {},
    });
    topics = merged.topics;
    run = {
      ...run,
      config: {
        ...run.config,
        mergeVerdicts: merged.verdicts,
        merge: merged.stats,
      },
    };
    if (!perLabel) {
      const counts = new Map(evidence.map((group) => [group.id, group.count]));
      stopForShutdown(scope);
      const built = await buildTopicHierarchy({
        models,
        runId: run.id,
        createdAt: run.createdAt,
        facetName,
        leaves: topics,
        previousLeaves: previous?.topics ?? [],
        previousParents: previous ? previousParents : [],
        rebuild: !claimPrevious,
        checkNames: resolved[0].rebased === true,
        // A leaf of this run carries its own count, the union after a merge; a carried one is counted in this window.
        size: (leaf) => {
          const own = leaf.metadata.effectiveMemberCount;
          const counted = counts.get(leaf.topicVersionId);
          if (leaf.createdByRunId === run.id && typeof own === "number")
            return own;
          return counted ?? (typeof own === "number" ? own : 1);
        },
      });
      topics = built.topics;
      if (built.stats)
        run = { ...run, config: { ...run.config, hierarchy: built.stats } };
    }
    topics.push(...absentTopics);
    stopForShutdown(scope);
    run = await saveTopicRun({
      ...run,
      config: { ...run.config, ...(perLabel ? labelConfig : {}) },
      topics,
    });
    // Readback returns the persisted classifier precision before creating any memberships.
    const topicByTrace = await assignSummaries(
      metrics,
      scope,
      facet,
      progress,
      summaries,
      run,
      coordinates,
    );
    const namingFailures = run.topics.filter(
      (topic) => typeof topic.metadata.namingFailure === "string",
    );
    const filtered = namingFailures.filter(
      (topic) => topic.metadata.namingFailure === "content_filter",
    ).length;
    const failedNaming = namingFailures.length - filtered;
    const plural = (count: number) => `${count} topic${count === 1 ? "" : "s"}`;
    run = await saveTopicRun({
      ...run,
      status: "completed",
      error:
        [
          filtered &&
            `The model's content filter prevented naming ${plural(filtered)}. Traces and assignments were preserved. Choose another clustering model, then run Update topics to retry naming.`,
          failedNaming &&
            `Naming failed for ${plural(failedNaming)}. Traces and assignments were preserved; the next update retries naming.`,
          keptNames &&
            `Naming failed for ${plural(keptNames)}, which kept the previous ${keptNames === 1 ? "name" : "names"}.`,
        ]
          .filter(Boolean)
          .join(" ") || null,
      finishedAt: new Date().toISOString(),
    });
    if (scope.ruleId !== null)
      recordRefitMapMetrics(metrics, {
        ...refitMetrics,
        ...(claimPrevious || absent.labels > 0 ? { claimCounts } : {}),
        freshTopicCount: prototypes.length,
        topicCount: run.topics.filter((topic) => topic.type !== "parent")
          .length,
        largestTopicShare: largestTopicShare(evidence),
        traceMoves: traceMoves(topicByTrace),
      });
    progress.outcome = "published";
    progress.error = run.error;
  } catch (error) {
    if (error instanceof LangfuseNotFoundError) throw error;
    // The rule refit puts its run back to pending instead.
    if (scope.ruleId !== null && interruptedByShutdown(error)) throw error;
    try {
      await saveTopicRun({
        ...run,
        status: "failed",
        error: errorMessage(error),
        finishedAt: new Date().toISOString(),
      });
    } catch (saveError) {
      if (saveError instanceof LangfuseNotFoundError) throw saveError;
      throw error;
    }
    throw error;
  }
}

type NamedTopics = Map<string, NamingConflict>;

/** Errors that affect only one topic's name; the topic keeps a placeholder and the next refit names it. */
function topicNamingFailure(error: unknown): string | null {
  return error instanceof TopicsProviderUnavailable &&
    !isRejectedConnection(error) &&
    error.reason !== "configuration"
    ? error.reason
    : null;
}

/** Groups are named independently, so a name taken in the run gets a conflict-aware retry. */
async function nameGroupAvoidingConflicts(
  metrics: TopicMetrics,
  models: TopicsModels,
  named: NamedTopics,
  group: Parameters<typeof nameTopicGroup>[1],
  metadata: Record<string, unknown> & { run_id: string },
  onCost: (costDetails: Record<string, number>) => void,
) {
  const nameGroup = (conflict?: NamingConflict) =>
    nameTopicGroup(models, group, metadata, conflict, onCost);
  let { output: label } = await nameGroup();
  let conflict = named.get(label.name.toLowerCase());
  // A parallel call can take the retried name meanwhile; only that new conflict gets one more retry.
  for (let retries = 0; conflict && retries < 2; retries++) {
    metrics.result("naming", "name_conflict");
    const avoided = conflict;
    // The first name is valid, so a failed rename keeps it.
    label = await nameGroup(avoided).then(
      ({ output }) => output,
      (error: unknown) => {
        metrics.error("naming", error);
        return label;
      },
    );
    conflict = named.get(label.name.toLowerCase());
    if (conflict === avoided) conflict = undefined;
  }
  if (named.has(label.name.toLowerCase()))
    metrics.result("naming", "duplicate_name");
  else
    named.set(label.name.toLowerCase(), {
      name: label.name,
      description: label.description,
      summaries: label.evidenceSummaryIds.map(
        (id) => group.members.find((member) => member.id === id)!.summary,
      ),
    });
  return label;
}

function compatibleMap(
  embeddingConfig: TopicEmbeddingConfig,
  facet: TopicFacetVersion,
  run: TopicRun,
): boolean {
  return (
    run.facetId === facet.facetId &&
    run.facetVersion === facet.version &&
    run.config.embeddingModel === embeddingConfig.embeddingModel &&
    run.config.dimensions === embeddingConfig.embeddingDimensions
  );
}

type PendingFacet = {
  facet: TopicFacetVersion;
  progress: TopicFacetProgress;
};

async function pendingFacets(
  execution: TopicExecution,
): Promise<PendingFacet[]> {
  const facets: PendingFacet[] = [];
  const definitions = await listTopicFacets(execution.projectId);
  for (const progress of execution.facets) {
    if (progress.outcome !== "pending") continue;
    const facet = await getTopicFacetVersion(
      execution.projectId,
      progress.facetId,
      progress.facetVersion,
    );
    const definition = definitions.find(({ id }) => id === progress.facetId);
    if (!facet || !definition)
      throw new Error("Facet version not found in this project.");
    facets.push({ facet, progress });
  }
  return facets;
}

/** Each unpublished attempt fits the current compatible summaries from scratch. */
async function updateTopics(
  metrics: TopicMetrics,
  models: TopicsModels,
  execution: TopicExecution,
) {
  const definitions = new Map(
    (await listTopicFacets(execution.projectId)).map((facet) => [
      facet.id,
      facet,
    ]),
  );
  const scope: FitScope = {
    ...execution.input,
    ruleId: null,
    batchActionId: execution.id,
    save: (phase) => saveProgress(metrics, execution, phase),
  };
  for (const { facet, progress } of await pendingFacets(execution)) {
    await instrumentAsync(
      { name: "topics-facet-update", traceScope: "topics" },
      async (span) => {
        span.setAttributes({
          "langfuse.topics.execution_id": execution.id,
          "langfuse.topics.facet_id": facet.facetId,
          "langfuse.topics.facet_version": facet.version,
        });
        try {
          const accepted = progress.runId
            ? await getTopicRun(execution.projectId, progress.runId)
            : null;
          if (
            accepted &&
            (accepted.projectId !== execution.projectId ||
              accepted.facetId !== facet.facetId ||
              accepted.facetVersion !== facet.version)
          )
            throw new Error(
              "Clustering run does not match this facet version.",
            );
          if (accepted?.status === "completed") {
            progress.error = accepted.error;
            const assignments = await readTopicMapAssignments(
              execution.projectId,
              { facetId: facet.facetId, version: facet.version },
              accepted.id,
              topicTimeRangeSchema.parse(accepted.config.timeRange),
            );
            progress.counts.requested = assignments.length;
            progress.counts.complete = assignments.length;
            progress.counts.assigned = assignments.filter(
              (row) => row.topicId !== null,
            ).length;
            progress.counts.outlier =
              assignments.length - progress.counts.assigned;
            progress.outcome =
              accepted.topics.length > 0 ? "published" : "no_topics";
            await saveProgress(metrics, execution, "processing");
            return;
          }
          if (accepted?.status === "skipped") {
            progress.outcome = progress.counts.requested
              ? "insufficient_data"
              : "no_applicable_summaries";
            await saveProgress(metrics, execution, "processing");
            return;
          }
          const { analysis } = execution.input;
          // An analysis clusters its own filtered sample and always fits fresh.
          const cohort = await topicAnalysisCohort({
            projectId: execution.projectId,
            filter: analysis.filter,
            timeRange: execution.input.timeRange,
            seed: analysis.seed,
          });
          const summaries = await getTopicClusteringSummaries(
            execution.projectId,
            facet.facetId,
            facet.version,
            execution.input.embeddingConfig,
            execution.input.timeRange,
            {
              maxRows: MAX_CLUSTERING_ROWS,
              maxBytes: MAX_CLUSTERING_BYTES,
            },
            cohort,
          ).catch(async (error: unknown) => {
            if (accepted?.status === "pending")
              await saveTopicRun({
                ...accepted,
                status: "failed",
                error: errorMessage(error),
                finishedAt: new Date().toISOString(),
              }).catch((saveError: unknown) => {
                if (saveError instanceof LangfuseNotFoundError) throw saveError;
                throw error;
              });
            throw error;
          });
          countSummaries(progress, summaries);
          progress.counts.requested = summaries.length;
          await clusterFacet(
            metrics,
            models,
            scope,
            facet,
            definitions.get(facet.facetId),
            progress,
            summaries,
            accepted,
            null,
          );
        } catch (error) {
          if (
            await isDeletedExecution(execution.projectId, execution.id, error)
          )
            throw error;
          failFacet(metrics, execution, facet, progress, error);
        }
        await saveProgress(metrics, execution, "processing");
        span.setAttribute("langfuse.topics.facet_outcome", progress.outcome);
      },
    );
  }
}

/** Provider and configuration failures are the customer's to fix; anything else is ours. */
function failFacet(
  metrics: TopicMetrics,
  execution: TopicExecution,
  facet: TopicFacetVersion,
  progress: TopicFacetProgress,
  error: unknown,
) {
  metrics.error("execution", error);
  progress.outcome = "failed";
  progress.error = errorMessage(error);
  const log =
    error instanceof TopicsProviderUnavailable ? logger.warn : logger.error;
  log("Topics facet failed", {
    "langfuse.topics.execution_id": execution.id,
    "langfuse.topics.operation": execution.input.operation,
    "langfuse.topics.facet_id": facet.facetId,
    "langfuse.topics.facet_version": facet.version,
    error: progress.error,
  });
  if (isExecutionFailure(error)) throw error;
  // Handled, but still a failed facet for the user; the enclosing span reports it.
  traceException(error);
}

async function isDeletedExecution(
  projectId: string,
  executionId: string,
  error: unknown,
): Promise<boolean> {
  return (
    error instanceof LangfuseNotFoundError &&
    !(await readTopicExecution(projectId, executionId))
  );
}

async function fittingModels(projectId: string): Promise<TopicsModels> {
  const models = await getTopicsModels(projectId);
  if (!models)
    throw new TopicsProviderUnavailable(
      "Choose Topics models for this project before running Topics.",
      "configuration",
    );
  if (models.blockedAt)
    throw new TopicsProviderUnavailable(
      "Topics processing is blocked. Check the project's model connections.",
      "configuration",
    );
  return models;
}

/** Fits a snapshot's facets over its window; Postgres owns its progress. */
export async function processTopicUpdateExecution({
  projectId,
  executionId,
}: {
  projectId: string;
  executionId: string;
}): Promise<void> {
  const metadata = await readTopicExecution(projectId, executionId);
  // Snapshot may have been deleted while this job was queued.
  if (!metadata) return;
  const execution = metadata;
  if (
    ["completed", "completed_with_errors"].includes(execution.status) &&
    !execution.facets.some(
      (facet) => facet.outcome === "pending" || facet.outcome === "failed",
    )
  )
    return;
  const metrics = new TopicMetrics();
  const save = (phase: string) => saveProgress(metrics, execution, phase);
  if (execution.status !== "running") metrics.execution("started");
  execution.status = "running";
  execution.error = null;
  for (const progress of execution.facets) {
    if (progress.outcome === "failed") {
      progress.outcome = "pending";
      progress.error = null;
    }
  }
  try {
    await save("selecting");
  } catch (error) {
    if (await isDeletedExecution(projectId, executionId, error)) return;
    throw error;
  }
  try {
    const models = await fittingModels(projectId);
    if (
      execution.input.embeddingConfig.embeddingModel !== models.embedding.model
    )
      throw new TopicsProviderUnavailable(
        "The project's embedding model changed after this execution was created; start a new Topics execution.",
        "configuration",
      );
    await updateTopics(metrics, models, execution);
    execution.status = execution.facets.some(
      (facet) => facet.outcome === "failed" || facet.error !== null,
    )
      ? "completed_with_errors"
      : "completed";
    await save("completed");
    metrics.execution(execution.status);
  } catch (error) {
    if (await isDeletedExecution(projectId, executionId, error)) {
      await prisma.topicClusteringRun.deleteMany({
        where: { projectId, batchActionId: executionId },
      });
      return;
    }
    if (isRejectedConnection(error))
      await pauseForRejectedConnection(projectId, error);
    metrics.error("execution", error);
    metrics.execution("failed");
    execution.status = "failed";
    execution.error = errorMessage(error);
    try {
      await save("failed");
    } catch (saveError) {
      if (await isDeletedExecution(projectId, executionId, saveError)) {
        await prisma.topicClusteringRun.deleteMany({
          where: { projectId, batchActionId: executionId },
        });
        return;
      }
      throw saveError;
    }
  } finally {
    getCurrentSpan()?.setAttributes({
      "langfuse.project.id": projectId,
      "langfuse.topics.execution_id": executionId,
      "langfuse.topics.operation": execution.input.operation,
      "langfuse.topics.execution_status": execution.status,
      "langfuse.topics.execution_phase": execution.phase,
    });
  }
}

/**
 * The project's models, which must still embed as they did when the refit was
 * scheduled. Slots never checked for model params are checked here, so each
 * nightly refit retries a failed check.
 */
async function scheduledModels(
  run: TopicRun,
  rule: TopicRule,
  embeddingConfig: TopicEmbeddingConfig,
): Promise<TopicsModels | null> {
  const models = await fittingModels(run.projectId);
  // `refresh` allows small samples on scheduled fits too; only a manual start
  // may proceed while automatic processing is off. Check before model probes.
  if (
    rule.enabled === false ||
    (!models.enabled && run.config.manualRefresh !== true)
  )
    return null;
  if (
    models.embedding.model !== embeddingConfig.embeddingModel ||
    models.embedding.dimensions !== embeddingConfig.embeddingDimensions
  )
    throw new TopicsProviderUnavailable(
      "The project's Topics models changed after this refit was scheduled.",
      "configuration",
    );
  return checkUnsetTopicModelParams(models);
}

const refitLimits = () => ({
  maxRows: TOPICS_SLICE_MAX_TRACES,
  maxBytes: Math.max(1, Math.floor(MAX_CLUSTERING_BYTES * 0.8)),
});

/**
 * A stable hash sample of the summaries whose trace meets the rule's current
 * filter, so consecutive nights refit mostly the same traces, and the window it covers.
 */
async function refitCohort({
  projectId,
  filter,
  facet,
  embeddingConfig,
  scheduled,
}: {
  projectId: string;
  filter: TopicRule["filter"];
  facet: TopicFacetVersion;
  embeddingConfig: TopicEmbeddingConfig;
  scheduled: TopicTimeRange;
}): Promise<{
  summaries: TopicClusteringSummary[];
  timeRange: TopicTimeRange;
}> {
  const { summaries, timeRange } = await getSampledTopicClusteringSummaries(
    projectId,
    facet,
    embeddingConfig,
    scheduled,
    refitLimits(),
    filter.length > 0
      ? (window) =>
          summarizedTopicMatchesQuery(
            { projectId, facet, filter, ...window },
            prisma,
          )
      : undefined,
  );
  getCurrentSpan()?.setAttribute(
    "langfuse.topics.refit_window_days",
    (timeRange.to.getTime() - timeRange.from.getTime()) / 86_400_000,
  );
  return { summaries, timeRange };
}

/**
 * The map a refit continues, so its topics keep their IDs and names: the rule's
 * published map of the facet. Another rule's map, facet version or embedding model and size are not continued.
 */
async function continuedMap(
  projectId: string,
  ruleId: string,
  facet: TopicFacetVersion,
  embeddingConfig: TopicEmbeddingConfig,
): Promise<TopicRun | null> {
  const own = await getTopicRuleMap(projectId, ruleId, facet.facetId);
  return own && compatibleMap(embeddingConfig, facet, own) ? own : null;
}

/**
 * Fits one pending run of a rule's continuous map over the window the scheduler
 * stored on it, continuing the rule's published map of the facet. Summaries
 * stored while the fit runs join the map with the next refit.
 */
export async function processTopicRuleRefit({
  projectId,
  runId,
}: {
  projectId: string;
  runId: string;
}): Promise<"interrupted" | void> {
  const run = await getTopicRun(projectId, runId);
  // Rule and its runs may have been deleted while this job was queued.
  if (!run?.ruleId) return;
  const trigger = run.config.manualRefresh === true ? "manual" : "automatic";
  if (run.status === "running") {
    // A replayed job would rename the saved topics; the next slot refits instead.
    // Only a run still running is failed and counted, never one that finished meanwhile.
    const { count } = await prisma.topicClusteringRun.updateMany({
      where: { projectId, id: runId, status: "running" },
      data: {
        status: "failed",
        error: "Interrupted; the next nightly refit replaces it.",
        finishedAt: new Date(),
      },
    });
    if (count) new TopicMetrics().ruleFit("interrupted", trigger);
    return;
  }
  if (run.status !== "pending") return;
  const ruleId = run.ruleId;
  const metrics = new TopicMetrics();
  const startedAt = performance.now();
  let failure: unknown;
  let deleted = false;
  let skipped = false;
  let interrupted = false;
  const progress: TopicFacetProgress = {
    facetId: run.facetId,
    facetVersion: run.facetVersion,
    outcome: "pending",
    runId,
    error: null,
    counts: {
      requested: 0,
      complete: 0,
      nonApplicable: 0,
      insufficientInput: 0,
      failed: 0,
      assigned: 0,
      outlier: 0,
    },
  };
  await instrumentAsync(
    { name: "topics-rule-refit", traceScope: "topics" },
    async (span) => {
      span.setAttributes({
        "langfuse.project.id": projectId,
        "langfuse.topics.rule_id": ruleId,
        "langfuse.topics.run_id": runId,
        "langfuse.topics.facet_id": run.facetId,
        "langfuse.topics.facet_version": run.facetVersion,
      });
      try {
        const rule = await getTopicRule(projectId, ruleId);
        if (!rule) {
          deleted = true;
          return;
        }
        const embeddingConfig = {
          embeddingModel: String(run.config.embeddingModel),
          embeddingDimensions: Number(run.config.dimensions),
        };
        const models = await scheduledModels(run, rule, embeddingConfig);
        if (!models) {
          await saveTopicRun({
            ...run,
            status: "skipped",
            error: "Processing was paused before this fit started.",
            finishedAt: new Date().toISOString(),
          });
          skipped = true;
          span.setAttribute("langfuse.topics.facet_outcome", "skipped");
          return;
        }
        const facet = await getTopicFacetVersion(
          projectId,
          run.facetId,
          run.facetVersion,
        );
        if (!facet) throw new Error("Facet version not found in this project.");
        const { summaries, timeRange } = await refitCohort({
          projectId,
          filter: rule.filter,
          facet,
          embeddingConfig,
          scheduled: topicTimeRangeSchema.parse(run.config.timeRange),
        });
        const previous = await continuedMap(
          projectId,
          ruleId,
          facet,
          embeddingConfig,
        );
        countSummaries(progress, summaries);
        progress.counts.requested = summaries.length;
        await clusterFacet(
          metrics,
          models,
          {
            projectId,
            embeddingConfig,
            timeRange,
            // Setup stores these on the run; nightly refits never do. A manual
            // refresh falls back to small-sample mode below the standard minimum.
            exploratory:
              run.config.exploratory === true ||
              (run.config.refresh === true &&
                summaries.length < topicClusterSettings(false).minimumCount),
            provisional: run.config.provisional === true,
            ruleId,
            batchActionId: null,
            save: async () => {
              if (!(await getTopicRule(projectId, ruleId)))
                throw new LangfuseNotFoundError(
                  "Topic rule not found in this project.",
                );
            },
          },
          facet,
          (await listTopicFacets(projectId)).find(
            ({ id }) => id === facet.facetId,
          ),
          progress,
          summaries,
          run,
          previous,
        );
      } catch (error) {
        if (error instanceof LangfuseNotFoundError) {
          deleted = true;
          return;
        }
        const latest = await getTopicRun(projectId, runId);
        if (interruptedByShutdown(error) && latest?.status === "running") {
          await saveTopicRun({ ...latest, status: "pending" });
          interrupted = true;
          logger.warn("Topics rule refit interrupted by shutdown, retrying", {
            projectId,
            ruleId,
            runId,
          });
          return;
        }
        progress.outcome = "failed";
        failure = error;
        metrics.error("execution", error);
        if (isRejectedConnection(error))
          await pauseForRejectedConnection(projectId, error);
        // clusterFacet fails the run once fitting starts; earlier failures land here.
        if (latest?.status === "pending" || latest?.status === "running") {
          try {
            await saveTopicRun({
              ...latest,
              status: "failed",
              error: errorMessage(error),
              finishedAt: new Date().toISOString(),
            });
          } catch (saveError) {
            if (saveError instanceof LangfuseNotFoundError) {
              deleted = true;
              return;
            }
            throw saveError;
          }
        }
        const log =
          error instanceof TopicsProviderUnavailable
            ? logger.warn
            : logger.error;
        log("Topics rule refit failed", {
          projectId,
          ruleId,
          runId,
          error: errorMessage(error),
        });
        if (!(error instanceof TopicsProviderUnavailable))
          traceException(error);
      }
      span.setAttribute("langfuse.topics.facet_outcome", progress.outcome);
    },
  );
  if (interrupted) return "interrupted";
  if (deleted) return;
  metrics.ruleFit(
    skipped ? "skipped" : progress.outcome,
    trigger,
    performance.now() - startedAt,
    failure,
  );
  // The published map also takes the window's summaries outside its sample, where window assignment runs.
  if (
    progress.outcome === "published" &&
    run.config.provisional !== true &&
    env.QUEUE_CONSUMER_TOPIC_ASSIGNMENT_QUEUE_IS_ENABLED === "true"
  )
    await enqueueTopicWindowAssignment(projectId, runId).catch((error) =>
      logger.warn("Topics window assignment was not queued", {
        projectId,
        runId,
        error: errorMessage(error),
      }),
    );
}

type LabeledPrototype = Awaited<
  ReturnType<typeof buildTopicPrototypes>
>[number] & { labels: string[] };

/** One fit: the whole map, or one label's partition of a per-label map. */
type FitUnit = {
  label: string | null;
  summaries: TopicClusteringSummary[];
  prototypes: LabeledPrototype[];
  collapse: CollapsedFit | null;
  /** A small label kept as one topic, without a fit. */
  single: boolean;
};

/** Summaries grouped by label, in the facet's option order; unlabeled ones are left out. */
function partitionSummariesByLabel(
  summaries: readonly TopicClusteringSummary[],
  labels: readonly string[],
): { label: string; summaries: TopicClusteringSummary[] }[] {
  const buckets = new Map<string, TopicClusteringSummary[]>();
  for (const summary of summaries) {
    const label = primaryTopicLabel(summary.labels);
    if (!label) continue;
    const bucket = buckets.get(label);
    if (bucket) bucket.push(summary);
    else buckets.set(label, [summary]);
  }
  const order = (label: string) =>
    labels.includes(label) ? labels.indexOf(label) : labels.length;
  return [...buckets.keys()]
    .sort((a, b) => order(a) - order(b) || a.localeCompare(b))
    .map((label) => ({ label, summaries: buckets.get(label)! }));
}

/** The nearest topic, only among topics of the summary's label on per-label maps. */
function labelClassifier(
  prototypes: readonly LabeledPrototype[],
  perLabel: boolean,
) {
  const classifiers = new Map<
    string | null,
    ReturnType<typeof createTopicClassifier>["classify"] | null
  >();
  return (summary: TopicClusteringSummary): string | null => {
    const label = perLabel ? primaryTopicLabel(summary.labels) : null;
    let classify = classifiers.get(label);
    if (classify === undefined) {
      const candidates = perLabel
        ? prototypes.filter((prototype) => prototype.labels[0] === label)
        : prototypes;
      classify =
        candidates.length > 0
          ? createTopicClassifier(candidates).classify
          : null;
      classifiers.set(label, classify);
    }
    return classify ? classify(summary.embedding).topicId : null;
  };
}
