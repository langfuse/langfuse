import { z } from "zod";

export const HALO_SUPPORTED_ADAPTERS = [
  "anthropic",
  "bedrock",
  "openai",
  "google-vertex-ai",
  "azure",
  "google-ai-studio",
] as const;

export type HaloSupportedAdapter = (typeof HALO_SUPPORTED_ADAPTERS)[number];

const HALO_SUPPORTED_ADAPTER_SET = new Set<string>(HALO_SUPPORTED_ADAPTERS);

export function isHaloSupportedAdapter(
  adapter: string,
): adapter is HaloSupportedAdapter {
  return HALO_SUPPORTED_ADAPTER_SET.has(adapter);
}

export const HaloModelSourceSchema = z.enum([
  "instance",
  "organization_connection",
  "project_connection",
]);
export type HaloModelSource = z.infer<typeof HaloModelSourceSchema>;

export const HaloReasoningStrategySchema = z.enum([
  "adaptive",
  "effort_medium",
  "responses_auto",
  "none",
]);
export type HaloReasoningStrategy = z.infer<typeof HaloReasoningStrategySchema>;

export const HaloModelParamsSchema = z.object({
  reasoningStrategy: HaloReasoningStrategySchema.optional(),
});
export type HaloModelParams = z.infer<typeof HaloModelParamsSchema>;

export const HaloModelBlockReasonSchema = z.enum([
  "LLM_CONNECTION_DELETED",
  "LLM_CONNECTION_INACCESSIBLE",
]);
export type HaloModelBlockReason = z.infer<typeof HaloModelBlockReasonSchema>;

export type InAppAgentAvailabilityReason =
  | "instance_disabled"
  | "project_config_blocked"
  | "organization_config_blocked"
  | "ai_features_disabled"
  | "instance_model_unconfigured";

export type InAppAgentAvailabilityDecision =
  | {
      available: true;
      source: HaloModelSource;
      model: string;
      smallModel: string | null;
      provider: string;
      adapter: string;
      llmApiKeyId: string | null;
      connectionScope: "project" | "organization" | null;
      configScope: "project" | "organization" | null;
      aiFeaturesEnabled: boolean;
      instanceModelConfigured: boolean;
    }
  | {
      available: false;
      reason: InAppAgentAvailabilityReason;
      blockedScope: "project" | "organization" | null;
      blockReason: HaloModelBlockReason | null;
      blockMessage: string | null;
      provider: string | null;
      model: string | null;
      aiFeaturesEnabled: boolean;
      instanceModelConfigured: boolean;
    };

export const UpsertOrganizationHaloModelConfigInputSchema = z.object({
  orgId: z.string().min(1),
  llmApiKeyId: z.string().min(1),
  model: z.string().trim().min(1, "Model name is required"),
  smallModel: z
    .string()
    .trim()
    .transform((v) => (v.length > 0 ? v : null))
    .nullable()
    .optional(),
});

export const UpsertProjectHaloModelConfigInputSchema = z.object({
  projectId: z.string().min(1),
  llmApiKeyId: z.string().min(1),
  model: z.string().trim().min(1, "Model name is required"),
  smallModel: z
    .string()
    .trim()
    .transform((v) => (v.length > 0 ? v : null))
    .nullable()
    .optional(),
});
