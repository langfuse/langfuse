import {
  primaryTopicLabel,
  type TopicAssignment,
  type TopicEmbeddingConfig,
  type TopicFacetRef,
  type TopicRun,
  type TopicSummary,
} from "@langfuse/shared/topics";
import { createTopicClassifier, type TopicEmbedding } from "./classifier";

type AssignedSummary = Pick<
  TopicSummary,
  | "traceId"
  | "sessionId"
  | "environment"
  | "traceName"
  | "unitStartTime"
  | "createdAt"
  | "labels"
> & { embedding: TopicEmbedding };

type TopicAssignmentTarget = {
  projectId: string;
  facet: TopicFacetRef;
  embeddingConfig: TopicEmbeddingConfig;
  run: TopicRun;
  /** The matched rule online; the run's rule for a fit. */
  ruleId: string | null;
  origin: TopicAssignment["origin"];
  createdAt: string;
  coordinates?: Map<string, [number, number]>;
};

/** Classifies trace summaries onto a map built from the same facet version and vector space. */
export const topicAssignmentRows = (
  input: TopicAssignmentTarget & { summaries: AssignedSummary[] },
): TopicAssignment[] => createTopicAssigner(input)(input.summaries);

/** The assigner of one map, for callers that assign in several batches. */
export function createTopicAssigner(
  input: TopicAssignmentTarget,
): (summaries: AssignedSummary[]) => TopicAssignment[] {
  const { projectId, facet, embeddingConfig, run } = input;
  if (
    run.projectId !== projectId ||
    run.facetId !== facet.facetId ||
    run.facetVersion !== facet.version ||
    run.topics.some(
      (topic) => topic.centroid.length !== embeddingConfig.embeddingDimensions,
    ) ||
    run.config.embeddingModel !== embeddingConfig.embeddingModel
  )
    throw new Error("Target map is incompatible with this facet version.");
  // Parents only group topics; traces go to leaves.
  const leaves = run.topics.filter((topic) => topic.type !== "parent");
  const prototype = (topic: (typeof leaves)[number]) => ({
    id: topic.topicVersionId,
    centroid: topic.centroid,
    radius: topic.radius,
  });
  // A per-label map only places a summary among topics of its own label.
  const perLabel = run.config.clusteringMode === "per_label";
  const byLabel = new Map<string, ReturnType<typeof prototype>[]>();
  for (const topic of leaves) {
    const label = perLabel ? (primaryTopicLabel(topic.labels) ?? "") : "";
    byLabel.set(label, [...(byLabel.get(label) ?? []), prototype(topic)]);
  }
  // Packed on first use: one summary only needs the topics of its own label.
  const classifiers = new Map<
    string,
    ReturnType<typeof createTopicClassifier>["classify"] | null
  >();
  const classifierFor = (label: string) => {
    let classify = classifiers.get(label);
    if (classify === undefined) {
      const prototypes = byLabel.get(label);
      classify = prototypes ? createTopicClassifier(prototypes).classify : null;
      classifiers.set(label, classify);
    }
    return classify;
  };
  return (summaries) =>
    summaries.map((summary) => {
      if (summary.traceId === null)
        throw new Error("Topics processing requires a trace summary.");
      const classify = classifierFor(
        perLabel ? (primaryTopicLabel(summary.labels) ?? "") : "",
      );
      const assigned = classify
        ? classify(summary.embedding)
        : { topicId: null, distance: null, runnerUpDistance: null };
      const topic = run.topics.find(
        (candidate) => candidate.topicVersionId === assigned.topicId,
      );
      return {
        coordinates: input.coordinates?.get(summary.traceId) ?? null,
        projectId,
        facetId: facet.facetId,
        facetVersion: facet.version,
        sessionId: summary.sessionId,
        traceId: summary.traceId,
        environment: summary.environment,
        traceName: summary.traceName,
        unitStartTime: summary.unitStartTime,
        summaryProcessedAt: summary.createdAt,
        runId: run.id,
        ruleId: input.ruleId,
        topicId: topic?.topicId ?? null,
        topicVersionId: topic?.topicVersionId ?? null,
        distance: assigned.distance,
        runnerUpDistance: assigned.runnerUpDistance,
        origin: input.origin,
        createdAt: input.createdAt,
      };
    });
}
