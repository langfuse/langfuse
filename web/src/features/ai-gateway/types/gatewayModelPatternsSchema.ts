import { z as zV3 } from "zod";
import { z } from "zod/v4";

import {
  GATEWAY_MODEL_PATTERN_MAX_LENGTH,
  GATEWAY_MODEL_PATTERNS_MAX_COUNT,
  GATEWAY_POLICY_INCLUDE_REQUIRED_MESSAGE,
} from "@/src/features/ai-gateway/constants/gatewayModelPatterns";
import { isGatewayModelExcludePattern } from "@/src/features/ai-gateway/fns/gatewayModelPatterns";

const hasNonEmptyExclude = (pattern: string) =>
  !isGatewayModelExcludePattern(pattern) || pattern.slice(1).trim().length > 0;

const hasIncludePattern = (patterns: readonly string[]) =>
  patterns.some((pattern) => !isGatewayModelExcludePattern(pattern));

const serverPatternSchema = z
  .string()
  .trim()
  .min(1, "Model pattern cannot be empty")
  .max(
    GATEWAY_MODEL_PATTERN_MAX_LENGTH,
    `Model pattern must be at most ${GATEWAY_MODEL_PATTERN_MAX_LENGTH} characters`,
  )
  .refine(hasNonEmptyExclude, "Exclude pattern cannot be empty");

/** Server-side (zod/v4) schema for optional model patterns where `[]` means all models. */
export const GatewayModelPatternsSchema = z
  .array(serverPatternSchema)
  .max(
    GATEWAY_MODEL_PATTERNS_MAX_COUNT,
    `Add at most ${GATEWAY_MODEL_PATTERNS_MAX_COUNT} model patterns`,
  )
  .transform((patterns) => [...new Set(patterns)]);

/** Server-side (zod/v4) schema for access-policy patterns requiring at least one include pattern. */
export const GatewayModelPatternsRequiredIncludeSchema =
  GatewayModelPatternsSchema.refine(
    (patterns) => patterns.length > 0,
    "Add at least one model pattern",
  ).refine(hasIncludePattern, GATEWAY_POLICY_INCLUDE_REQUIRED_MESSAGE);

/** Form-side (zod v3, for react-hook-form `zodResolver`) model-pattern array schema. */
export function createGatewayModelPatternsFormSchema(options?: {
  requireInclude?: boolean;
}) {
  const base = zV3
    .array(
      zV3
        .string()
        .trim()
        .min(1, "Model pattern cannot be empty")
        .max(
          GATEWAY_MODEL_PATTERN_MAX_LENGTH,
          `Model pattern must be at most ${GATEWAY_MODEL_PATTERN_MAX_LENGTH} characters`,
        )
        .refine(hasNonEmptyExclude, "Exclude pattern cannot be empty"),
    )
    .max(
      GATEWAY_MODEL_PATTERNS_MAX_COUNT,
      `Add at most ${GATEWAY_MODEL_PATTERNS_MAX_COUNT} model patterns`,
    );

  if (!options?.requireInclude) return base;

  return base
    .min(1, "Add at least one model pattern")
    .refine(hasIncludePattern, GATEWAY_POLICY_INCLUDE_REQUIRED_MESSAGE);
}
