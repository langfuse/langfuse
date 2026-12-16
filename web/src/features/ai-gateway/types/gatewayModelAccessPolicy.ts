import { z } from "zod/v4";

import {
  GATEWAY_MODEL_ACCESS_POLICY_MAX_TARGETS,
  GATEWAY_REASONING_LEVELS,
} from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import { GatewayModelPatternsRequiredIncludeSchema } from "@/src/features/ai-gateway/types/gatewayModelPatternsSchema";
import {
  createGatewayTargetAssignmentsInputSchema,
  type GatewayTargetAssignment,
  type GatewayTargetAssignmentInput,
} from "@/src/features/ai-gateway/types/gatewayTargetAssignment";

/** Patterns for a model access policy: must include at least one include pattern. */
export const GatewayModelAccessPolicyPatternsSchema =
  GatewayModelPatternsRequiredIncludeSchema;

export type GatewayModelAccessPolicyAssignmentInput =
  GatewayTargetAssignmentInput;

export const GatewayModelAccessPolicyAssignmentsInputSchema =
  createGatewayTargetAssignmentsInputSchema({
    emptyMessage: "Select who this policy applies to",
    maxTargets: GATEWAY_MODEL_ACCESS_POLICY_MAX_TARGETS,
  });

export const GatewayReasoningLevelSchema = z.enum(GATEWAY_REASONING_LEVELS);
export type GatewayReasoningLevel = z.infer<typeof GatewayReasoningLevelSchema>;

/** Stored `config` JSONB shape for `GatewayPolicy` rows with `type = MODEL_ACCESS`. */
export const GatewayModelAccessConfigSchema = z
  .object({
    modelPatterns: z.array(z.string()).default([]),
    onlyPricedModels: z.boolean().default(false),
    allowFastMode: z.boolean().default(true),
    maxReasoningLevel: GatewayReasoningLevelSchema.nullable().default(null),
  })
  .strict();
export type GatewayModelAccessConfig = z.infer<
  typeof GatewayModelAccessConfigSchema
>;

export type GatewayPolicyRequestOptions = {
  allowFastMode: boolean;
  maxReasoningLevel: GatewayReasoningLevel | null;
};

export type GatewayModelAccessPolicyRow = {
  id: string;
  name: string;
  allowedModels: string[];
  onlyPricedModels: boolean;
  allowFastMode: boolean;
  maxReasoningLevel: GatewayReasoningLevel | null;
  updatedAt: Date;
  assignments: GatewayTargetAssignment[];
};

export type GatewayEffectiveModelAccessPolicy = {
  allowedModels: string[];
  onlyPricedModels: boolean;
  allowFastMode: boolean;
  maxReasoningLevel: GatewayReasoningLevel | null;
};
