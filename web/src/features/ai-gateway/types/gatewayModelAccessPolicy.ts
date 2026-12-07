import { z } from "zod/v4";

import {
  GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_TARGETS,
  GATEWAY_MODEL_ACCESS_POLICY_PATTERN_MAX_LENGTH,
  GATEWAY_REASONING_LEVELS,
} from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import { isGatewayModelExcludePattern } from "@/src/features/ai-gateway/fns/gatewayModelPatterns";
import {
  createGatewayTargetAssignmentsInputSchema,
  type GatewayTargetAssignmentInput,
} from "@/src/features/ai-gateway/types/gatewayTargetAssignment";

const patternSchema = z
  .string()
  .trim()
  .min(1, "Model pattern cannot be empty")
  .max(
    GATEWAY_MODEL_ACCESS_POLICY_PATTERN_MAX_LENGTH,
    `Model pattern must be at most ${GATEWAY_MODEL_ACCESS_POLICY_PATTERN_MAX_LENGTH} characters`,
  )
  .refine(
    (pattern) =>
      !isGatewayModelExcludePattern(pattern) ||
      pattern.slice(1).trim().length > 0,
    "Exclude pattern cannot be empty",
  );

const normalizedPatternsSchema = z
  .array(patternSchema)
  .max(
    GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS,
    `Add at most ${GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS} model patterns`,
  )
  .transform((patterns) => [...new Set(patterns)]);

const hasIncludePattern = (patterns: readonly string[]) =>
  patterns.some((pattern) => !isGatewayModelExcludePattern(pattern));

export const GATEWAY_POLICY_INCLUDE_REQUIRED_MESSAGE =
  "Add at least one include pattern (for example `*`) when excluding models";

/** Patterns for a model access policy: must include at least one include pattern. */
export const GatewayModelAccessPolicyPatternsSchema = normalizedPatternsSchema
  .refine((patterns) => patterns.length > 0, "Add at least one model pattern")
  .refine(hasIncludePattern, GATEWAY_POLICY_INCLUDE_REQUIRED_MESSAGE);

export type GatewayModelAccessPolicyAssignmentInput =
  GatewayTargetAssignmentInput;

export const GatewayModelAccessPolicyAssignmentsInputSchema =
  createGatewayTargetAssignmentsInputSchema({
    emptyMessage: "Select who this policy applies to",
    maxTargets: GATEWAY_MODEL_ACCESS_POLICY_MAX_TARGETS,
  });

export type GatewayModelAccessPolicyAssignment =
  | { id: string; scope: "ORGANIZATION"; label: string }
  | {
      id: string;
      scope: "GROUP";
      groupId: string | null;
      label: string | null;
    }
  | {
      id: string;
      scope: "USER";
      userId: string | null;
      label: string | null;
      email: string | null;
    }
  | {
      id: string;
      scope: "API_KEY";
      apiKeyId: string | null;
      label: string | null;
    };

export const GatewayReasoningLevelSchema = z.enum(GATEWAY_REASONING_LEVELS);
export type GatewayReasoningLevel = z.infer<typeof GatewayReasoningLevelSchema>;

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
  assignments: GatewayModelAccessPolicyAssignment[];
};

export type GatewayEffectiveModelAccessPolicy = {
  allowedModels: string[];
  onlyPricedModels: boolean;
  allowFastMode: boolean;
  maxReasoningLevel: GatewayReasoningLevel | null;
};
