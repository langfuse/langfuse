import { z } from "zod/v4";

import {
  GATEWAY_RATE_LIMIT_CALLER_SCOPES,
  GATEWAY_RATE_LIMIT_MAX_NAME_LENGTH,
  GATEWAY_RATE_LIMIT_MAX_RPM,
  GATEWAY_RATE_LIMIT_MODEL_SCOPES,
} from "@/src/features/ai-gateway/constants/gatewayRateLimits";
import { GATEWAY_TARGET_MAX_ASSIGNMENTS } from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import { GatewayModelPatternsSchema } from "@/src/features/ai-gateway/types/gatewayModelPatternsSchema";
import {
  createGatewayTargetAssignmentsInputSchema,
  type GatewayTargetAssignment,
} from "@/src/features/ai-gateway/types/gatewayTargetAssignment";

export const GatewayRateLimitNameSchema = z
  .string()
  .trim()
  .min(1, "Rate limits need a name")
  .max(GATEWAY_RATE_LIMIT_MAX_NAME_LENGTH);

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

export const GatewayRateLimitRpmSchema = z
  .number()
  .int("Limit must be a whole number")
  .min(1, "Limit must be at least 1")
  .max(
    GATEWAY_RATE_LIMIT_MAX_RPM,
    `Limit must be at most ${GATEWAY_RATE_LIMIT_MAX_RPM.toLocaleString("en-US")}`,
  );

/**
 * Single limit entry inside a `MODEL_RATE_LIMIT` policy's `config.limits`.
 * Additional metrics (`input_tokens`, `output_tokens`, `cost_usd`) can extend
 * this schema without migrating existing rows.
 */
const GatewayRateLimitEntrySchema = z
  .object({
    metric: z.literal("requests"),
    window: z.literal("minute"),
    value: GatewayRateLimitRpmSchema,
  })
  .strict();

/** Stored `config` JSONB shape for `GatewayPolicy` rows with `type = MODEL_RATE_LIMIT`. */
export const GatewayModelRateLimitConfigSchema = z
  .object({
    limits: z
      .array(GatewayRateLimitEntrySchema)
      .min(1, "Set at least one limit")
      .refine(
        (limits) =>
          new Set(limits.map((entry) => `${entry.metric}:${entry.window}`))
            .size === limits.length,
        "Duplicate limit metric for the same window",
      ),
    modelPatterns: GatewayModelPatternsSchema.default([]),
    callerScope: GatewayRateLimitCallerScopeSchema,
    modelScope: GatewayRateLimitModelScopeSchema,
  })
  .strict();
export type GatewayModelRateLimitConfig = z.infer<
  typeof GatewayModelRateLimitConfigSchema
>;

export const GatewayRateLimitAssignmentsInputSchema =
  createGatewayTargetAssignmentsInputSchema({
    emptyMessage: "Select who this rate limit applies to",
    maxTargets: GATEWAY_TARGET_MAX_ASSIGNMENTS,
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
  limits: z.array(GatewayRateLimitEntrySchema).min(1),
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

/** Wire shape sent from `/resolve` to `ai-gateway` for enforced rate-limit counters. */
const GatewayResolvedRateLimitSchema = z
  .object({
    // Counter key unique within the organization (`<policyId>:<caller>:<model>:<metric>:<window>`).
    key: z.string(),
    policy_id: z.string(),
    name: z.string(),
    metric: z.literal("requests"),
    window: z.literal("minute"),
    limit: z.number().int().positive(),
  })
  .strict();

export const GatewayResolveRateLimitsSchema = z.array(
  GatewayResolvedRateLimitSchema,
);

export type GatewayResolvedRateLimit = z.infer<
  typeof GatewayResolvedRateLimitSchema
>;
