import { z } from "zod/v4";

import {
  GATEWAY_RATE_LIMIT_CALLER_SCOPES,
  GATEWAY_RATE_LIMIT_MAX_RPM,
  GATEWAY_RATE_LIMIT_MAX_TARGETS,
  GATEWAY_RATE_LIMIT_MODEL_SCOPES,
} from "@/src/features/ai-gateway/constants/gatewayRateLimits";
import { GatewayModelPatternsSchema } from "@/src/features/ai-gateway/types/gatewayModelPatternsSchema";
import {
  createGatewayTargetAssignmentsInputSchema,
  type GatewayTargetAssignment,
  type GatewayTargetAssignmentInput,
} from "@/src/features/ai-gateway/types/gatewayTargetAssignment";

export const GatewayRateLimitCallerScopeSchema = z.enum(
  GATEWAY_RATE_LIMIT_CALLER_SCOPES,
);
export type GatewayRateLimitCallerScope = z.infer<
  typeof GatewayRateLimitCallerScopeSchema
>;

export const GatewayRateLimitModelScopeSchema = z.enum(
  GATEWAY_RATE_LIMIT_MODEL_SCOPES,
);
export type GatewayRateLimitModelScope = z.infer<
  typeof GatewayRateLimitModelScopeSchema
>;

/** Empty array matches all models; exclude-only patterns exclude from all models. */
export const GatewayRateLimitPatternsSchema = GatewayModelPatternsSchema;

export const GatewayRateLimitRpmSchema = z
  .number()
  .int("Limit must be a whole number")
  .min(1, "Limit must be at least 1")
  .max(
    GATEWAY_RATE_LIMIT_MAX_RPM,
    `Limit must be at most ${GATEWAY_RATE_LIMIT_MAX_RPM.toLocaleString("en-US")}`,
  );

export type GatewayRateLimitAssignmentInput = GatewayTargetAssignmentInput;

export const GatewayRateLimitAssignmentsInputSchema =
  createGatewayTargetAssignmentsInputSchema({
    emptyMessage: "Select who this rate limit applies to",
    maxTargets: GATEWAY_RATE_LIMIT_MAX_TARGETS,
  });

export type GatewayRateLimitRow = {
  id: string;
  name: string;
  requestsPerMinute: number;
  modelPatterns: string[];
  callerScope: GatewayRateLimitCallerScope;
  modelScope: GatewayRateLimitModelScope;
  updatedAt: Date;
  assignments: GatewayTargetAssignment[];
};

export const GatewayCachedRateLimitPolicySchema = z.object({
  id: z.string(),
  name: z.string(),
  requestsPerMinute: z.number().int().positive(),
  modelPatterns: z.array(z.string()),
  callerScope: GatewayRateLimitCallerScopeSchema,
  modelScope: GatewayRateLimitModelScopeSchema,
  /**
   * Non-empty when the rule matched the caller strictly through GROUP
   * assignments, restricting `per_group` counters to those matched groups.
   */
  matchedGroupIds: z.array(z.string()),
});
export type GatewayCachedRateLimitPolicy = z.infer<
  typeof GatewayCachedRateLimitPolicySchema
>;

export type GatewayResolvedRateLimit = {
  key: string;
  policy_id: string;
  name: string;
  requests_per_minute: number;
};
