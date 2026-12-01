import Decimal from "decimal.js";
import { setImmediate as yieldToEventLoop } from "node:timers/promises";
import { LangfuseNotFoundError } from "@langfuse/shared";
import {
  getCurrentSpan,
  instrumentAsync,
  logger,
  traceException,
} from "@langfuse/shared/src/server";
import {
  readTopicExecutionSummary,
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
  getPublishedTopicRun,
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
  type TopicFacetClusteringMode,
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
  topicClusterSettings,
  TOPICS_NUMERIC_VERSION,
} from "./numeric";
import { matchTopicContinuity } from "./continuity";
import { createEventLoopYielder } from "./event-loop";
import { TopicMetrics } from "./metrics";

type UpdateExecution = TopicExecution & {
  input: Extract<TopicExecution["input"], { operation: "update" }>;
};

/** Where a fit's run and assignments belong. */
type FitScope = Pick<
  UpdateExecution["input"],
  | "projectId"
  | "embeddingConfig"
  | "timeRange"
  | "exploratory"
  | "minimumTraceCount"
  | "analysis"
> & {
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

async function clusterFacet(
  metrics: TopicMetrics,
  models: TopicsModels,
  scope: FitScope,
  facet: TopicFacetVersion,
  facetName: string | undefined,
  progress: TopicFacetProgress,
  summaries: TopicSummary[],
  attempt: TopicRun | null,
  previous: TopicRun | null,
) {
  // A snapshot fits the summaries it has: below the standard minimum it clusters a small sample.
  const exploratory = scope.analysis
    ? summaries.length < topicClusterSettings(false).minimumCount
    : scope.exploratory;
  const numericConfig = {
    ...topicClusterSettings(exploratory, scope.minimumTraceCount),
    numericVersion: TOPICS_NUMERIC_VERSION,
  };
  const configuredLabels = facet.outputDefinition?.labels?.categories ?? [];
  const clusteringMode: TopicFacetClusteringMode =
    configuredLabels.length > 0
      ? (facet.outputDefinition?.clusteringMode ?? "per_label")
      : "global";
  const config = {
    ...numericConfig,
    exploratory,
    embeddingModel: scope.embeddingConfig.embeddingModel!,
    dimensions: scope.embeddingConfig.embeddingDimensions,
    classifierVersion: "original-cosine-loo95-eps1e-12-v3",
    ...(configuredLabels.length > 0 ? { clusteringMode } : {}),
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
    const coordinates = new Map<string, [number, number]>();
    type CandidatePrototype = {
      id: string;
      centroid: number[];
      radius: number;
      labels: string[];
    };
    let prototypes: CandidatePrototype[] = [];
    const labelPartitions =
      clusteringMode === "per_label"
        ? partitionSummariesByLabel(summaries, configuredLabels)
        : [];

    if (clusteringMode === "per_label") {
      const rawIslands: {
        label: string;
        summaries: TopicSummary[];
        coordinates: [number, number][];
      }[] = [];
      for (const partition of labelPartitions) {
        const partSettings = partitionClusterSettings(
          partition.summaries.length,
          exploratory,
        );
        if (partition.summaries.length < partSettings.minimumCount) {
          rawIslands.push({
            label: partition.label,
            summaries: partition.summaries,
            coordinates: fallbackIslandCoordinates(partition.summaries.length),
          });
          continue;
        }
        const numeric = await instrumentAsync(
          { name: "topics.clustering", traceScope: "topics" },
          async (span) => {
            span.setAttributes({
              "langfuse.topics.clustering.vectors": partition.summaries.length,
              "langfuse.topics.clustering.dimensions":
                scope.embeddingConfig.embeddingDimensions,
              "langfuse.topics.clustering.label": partition.label,
            });
            const result = await metrics.measure(
              "clustering",
              () =>
                runTopicClustering(
                  partition.summaries.map((row) => row.embedding),
                  partSettings,
                ),
              "numerical",
            );
            span.setAttribute(
              "langfuse.topics.clustering.status",
              result.status,
            );
            return result;
          },
        );
        const islandCoords =
          numeric.coordinates.length === partition.summaries.length
            ? numeric.coordinates
            : fallbackIslandCoordinates(partition.summaries.length);
        rawIslands.push({
          label: partition.label,
          summaries: partition.summaries,
          coordinates: islandCoords,
        });
        if (numeric.status === "complete") {
          const partPrototypes = await retainPopulatedTopics(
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
          );
          prototypes.push(...partPrototypes);
        }
      }
      const packed = packDisjointLabelIslands(rawIslands);
      for (const island of rawIslands) {
        const packedCoords = packed.get(island.label) ?? [];
        island.summaries.forEach((row, index) => {
          const point = packedCoords[index];
          if (typeof row.traceId === "string" && point)
            coordinates.set(row.traceId, point);
        });
      }
    } else {
      const numeric = await instrumentAsync(
        { name: "topics.clustering", traceScope: "topics" },
        async (span) => {
          span.setAttributes({
            "langfuse.topics.clustering.vectors": summaries.length,
            "langfuse.topics.clustering.dimensions":
              scope.embeddingConfig.embeddingDimensions,
          });
          const result = await metrics.measure(
            "clustering",
            () =>
              runTopicClustering(
                summaries.map((row) => row.embedding),
                numericConfig,
              ),
            "numerical",
          );
          span.setAttribute("langfuse.topics.clustering.status", result.status);
          return result;
        },
      );
      summaries.forEach((row, index) => {
        const point = numeric.coordinates[index];
        if (typeof row.traceId === "string" && Array.isArray(point))
          coordinates.set(row.traceId, point);
      });
      prototypes =
        numeric.status === "no_topics"
          ? []
          : await retainPopulatedTopics(
              summaries,
              (await buildTopicPrototypes(summaries, numeric.labels)).map(
                (prototype) => ({
                  ...prototype,
                  id: topicHash([run.id, prototype.id]).slice(0, 48),
                  labels: [],
                }),
              ),
            );
    }
    if (prototypes.length === 0) {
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
    metrics.result("clustering", "topics_found");
    let candidates = prototypes.map((prototype) => ({
      topicVersionId: prototype.id,
      topicId: prototype.id,
      centroid: prototype.centroid,
      radius: prototype.radius,
      labels: prototype.labels,
      metadata: {} as Record<string, unknown>,
    }));
    const compatiblePrevious =
      previous !== null &&
      compatibleMap(scope.embeddingConfig, facet, previous);
    if (previous) {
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
      if (clusteringMode === "per_label") {
        const matchedCandidates: typeof candidates = [];
        const yieldIfNeeded = createEventLoopYielder();
        for (const partition of labelPartitions) {
          const partCandidates = candidates.filter(
            (candidate) =>
              primaryTopicLabel(candidate.labels) === partition.label,
          );
          if (partCandidates.length === 0) continue;
          const partPrototypes = prototypes.filter(
            (prototype) =>
              primaryTopicLabel(prototype.labels) === partition.label,
          );
          const partPreviousTopics = previous.topics.filter(
            (topic) => primaryTopicLabel(topic.labels) === partition.label,
          );
          const partPreviousTopicIds = new Set(
            partPreviousTopics.map((topic) => topic.topicVersionId),
          );
          const partTraceIds = new Set(
            partition.summaries
              .map((row) => row.traceId)
              .filter((id): id is string => typeof id === "string"),
          );
          const partPreviousMemberships = previousMemberships
            .filter((row) => partTraceIds.has(row.traceId))
            .map((row) => ({
              traceId: row.traceId,
              topicVersionId:
                row.topicVersionId &&
                partPreviousTopicIds.has(row.topicVersionId)
                  ? row.topicVersionId
                  : null,
            }));
          const partCandidateMemberships: {
            traceId: string;
            topicVersionId: string | null;
          }[] = [];
          for (const summary of partition.summaries) {
            if (summary.traceId === null)
              throw new Error("Topics processing requires a trace summary.");
            partCandidateMemberships.push({
              traceId: summary.traceId,
              topicVersionId: classifyTopic(summary.embedding, partPrototypes)
                .topicId,
            });
            const pause = yieldIfNeeded();
            if (pause) await pause;
          }
          matchedCandidates.push(
            ...matchTopicContinuity({
              previousTopics: partPreviousTopics,
              candidateTopics: partCandidates,
              previousMemberships: partPreviousMemberships,
              candidateMemberships: partCandidateMemberships,
              exploratory: exploratory || partition.summaries.length < 100,
              compatibleEmbeddingSpace: compatiblePrevious,
            }),
          );
        }
        candidates = matchedCandidates;
      } else {
        const candidateMemberships: {
          traceId: string;
          topicVersionId: string | null;
        }[] = [];
        const yieldIfNeeded = createEventLoopYielder();
        for (const summary of summaries) {
          if (summary.traceId === null)
            throw new Error("Topics processing requires a trace summary.");
          candidateMemberships.push({
            traceId: summary.traceId,
            topicVersionId: classifyTopic(summary.embedding, prototypes)
              .topicId,
          });
          const pause = yieldIfNeeded();
          if (pause) await pause;
        }
        candidates = matchTopicContinuity({
          previousTopics: previous.topics,
          candidateTopics: candidates,
          previousMemberships,
          candidateMemberships,
          exploratory,
          compatibleEmbeddingSpace: compatiblePrevious,
        });
      }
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
        reused.set(old.topicVersionId, {
          ...old,
          labels: candidate.labels.length > 0 ? candidate.labels : old.labels,
        });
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
    const evidence =
      clusteringMode === "per_label"
        ? (
            await Promise.all(
              labelPartitions.map(async (partition) => {
                const partCandidates = candidates.filter(
                  (candidate) =>
                    primaryTopicLabel(candidate.labels) === partition.label,
                );
                if (partCandidates.length === 0) return [];
                return buildNamingEvidence(
                  partition.summaries,
                  await retainPopulatedTopics(
                    partition.summaries,
                    partCandidates.map((candidate) => ({
                      id: candidate.topicVersionId,
                      centroid: candidate.centroid,
                      radius: candidate.radius,
                    })),
                  ),
                );
              }),
            )
          ).flat()
        : await buildNamingEvidence(
            summaries,
            await retainPopulatedTopics(
              summaries,
              candidates.map((candidate) => ({
                id: candidate.topicVersionId,
                centroid: candidate.centroid,
                radius: candidate.radius,
              })),
            ),
          );
    await scope.save("naming");
    const topics: TopicDefinition[] = [];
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
    for (const group of evidence) {
      const retained = reused.get(group.id);
      if (retained) {
        topics.push(retained);
        continue;
      }
      const candidate = candidates.find(
        (topic) => topic.topicVersionId === group.id,
      )!;
      const categoryLabel = primaryTopicLabel(candidate.labels) ?? undefined;
      const costDetails: Record<string, number> = {};
      const label = await instrumentAsync(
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
      ).catch((error: unknown) => {
        if (
          error instanceof TopicsProviderUnavailable &&
          error.reason === "content_filter"
        )
          return null;
        throw error;
      });
      topics.push({
        ...candidate,
        projectId: scope.projectId,
        createdByRunId: run.id,
        createdAt: run.createdAt,
        costDetails,
        labels: candidate.labels,
        name: label?.name ?? `Unnamed topic ${topics.length + 1}`,
        description:
          label?.description ??
          "The model's content filter prevented naming this topic. Its traces and assignments were preserved.",
        representativeSummaries: label?.representativeSummaries ?? [],
        metadata: {
          ...candidate.metadata,
          effectiveMemberCount: group.count,
          ...(label && {
            selectedMemberCount: label.selectedMemberCount,
            namingSampled: label.namingSampled,
          }),
          namingModel: models.clustering.model,
          ...(!label && { namingFailure: "content_filter" }),
        },
      });
      if (label) metrics.result("naming", "generated");
      if (label && label.name === renamedFrom.get(group.id)?.name)
        metrics.result("naming", "name_kept");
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
    const unnamed = run.topics.filter(
      (topic) => topic.metadata.namingFailure === "content_filter",
    ).length;
    run = await saveTopicRun({
      ...run,
      status: "completed",
      error: unnamed
        ? `The model's content filter prevented naming ${unnamed} topic${unnamed === 1 ? "" : "s"}. Traces and assignments were preserved. Choose another clustering model, then run Update topics to retry naming.`
        : null,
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

/** Groups are named independently, so a name taken in the run gets one conflict-aware retry. */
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
  const conflict = named.get(label.name.toLowerCase());
  if (conflict) {
    metrics.result("naming", "name_conflict");
    // The first name is valid, so a failed rename keeps it.
    label = await nameGroup(conflict).then(
      ({ output }) => output,
      (error: unknown) => {
        metrics.error("naming", error);
        return label;
      },
    );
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

function partitionSummariesByLabel(
  summaries: readonly TopicSummary[],
  configuredLabels: readonly string[],
): { label: string; summaries: TopicSummary[] }[] {
  const buckets = new Map<string, TopicSummary[]>();
  for (const summary of summaries) {
    const label = primaryTopicLabel(summary.labels);
    if (!label) continue;
    const list = buckets.get(label) ?? [];
    list.push(summary);
    buckets.set(label, list);
  }
  const orderedLabels: string[] = [];
  const seen = new Set<string>();
  for (const label of configuredLabels) {
    if (buckets.has(label) && !seen.has(label)) {
      orderedLabels.push(label);
      seen.add(label);
    }
  }
  for (const label of [...buckets.keys()].sort()) {
    if (!seen.has(label)) {
      orderedLabels.push(label);
      seen.add(label);
    }
  }
  return orderedLabels.map((label) => ({
    label,
    summaries: buckets.get(label)!,
  }));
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
  execution: UpdateExecution,
) {
  const facetNames = new Map(
    (await listTopicFacets(execution.projectId)).map((facet) => [
      facet.id,
      facet.name,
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
          const current = analysis
            ? null
            : await getPublishedTopicRun(execution.projectId, facet.facetId);
          const previous =
            current?.facetVersion === facet.version ? current : null;
          const cohort = analysis
            ? await topicAnalysisCohort({
                projectId: execution.projectId,
                filter: analysis.filter,
                timeRange: execution.input.timeRange,
                seed: analysis.seed,
              })
            : {
                sample: {
                  seed: "topics-snapshot",
                  limit: TOPICS_SLICE_MAX_TRACES,
                },
              };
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
            facetNames.get(facet.facetId),
            progress,
            summaries,
            accepted,
            previous,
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
    !(await readTopicExecutionSummary(projectId, executionId))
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
  const metadata = await readTopicExecutionSummary(projectId, executionId);
  // Snapshot may have been deleted while this job was queued.
  if (!metadata) return;
  if (metadata.input.operation !== "update")
    throw new Error("Manual Topics runs can no longer be processed.");
  const execution: UpdateExecution = { ...metadata, input: metadata.input };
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
 * published map of the facet, or the snapshot no rule owns while the rule has
 * none. Another rule's map and another facet version are not continued.
 */
async function continuedMap(
  projectId: string,
  ruleId: string,
  facet: TopicFacetVersion,
): Promise<TopicRun | null> {
  const own = await getTopicRuleMap(projectId, ruleId, facet.facetId);
  const serving = own
    ? null
    : await getPublishedTopicRun(projectId, facet.facetId);
  const current = own ?? (serving?.ruleId ? null : serving);
  return current?.facetVersion === facet.version ? current : null;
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
          )?.name,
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
