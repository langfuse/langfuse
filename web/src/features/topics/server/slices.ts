import { createHash, randomUUID } from "node:crypto";
import { InvalidRequestError, LangfuseNotFoundError } from "@langfuse/shared";
import {
  TOPICS_ANALYSIS_MIN_TRACES,
  TOPICS_ANALYSIS_SAMPLING_SEED,
  TOPICS_ANALYSIS_SMALL_SAMPLE_MIN_TRACES,
  TOPICS_SLICE_MAX_TRACES,
  type TopicSnapshotSummarize,
  type TopicFacetRef,
  type TopicRule,
  type TopicTimeRange,
} from "@langfuse/shared/topics";
import {
  countTopicCohortTraces,
  createTopicExecution,
  enqueueTopicExecution,
  enqueueTopicSnapshotSetup,
  estimateTopicSummaryCounts,
  getTopicRuleRefits,
  getTopicRuleRefreshStatuses,
  getTopicsModels,
  listTopicAnalysisExecutions,
  listTopicFacets,
  listTopicRules,
  nightlyRefitSlot,
  readTopicExecution,
  topicAnalysisCohort,
  type TopicRequestActor,
} from "@langfuse/shared/topics/server";
import { logger } from "@langfuse/shared/src/server";
import { countUnsummarizedTopicTraces } from "./traceSelection";

type Filter = TopicRule["filter"];
/** Rules with their last update, and one-off analyses, for the map picker. */
export async function topicMapsOverview(projectId: string) {
  const [rules, refits, executions] = await Promise.all([
    listTopicRules(projectId),
    getTopicRuleRefits(projectId),
    listTopicAnalysisExecutions(projectId),
  ]);
  const refreshes = await getTopicRuleRefreshStatuses(
    projectId,
    rules.map((rule) => rule.id),
  );
  // The project's latest nightly slot; its time of day repeats every day.
  const dailyRefitAt = nightlyRefitSlot(projectId, new Date()).toISOString();
  return {
    rules: rules.map((rule, index) => ({
      ...rule,
      lastRefitAt: refits.get(rule.id)?.toISOString() ?? null,
      dailyRefitAt,
      refresh: refreshes[index],
    })),
    analyses: executions.map((execution) => ({
      id: execution.id,
      label: execution.input.analysis.label,
      summarize: execution.input.analysis.summarize,
      filter: execution.input.analysis.filter,
      facetIds: execution.input.facets.map(({ facetId }) => facetId),
      status: execution.status,
      updatedAt: execution.updatedAt,
      createdAt: execution.createdAt,
      timeRange: execution.input.timeRange,
      traceCount: Math.max(
        0,
        ...execution.facets.map((facet) => facet.counts.requested),
      ),
    })),
  };
}

/** Every ref must name a version of a facet in this project; only latest versions can summarize. */
export async function requireTopicFacetVersions(
  projectId: string,
  facets: TopicFacetRef[],
  { summarize = false }: { summarize?: boolean } = {},
) {
  const byId = new Map(
    (await listTopicFacets(projectId)).map((f) => [f.id, f.versions]),
  );
  for (const { facetId, version } of facets) {
    const versions = byId.get(facetId);
    if (!versions?.some((v) => v.version === version))
      throw new LangfuseNotFoundError(
        "Facet version not found in this project.",
      );
    if (summarize && versions[0].version !== version)
      throw new InvalidRequestError(
        "Only the latest facet version can generate new summaries.",
      );
  }
}

export async function requireAnalysis(projectId: string, executionId: string) {
  const execution = await readTopicExecution(projectId, executionId);
  if (!execution) throw new LangfuseNotFoundError("Analysis not found.");
  return execution;
}

async function embeddingConfig(projectId: string) {
  const models = await getTopicsModels(projectId);
  if (!models)
    throw new InvalidRequestError(
      "Choose summary, embedding, and clustering models in the Topics model settings first.",
    );
  return {
    embeddingModel: models.embedding.model,
    embeddingDimensions: models.embedding.dimensions,
  };
}

/**
 * About how many traces an analysis would cluster, per facet: summarized traces
 * in the slice, up to the seeded sample its run clusters. Run needs enough.
 */
export async function previewTopicAnalysis(
  input: {
    projectId: string;
    filter: Filter;
    timeRange: TopicTimeRange;
    facets: TopicFacetRef[];
  },
  { unsummarized = true }: { unsummarized?: boolean } = {},
) {
  const [cohort, config] = await Promise.all([
    topicAnalysisCohort({
      projectId: input.projectId,
      filter: input.filter,
      timeRange: input.timeRange,
      seed: TOPICS_ANALYSIS_SAMPLING_SEED,
    }),
    embeddingConfig(input.projectId),
  ]);
  // The cohort size sets how many traces the estimates sample.
  const matchedTraceCount = await countTopicCohortTraces(
    input.projectId,
    cohort.traces,
  );
  const [estimates, unsummarizedCount] = await Promise.all([
    estimateTopicSummaryCounts({
      projectId: input.projectId,
      facets: input.facets,
      embeddingConfig: config,
      timeRange: input.timeRange,
      cohort: { ...cohort.traces, size: matchedTraceCount },
    }),
    // An estimate for the summarize option; a slow scan must not block the snapshot.
    unsummarized
      ? countUnsummarizedTopicTraces({
          ...input,
          embeddingConfig: config,
          cohortSize: matchedTraceCount,
        }).catch((error: unknown) => {
          logger.warn("Topics snapshot could not count unsummarized traces", {
            projectId: input.projectId,
            error,
          });
          return null;
        })
      : null,
  ]);
  const counts = estimates.map((estimate) => ({
    ...estimate,
    count: Math.min(estimate.count, TOPICS_SLICE_MAX_TRACES),
  }));
  const summarizedCount = Math.min(...counts.map(({ count }) => count));
  return {
    matchedTraceCount,
    unsummarizedCount,
    capped: summarizedCount >= TOPICS_SLICE_MAX_TRACES,
    summarized: counts,
    summarizedCount,
    minimumTraceCount: TOPICS_ANALYSIS_MIN_TRACES,
    smallSampleMinimumTraceCount: TOPICS_ANALYSIS_SMALL_SAMPLE_MIN_TRACES,
    ready: summarizedCount >= TOPICS_ANALYSIS_MIN_TRACES,
  };
}

/**
 * Starts a snapshot: a one-off clustering run over a summarized slice. With
 * `summarize`, its controller first summarizes up to that many more traces.
 */
export async function startTopicAnalysis(
  input: {
    projectId: string;
    label: string;
    filter: Filter;
    timeRange: TopicTimeRange;
    facets: TopicFacetRef[];
    summarize?: TopicSnapshotSummarize;
  },
  actor: string | (TopicRequestActor & { requestId: string }),
) {
  await requireTopicFacetVersions(input.projectId, input.facets, {
    summarize: input.summarize !== undefined,
  });
  const preview = await previewTopicAnalysis(input, {
    unsummarized: input.summarize !== undefined,
  });
  // Without a count, the selection itself bounds what gets summarized.
  const extra = input.summarize
    ? Math.min(
        input.summarize.limit,
        preview.unsummarizedCount ?? input.summarize.limit,
      )
    : 0;
  const grouped = preview.summarizedCount + extra;
  if (grouped < TOPICS_ANALYSIS_SMALL_SAMPLE_MIN_TRACES)
    throw new InvalidRequestError(
      `A snapshot needs at least ${TOPICS_ANALYSIS_SMALL_SAMPLE_MIN_TRACES} summarized traces in this slice.`,
    );
  const summarize = extra > 0 ? input.summarize : undefined;
  const requestId = typeof actor === "string" ? randomUUID() : actor.requestId;
  const execution = await createTopicExecution(
    {
      operation: "update",
      projectId: input.projectId,
      requestId,
      facets: input.facets,
      embeddingConfig: await embeddingConfig(input.projectId),
      timeRange: input.timeRange,
      // The fit picks small-sample clustering from the summaries it loads.
      exploratory: false,
      analysis: {
        label: input.label,
        filter: input.filter,
        seed: TOPICS_ANALYSIS_SAMPLING_SEED,
        ...(summarize ? { summarize } : {}),
      },
    },
    createHash("sha256").update(requestId).digest("hex"),
    actor,
  );
  if (execution.status === "queued")
    await (summarize
      ? enqueueTopicSnapshotSetup(input.projectId, execution.id)
      : enqueueTopicExecution(input.projectId, execution.id));
  return { id: execution.id };
}
