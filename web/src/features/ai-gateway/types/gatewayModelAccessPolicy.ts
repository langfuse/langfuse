import { z } from "zod/v4";

import {
  GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_TARGETS,
  GATEWAY_MODEL_ACCESS_POLICY_PATTERN_MAX_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import { isGatewayModelExcludePattern } from "@/src/features/ai-gateway/fns/gatewayModelPatterns";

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
      !isGatewayModelExcludePattern(pattern) || pattern.slice(1).trim().length > 0,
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

/** Patterns for a custom policy: must grant at least one include pattern. */
export const GatewayModelAccessPolicyPatternsSchema =
  normalizedPatternsSchema
    .refine((patterns) => patterns.length > 0, "Add at least one model pattern")
    .refine(hasIncludePattern, GATEWAY_POLICY_INCLUDE_REQUIRED_MESSAGE);

/** Patterns for the built-in Default policy: empty grants no models (allow-list mode). */
export const GatewayDefaultModelAccessPolicyPatternsSchema =
  normalizedPatternsSchema.refine(
    (patterns) => patterns.length === 0 || hasIncludePattern(patterns),
    GATEWAY_POLICY_INCLUDE_REQUIRED_MESSAGE,
  );

const GatewayModelAccessPolicyAssignmentInputSchema = z.discriminatedUnion(
  "scope",
  [
    z.object({ scope: z.literal("GROUP"), groupId: z.string().min(1) }),
    z.object({ scope: z.literal("USER"), userId: z.string().min(1) }),
    z.object({ scope: z.literal("API_KEY"), apiKeyId: z.string().min(1) }),
  ],
);

export type GatewayModelAccessPolicyAssignmentInput = z.infer<
  typeof GatewayModelAccessPolicyAssignmentInputSchema
>;

export const GatewayModelAccessPolicyAssignmentsInputSchema = z
  .array(GatewayModelAccessPolicyAssignmentInputSchema)
  .min(1, "Select who this policy applies to")
  .max(
    GATEWAY_MODEL_ACCESS_POLICY_MAX_TARGETS,
    `Select at most ${GATEWAY_MODEL_ACCESS_POLICY_MAX_TARGETS} targets`,
  );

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

export type GatewayModelAccessPolicyRow = {
  id: string;
  name: string;
  isDefault: boolean;
  /** False for the virtual built-in Default row before it has been customized. */
  isCustomized: boolean;
  allowedModels: string[];
  assignments: GatewayModelAccessPolicyAssignment[];
};
