import {
  primaryTopicLabel,
  type TopicAssignment,
  type TopicEmbeddingConfig,
  type TopicFacetRef,
  type TopicRun,
  type TopicSummary,
} from "@langfuse/shared/topics";
import { classifyTopic } from "./classifier";

/** Classifies trace summaries onto a map built from the same facet version and vector space. */
export function topicAssignmentRows(input: {
  projectId: string;
  facet: TopicFacetRef;
  embeddingConfig: TopicEmbeddingConfig;
  summaries: TopicSummary[];
  run: TopicRun;
  /** The matched rule online; the run's rule for a fit. */
  ruleId: string | null;
  origin: TopicAssignment["origin"];
  createdAt: string;
  coordinates?: Map<string, [number, number]>;
}): TopicAssignment[] {
  const { projectId, facet, embeddingConfig } = input;
  // Parents group leaves and are never assigned (PoC hierarchy).
  const run = {
    ...input.run,
    topics: input.run.topics.filter((topic) => topic.kind !== "parent"),
  };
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
  const partitionByLabel = run.config.clusteringMode === "per_label";
  const prototypes = run.topics.map((topic) => ({
    id: topic.topicVersionId,
    centroid: topic.centroid,
    radius: topic.radius,
  }));
  const prototypesByLabel = new Map<string, typeof prototypes>();
  if (partitionByLabel) {
    for (const topic of run.topics) {
      const label = primaryTopicLabel(topic.labels);
      if (!label) continue;
      const list = prototypesByLabel.get(label) ?? [];
      list.push({
        id: topic.topicVersionId,
        centroid: topic.centroid,
        radius: topic.radius,
      });
      prototypesByLabel.set(label, list);
    }
  }
  const topicsByVersionId = new Map(
    run.topics.map((topic) => [topic.topicVersionId, topic]),
  );
  const excluded = new Set(
    Array.isArray(run.config.excludedLabels)
      ? (run.config.excludedLabels as string[])
      : [],
  );
  return input.summaries
    .filter((summary) => !excluded.has(primaryTopicLabel(summary.labels) ?? ""))
    .map((summary) => {
      if (summary.traceId === null)
        throw new Error("Topics processing requires a trace summary.");
      const candidatePrototypes = partitionByLabel
        ? (() => {
            const label = primaryTopicLabel(summary.labels);
            return label ? (prototypesByLabel.get(label) ?? []) : [];
          })()
        : prototypes;
      const assigned =
        candidatePrototypes.length > 0
          ? classifyTopic(summary.embedding, candidatePrototypes)
          : { topicId: null, distance: null, runnerUpDistance: null };
      const topic = assigned.topicId
        ? topicsByVersionId.get(assigned.topicId)
        : undefined;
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
