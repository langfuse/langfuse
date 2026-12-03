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

const GatewayModelAccessPolicyAssignmentInputSchema = z.discriminatedUnion(
  "scope",
  [
    z.object({ scope: z.literal("ORGANIZATION") }),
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
  )
  .refine(
    (assignments) =>
      assignments.length === 1 ||
      assignments.every((assignment) => assignment.scope !== "ORGANIZATION"),
    "Everyone cannot be combined with specific groups, users, or API keys",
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
  allowedModels: string[];
  onlyPricedModels: boolean;
  updatedAt: Date;
  assignments: GatewayModelAccessPolicyAssignment[];
};

export type GatewayEffectiveModelAccessPolicy = {
  allowedModels: string[];
  onlyPricedModels: boolean;
};
