import type { Prisma, TopicConfig } from "@prisma/client";
import { prisma } from "../../db";
import type {
  OrganizationTopicsSettings,
  TopicsModelSettings,
} from "../../topics";

const provider = { select: { provider: true } } as const;
export const topicModelProviders = {
  summaryLlmApiKey: provider,
  embeddingLlmApiKey: provider,
  clusteringLlmApiKey: provider,
} as const;

type ConfigWithProviders = Prisma.TopicConfigGetPayload<{
  include: typeof topicModelProviders;
}>;

/** Model names survive connection deletion. Never treat a missing key as opting out of management. */
export function managesTopicModels(config: TopicConfig | null | undefined) {
  return Boolean(config?.summaryModel);
}

export function topicModelSettings(
  row: ConfigWithProviders | null,
): TopicsModelSettings {
  const slot = (
    connection: { provider: string } | null,
    model: string | null,
  ) => (connection && model ? { provider: connection.provider, model } : null);
  return {
    summary: slot(row?.summaryLlmApiKey ?? null, row?.summaryModel ?? null),
    embedding: slot(
      row?.embeddingLlmApiKey ?? null,
      row?.embeddingModel ?? null,
    ),
    embeddingDimensions: row?.embeddingDimensions ?? 1024,
    clustering: slot(
      row?.clusteringLlmApiKey ?? null,
      row?.clusteringModel ?? null,
    ),
  };
}

export function topicPolicyLimits(row: TopicConfig | null) {
  return {
    maxSampling: row?.maxSampling ?? null,
    requireFilter: row?.requireFilter ?? false,
    maxSnapshotTraces: row?.maxSnapshotTraces ?? null,
  };
}

export async function readOrganizationTopicsSettings(
  organizationId: string,
): Promise<OrganizationTopicsSettings> {
  const row = await prisma.topicConfig.findUnique({
    where: { organizationId },
    include: topicModelProviders,
  });
  return {
    models: managesTopicModels(row) ? topicModelSettings(row) : null,
    ...topicPolicyLimits(row),
  };
}

export async function getProjectTopicsPolicy(
  projectId: string,
  db: Prisma.TransactionClient = prisma,
) {
  const project = await db.project.findUniqueOrThrow({
    where: { id: projectId },
    select: { organization: { select: { topicConfig: true } } },
  });
  const row = project.organization.topicConfig;
  return {
    ...topicPolicyLimits(row),
    managedByOrganization: managesTopicModels(row),
    modelsAvailable: Boolean(
      row?.summaryLlmApiKeyId &&
      row.summaryModel &&
      row.embeddingLlmApiKeyId &&
      row.embeddingModel &&
      row.clusteringLlmApiKeyId &&
      row.clusteringModel,
    ),
  };
}
