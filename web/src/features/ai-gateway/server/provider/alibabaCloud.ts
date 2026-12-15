import { z } from "zod/v4";

import {
  ALIBABA_CLOUD_LEGACY_HOSTS,
  ALIBABA_CLOUD_REGIONS,
  ALIBABA_CLOUD_WORKSPACE_ID_PATTERN,
} from "@/src/features/ai-gateway/constants/alibabaCloudRegions";

export const GatewayAlibabaCloudConfigSchema = z
  .object({
    region: z.enum(ALIBABA_CLOUD_REGIONS),
    workspaceId: z
      .string()
      .regex(ALIBABA_CLOUD_WORKSPACE_ID_PATTERN)
      .optional(),
  })
  .strict()
  .refine(
    (config) =>
      Boolean(config.workspaceId) ||
      Object.hasOwn(ALIBABA_CLOUD_LEGACY_HOSTS, config.region),
    "A workspace ID is required for this Alibaba Cloud region",
  );

export type GatewayAlibabaCloudConfig = z.infer<
  typeof GatewayAlibabaCloudConfigSchema
>;

export function alibabaCloudOrigin(config: GatewayAlibabaCloudConfig) {
  if (config.workspaceId) {
    return `https://${config.workspaceId}.${config.region}.maas.aliyuncs.com`;
  }
  const legacyHost = ALIBABA_CLOUD_LEGACY_HOSTS[config.region];
  if (!legacyHost) {
    throw new Error(
      `Alibaba Cloud region ${config.region} requires a workspace ID`,
    );
  }
  return `https://${legacyHost}`;
}

export function alibabaCloudModelsUrl(config: GatewayAlibabaCloudConfig) {
  return new URL(`${alibabaCloudOrigin(config)}/api/v1/models`);
}

const modelListSuccessSchema = z.object({
  success: z.literal(true),
});

export function isSuccessfulAlibabaCloudModelList(body: unknown) {
  return modelListSuccessSchema.safeParse(body).success;
}
