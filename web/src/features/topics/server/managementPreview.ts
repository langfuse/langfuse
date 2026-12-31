import { type FilterState } from "@langfuse/shared";
import {
  type TopicFacetRef,
  type TopicTimeRange,
} from "@langfuse/shared/topics";
import {
  readTopicsModelSettings,
  selectTopicTracePreview,
} from "@langfuse/shared/topics/server";

/** Read-only preview; the caller checks access and validates the pinned facets. */
export async function previewTopicSelection(
  projectId: string,
  input: {
    window: TopicTimeRange;
    filter: FilterState;
    sampling?: number;
    sampleLimit?: number;
    facets?: TopicFacetRef[];
  },
) {
  const config =
    (input.facets?.length ?? 0) > 0
      ? await readTopicsModelSettings(projectId)
      : null;
  return selectTopicTracePreview({
    ...input,
    projectId,
    embeddingConfig: config?.embedding
      ? {
          embeddingModel: config.embedding.model,
          embeddingDimensions: config.embeddingDimensions,
        }
      : undefined,
  });
}
