import { type FilterState } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import {
  type TopicFacetRef,
  type TopicTimeRange,
} from "@langfuse/shared/topics";
import { selectTopicTracePreview } from "@langfuse/shared/topics/server";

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
      ? await prisma.topicConfig.findUnique({
          where: { projectId },
          select: { embeddingModel: true, embeddingDimensions: true },
        })
      : null;
  return selectTopicTracePreview({
    ...input,
    projectId,
    embeddingConfig: config?.embeddingModel
      ? {
          embeddingModel: config.embeddingModel,
          embeddingDimensions: config.embeddingDimensions,
        }
      : undefined,
  });
}
