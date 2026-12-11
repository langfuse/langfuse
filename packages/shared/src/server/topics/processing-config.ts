import { prisma } from "../../db";
import { env } from "../../env";
import {
  topicProcessingConfigSchema,
  type TopicProcessingConfig,
} from "../../topics";

export type ResolvedTopicProcessingConfig = TopicProcessingConfig & {
  /** Always set: the env default when the project does not override it. */
  llmTimeoutMs: number;
};

/**
 * The project's Topics processing knobs. Fields left null in
 * `topic_configs.processing` fall back to the deployment-wide env defaults, so
 * self-hosted instances keep controlling the baseline via env and projects can
 * tighten it per model/server.
 */
export async function getTopicProcessingConfig(
  projectId: string,
): Promise<ResolvedTopicProcessingConfig> {
  const config = await prisma.topicConfig.findUnique({
    where: { projectId },
    select: { processing: true },
  });
  const stored = topicProcessingConfigSchema
    .partial()
    .parse((config?.processing as Record<string, unknown> | null) ?? {});
  return {
    maxOutputTokens: stored.maxOutputTokens ?? 512,
    llmTimeoutMs: stored.llmTimeoutMs ?? env.LANGFUSE_TOPICS_LLM_TIMEOUT_MS,
    maxRetries: stored.maxRetries ?? 2,
    maxConcurrentLlmCalls: stored.maxConcurrentLlmCalls ?? undefined,
  };
}
