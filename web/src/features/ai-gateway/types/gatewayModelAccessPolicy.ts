import { z } from "zod/v4";

import { GATEWAY_REASONING_LEVELS } from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import { GATEWAY_TARGET_MAX_ASSIGNMENTS } from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import {
  createGatewayTargetAssignmentsInputSchema,
  type GatewayTargetAssignment,
} from "@/src/features/ai-gateway/types/gatewayTargetAssignment";

export const GatewayModelAccessPolicyAssignmentsInputSchema =
  createGatewayTargetAssignmentsInputSchema({
    emptyMessage: "Select who this policy applies to",
    maxTargets: GATEWAY_TARGET_MAX_ASSIGNMENTS,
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
