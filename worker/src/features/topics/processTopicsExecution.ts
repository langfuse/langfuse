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
  summarizedTopicMatchesQuery,
  saveTopicRun,
  getTopicsModels,
  type TopicsModels,
} from "@langfuse/shared/topics/server";
import {
  type TopicEmbeddingConfig,
  type TopicExecution,
  type TopicFacet,
  type TopicFacetVersion,
  type TopicSummary,
  type TopicRun,
  type TopicRule,
  type TopicFacetProgress,
  type TopicDefinition,
  type TopicTimeRange,
  primaryTopicLabel,
  reportedTopicSummaryState,
  sameTopicGeometry,
  topicTimeRangeSchema,
  TOPICS_SLICE_MAX_TRACES,
  topicFacetLabelValues,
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
  classifyTopic,
  retainPopulatedTopics,
  topicHash,
} from "./classifier";
import { topicAssignmentRows } from "./assignments";
import {
  fallbackIslandCoordinates,
  packDisjointLabelIslands,
  partitionClusterSettings,
  runTopicClustering,
  TopicsFitTimeout,
  type TopicFitProfile,
  topicClusterSettings,
  TOPICS_NUMERIC_VERSION,
} from "./numeric";
import { env } from "../../env";
import {
  carryClaimedTopics,
  type ClaimTopicState,
  isCollapsedFit,
  matchTopicContinuity,
} from "./continuity";
import { createEventLoopYielder } from "./event-loop";
import { TopicMetrics } from "./metrics";
import { buildTopicHierarchy } from "./hierarchy";
import { mergeDuplicateLeaves, type MergeVerdict } from "./mergeJudge";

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
const MAX_CLUSTERING_ROWS = 20_000;
// Share of a run's sources that must be readable before its map is published.
const ASSIGNMENT_COVERAGE = 0.99;
const MAX_CLUSTERING_BYTES = 256 * 1024 * 1024;
/** Naming calls in flight per map; first maps and rebuilds name hundreds of topics. */
const NAMING_CONCURRENCY = 4;

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "Topics processing failed.";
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
  summaries: TopicSummary[],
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

function summaryTimeRange(summaries: TopicSummary[]): TopicTimeRange {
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
  summaries: TopicSummary[],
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
          for (const row of rows)
            sources.add(JSON.stringify([row.traceId, row.sessionId]));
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

async function clusterFacet(
  metrics: TopicMetrics,
  models: TopicsModels,
  scope: FitScope,
  facet: TopicFacetVersion,
  definition: TopicFacet | undefined,
  progress: TopicFacetProgress,
  labeledSummaries: TopicSummary[],
  attempt: TopicRun | null,
  previousRun: TopicRun | null,
) {
  // PoC hierarchy: parents group leaves and are never fitted, carried or assigned; only the hierarchy reads them.
  const previousParents =
    previousRun?.topics.filter((topic) => topic.kind === "parent") ?? [];
  const previous = previousRun && {
    ...previousRun,
    topics: previousRun.topics.filter((topic) => topic.kind !== "parent"),
  };
  // Excluded labels are summarized but stay off the map.
  const facetName = definition?.name;
  const excludedLabels = definition?.settings.clustering.excludedLabels ?? [];
  const summaries = labeledSummaries.filter(
    (summary) =>
      !excludedLabels.includes(primaryTopicLabel(summary.labels) ?? ""),
  );
  // A snapshot fits the summaries it has: below the standard minimum it clusters a small sample.
  const exploratory = scope.analysis
    ? summaries.length < topicClusterSettings(false).minimumCount
    : scope.exploratory;
  const numericConfig = {
    ...topicClusterSettings(exploratory, scope.minimumTraceCount),
    numericVersion: TOPICS_NUMERIC_VERSION,
  };
  const labelCategories = topicFacetLabelValues(facet.outputDefinition);
  // Read per fit; without the flag, labeled facets still fit globally.
  const perLabel =
    env.LANGFUSE_TOPICS_LABEL_CLUSTERING === "true" &&
    labelCategories.length > 0 &&
    definition?.settings.clustering.mode === "per_label";
  const config = {
    ...numericConfig,
    exploratory,
    embeddingModel: scope.embeddingConfig.embeddingModel!,
    dimensions: scope.embeddingConfig.embeddingDimensions,
    classifierVersion: "original-cosine-loo95-eps1e-12-v3",
    // Serving classifies within the summary's label only for maps fit per label.
    ...(perLabel ? { clusteringMode: "per_label" } : {}),
    // Online assignment skips these too.
    ...(excludedLabels.length > 0 ? { excludedLabels } : {}),
    timeRange: {
      from: scope.timeRange.from.toISOString(),
      to: scope.timeRange.to.toISOString(),
    },
    // Keeps the analysis out of serving; see createTopicExecution.
    ...(scope.analysis ? { analysis: true } : {}),
    ...(scope.provisional ? { provisional: true } : {}),
    // Interrupted fits read it back to count the right trigger.
    ...(attempt?.config.refresh === true ? { refresh: true } : {}),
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
    const fit = (
      rows: TopicSummary[],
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
            const result = await metrics.measure(
              "clustering",
              () =>
                runTopicClustering(
                  rows.map((row) => row.embedding),
                  settings,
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
    const prototypes: {
      id: string;
      centroid: number[];
      radius: number;
      labels: string[];
    }[] = [];
    // Only a single fit over all summaries can collapse; per-label fits are judged as islands.
    let fitCollapsed = false;
    const labelPartitions = perLabel
      ? partitionSummariesByLabel(summaries, labelCategories)
      : [];
    // Continuity and naming run per label for per-label maps, else over all summaries.
    const groups: { label: string | null; summaries: TopicSummary[] }[] =
      perLabel ? labelPartitions : [{ label: null, summaries }];
    const inGroup = (label: string | null) => (topic: { labels: string[] }) =>
      label === null || primaryTopicLabel(topic.labels) === label;
    if (perLabel) {
      // Each label fits on its own; the map shows the labels as disjoint islands.
      const islands: {
        label: string;
        summaries: TopicSummary[];
        coordinates: [number, number][];
      }[] = [];
      for (const partition of labelPartitions) {
        const settings = {
          ...partitionClusterSettings(partition.summaries.length, exploratory),
          numericVersion: TOPICS_NUMERIC_VERSION,
        };
        if (partition.summaries.length < settings.minimumCount) {
          islands.push({
            ...partition,
            coordinates: fallbackIslandCoordinates(partition.summaries.length),
          });
          continue;
        }
        const numeric = await fit(
          partition.summaries,
          settings,
          partition.label,
        );
        islands.push({ ...partition, coordinates: numeric.coordinates });
        if (numeric.status === "no_topics") continue;
        prototypes.push(
          ...(await retainPopulatedTopics(
            partition.summaries,
            (
              await buildTopicPrototypes(partition.summaries, numeric.labels)
            ).map((prototype) => ({
              ...prototype,
              id: topicHash([run.id, partition.label, prototype.id]).slice(
                0,
                48,
              ),
              labels: [partition.label],
            })),
          )),
        );
      }
      const packed = packDisjointLabelIslands(islands);
      for (const island of islands)
        island.summaries.forEach((row, index) => {
          const point = packed.get(island.label)?.[index];
          if (row.traceId !== null && point)
            coordinates.set(row.traceId, point);
        });
    } else {
      const numeric = await fit(summaries, numericConfig);
      fitCollapsed = isCollapsedFit(numeric.labels);
      summaries.forEach((row, index) => {
        const point = numeric.coordinates[index];
        if (row.traceId !== null && point) coordinates.set(row.traceId, point);
      });
      if (numeric.status !== "no_topics")
        prototypes.push(
          ...(await retainPopulatedTopics(
            summaries,
            (await buildTopicPrototypes(summaries, numeric.labels)).map(
              (prototype) => ({
                ...prototype,
                id: topicHash([run.id, prototype.id]).slice(0, 48),
                labels: [],
              }),
            ),
          )),
        );
    }
    const compatiblePrevious =
      previous !== null &&
      compatibleMap(scope.embeddingConfig, facet, previous);
    const claimPrevious =
      env.LANGFUSE_TOPICS_CLAIM_CARRY_ENABLED === "true" &&
      previous !== null &&
      compatiblePrevious &&
      previous.topics.length > 0 &&
      // A small-sample map is replaced by the next standard fit, not carried.
      !previous.config.provisional &&
      !previous.config.exploratory &&
      // Carried only when known not collapsed: finer topics inside a collapsed map's few large ones count as claimed.
      previous.config.collapsed === false;
    // The published map is collapsed only when it is this fit's; a carried map never is.
    run = {
      ...run,
      config: { ...run.config, collapsed: !claimPrevious && fitCollapsed },
    };
    if (prototypes.length === 0 && !claimPrevious) {
      metrics.result("clustering", "no_topics");
      await assignSummaries(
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
      progress.outcome = "no_topics";
      return;
    }
    // Under the claim rule an empty fit counts as a miss for every carried topic.
    metrics.result(
      "clustering",
      prototypes.length > 0 ? "topics_found" : "no_topics",
    );
    let candidates = prototypes.map((prototype) => ({
      topicVersionId: prototype.id,
      topicId: prototype.id,
      centroid: prototype.centroid,
      radius: prototype.radius,
      labels: prototype.labels,
      metadata: {},
    }));
    if (claimPrevious) {
      // Per-label maps carry topics within each label, like continuity matches within a label.
      const previousState =
        (previous.config.claimState as
          | Record<string, ClaimTopicState>
          | undefined) ?? {};
      const claimState: Record<string, ClaimTopicState> = {};
      const carriedCandidates: typeof candidates = [];
      for (const group of groups) {
        const groupPrevious = previous.topics.filter(inGroup(group.label));
        const groupFit = candidates.filter(inGroup(group.label));
        if (groupPrevious.length === 0) {
          carriedCandidates.push(...groupFit);
          continue;
        }
        const carried = await carryClaimedTopics(
          group.summaries.map((summary) => summary.embedding),
          prototypes.filter(inGroup(group.label)),
          groupPrevious,
          previousState,
          (topicVersionId) => topicHash([run.id, topicVersionId]).slice(0, 48),
        );
        carriedCandidates.push(...carried.candidates);
        Object.assign(claimState, carried.state);
      }
      candidates = carriedCandidates;
      // The next refit continues each carried topic's misses and peak share.
      run = { ...run, config: { ...run.config, claimState } };
    } else if (previous) {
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
      const matched: typeof candidates = [];
      const yieldIfNeeded = createEventLoopYielder();
      for (const group of groups) {
        const groupCandidates = candidates.filter(inGroup(group.label));
        if (groupCandidates.length === 0) continue;
        const groupPrototypes = prototypes.filter(inGroup(group.label));
        const groupPrevious = previous.topics.filter(inGroup(group.label));
        const previousIds = new Set(
          groupPrevious.map((topic) => topic.topicVersionId),
        );
        const traceIds = new Set(group.summaries.map((row) => row.traceId));
        const candidateMemberships: {
          traceId: string;
          topicVersionId: string | null;
        }[] = [];
        for (const summary of group.summaries) {
          if (summary.traceId === null)
            throw new Error("Topics processing requires a trace summary.");
          candidateMemberships.push({
            traceId: summary.traceId,
            topicVersionId: classifyTopic(summary.embedding, groupPrototypes)
              .topicId,
          });
          const pause = yieldIfNeeded();
          if (pause) await pause;
        }
        matched.push(
          ...matchTopicContinuity({
            previousTopics: groupPrevious,
            candidateTopics: groupCandidates,
            previousMemberships:
              group.label === null
                ? previousMemberships
                : previousMemberships
                    .filter((row) => traceIds.has(row.traceId))
                    .map((row) => ({
                      traceId: row.traceId,
                      topicVersionId:
                        row.topicVersionId &&
                        previousIds.has(row.topicVersionId)
                          ? row.topicVersionId
                          : null,
                    })),
            candidateMemberships,
            exploratory:
              exploratory || (perLabel && group.summaries.length < 100),
            compatibleEmbeddingSpace: compatiblePrevious,
          }),
        );
      }
      candidates = matched;
    }
    const reused = new Map<string, TopicDefinition>();
    // Continued topics whose definition changed are named again with their previous name as context.
    const renamedFrom = new Map<string, TopicDefinition>();
    candidates = candidates.map((candidate) => {
      const old = previous?.topics.find(
        (topic) => topic.topicId === candidate.topicId,
      );
      if (
        compatiblePrevious &&
        old &&
        !old.metadata.namingFailure &&
        sameTopicGeometry(old, candidate)
      ) {
        reused.set(old.topicVersionId, { ...old, labels: candidate.labels });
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
    const evidence: Awaited<ReturnType<typeof buildNamingEvidence>> = [];
    for (const group of groups) {
      const groupCandidates = candidates.filter(inGroup(group.label));
      if (groupCandidates.length === 0) continue;
      evidence.push(
        ...(await buildNamingEvidence(
          group.summaries,
          await retainPopulatedTopics(
            group.summaries,
            groupCandidates.map((candidate) => ({
              id: candidate.topicVersionId,
              centroid: candidate.centroid,
              radius: candidate.radius,
            })),
          ),
        )),
      );
    }
    await scope.save("naming");
    let topics: TopicDefinition[] = [];
    const named: NamedTopics = new Map();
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
      const categoryLabel =
        primaryTopicLabel(
          candidates.find((topic) => topic.topicVersionId === group.id)!.labels,
        ) ?? undefined;
      const costDetails: Record<string, number> = {};
      const outcome = await instrumentAsync(
        { name: "topics.naming", traceScope: "topics" },
        (span) => {
          span.setAttributes({
            "langfuse.topics.group_id": group.id,
            "langfuse.topics.group_members": group.members.length,
            ...(categoryLabel
              ? { "langfuse.topics.group_label": categoryLabel }
              : {}),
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
            );
            const label = await nameGroupAvoidingConflicts(
              metrics,
              models,
              named,
              {
                ...prepared,
                facetName,
                categoryLabel,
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
      (scope.analysis || failed.length * 10 > evidence.length)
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
    // Members per leaf stable ID before the hierarchy can give carried leaves new versions.
    const membersByTopic = new Map(
      topics.map((topic) => [
        topic.topicId,
        evidence.find((group) => group.id === topic.topicVersionId)?.members ??
          [],
      ]),
    );
    if (env.LANGFUSE_TOPICS_HIERARCHY === "true" && !perLabel) {
      const hierarchy = await buildTopicHierarchy({
        models,
        runId: run.id,
        createdAt: run.createdAt,
        leaves: topics,
        previousParents,
        sizes: new Map(evidence.map((group) => [group.id, group.count])),
      });
      topics = hierarchy.topics;
      if (hierarchy.method)
        run = {
          ...run,
          config: { ...run.config, hierarchy: hierarchy.method },
        };
    }
    if (env.LANGFUSE_TOPICS_MERGE_JUDGE === "true") {
      // The category is the label of a per-label map, else the leaf's parent, else the whole map.
      const parentNames = new Map(
        topics
          .filter((topic) => topic.kind === "parent")
          .map((topic) => [topic.topicId, topic.name]),
      );
      const merged = await mergeDuplicateLeaves({
        models,
        runId: run.id,
        createdAt: run.createdAt,
        facetName,
        topics,
        members: membersByTopic,
        categoryOf: (leaf) => {
          const label = perLabel ? primaryTopicLabel(leaf.labels) : null;
          if (label) return { key: `label:${label}`, name: `label ${label}` };
          if (leaf.parentTopicId)
            return {
              key: `parent:${leaf.parentTopicId}`,
              name: `parent topic ${parentNames.get(leaf.parentTopicId) ?? ""}`,
            };
          return { key: "map", name: facetName ?? "this facet" };
        },
        previousVerdicts:
          (previousRun?.config.mergeVerdicts as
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
    }
    run = await saveTopicRun({ ...run, topics });
    // Readback returns the persisted classifier precision before creating any memberships.
    await assignSummaries(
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
    progress.outcome = "published";
    progress.error = run.error;
  } catch (error) {
    if (error instanceof LangfuseNotFoundError) throw error;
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

/** Summaries grouped by label, in the facet's category order. */
function partitionSummariesByLabel(
  summaries: readonly TopicSummary[],
  categories: readonly string[],
): { label: string; summaries: TopicSummary[] }[] {
  const buckets = new Map<string, TopicSummary[]>();
  for (const summary of summaries) {
    const label = primaryTopicLabel(summary.labels);
    if (!label) continue;
    const bucket = buckets.get(label);
    if (bucket) bucket.push(summary);
    else buckets.set(label, [summary]);
  }
  const order = (label: string) =>
    categories.includes(label) ? categories.indexOf(label) : categories.length;
  return [...buckets.keys()]
    .sort((a, b) => order(a) - order(b) || a.localeCompare(b))
    .map((label) => ({ label, summaries: buckets.get(label)! }));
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
    const models = await getTopicsModels(projectId);
    if (!models)
      throw new TopicsProviderUnavailable(
        "Choose Topics models for this project before running Topics.",
        "configuration",
      );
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

/** The project's models, which must still embed as they did when the refit was scheduled. */
async function scheduledModels(
  projectId: string,
  embeddingConfig: TopicEmbeddingConfig,
): Promise<TopicsModels> {
  const models = await getTopicsModels(projectId);
  if (
    !models ||
    models.embedding.model !== embeddingConfig.embeddingModel ||
    models.embedding.dimensions !== embeddingConfig.embeddingDimensions
  )
    throw new TopicsProviderUnavailable(
      "The project's Topics models changed after this refit was scheduled.",
      "configuration",
    );
  return models;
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
}): Promise<{ summaries: TopicSummary[]; timeRange: TopicTimeRange }> {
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
 * published map of the facet. Another rule's map and another facet version are not continued.
 */
async function continuedMap(
  projectId: string,
  ruleId: string,
  facet: TopicFacetVersion,
): Promise<TopicRun | null> {
  const own = await getTopicRuleMap(projectId, ruleId, facet.facetId);
  return own?.facetVersion === facet.version ? own : null;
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
}): Promise<void> {
  const run = await getTopicRun(projectId, runId);
  // Rule and its runs may have been deleted while this job was queued.
  if (!run?.ruleId) return;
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
    if (count)
      new TopicMetrics().ruleFit(
        "interrupted",
        run.config.refresh === true ? "manual" : "automatic",
      );
    return;
  }
  if (run.status !== "pending") return;
  const ruleId = run.ruleId;
  const metrics = new TopicMetrics();
  const startedAt = performance.now();
  let failure: unknown;
  let deleted = false;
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
        const models = await scheduledModels(projectId, embeddingConfig);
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
        const previous = await continuedMap(projectId, ruleId, facet);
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
        progress.outcome = "failed";
        failure = error;
        metrics.error("execution", error);
        if (isRejectedConnection(error))
          await pauseForRejectedConnection(projectId, error);
        // clusterFacet fails the run once fitting starts; earlier failures land here.
        const latest = await getTopicRun(projectId, runId);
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
  if (deleted) return;
  metrics.ruleFit(
    progress.outcome,
    run.config.refresh === true ? "manual" : "automatic",
    performance.now() - startedAt,
    failure,
  );
}
