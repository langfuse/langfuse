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

const patternSchema = z
  .string()
  .trim()
  .min(1, "Model pattern cannot be empty")
  .max(
    GATEWAY_MODEL_PATTERN_MAX_LENGTH,
    `Model pattern must be at most ${GATEWAY_MODEL_PATTERN_MAX_LENGTH} characters`,
  )
  .refine(hasNonEmptyExclude, "Exclude pattern cannot be empty");

/** Base model-pattern array schema (zod/v4, shared by forms and server validation). */
export const GatewayModelPatternsFormSchema = z
  .array(patternSchema)
  .max(
    GATEWAY_MODEL_PATTERNS_MAX_COUNT,
    `Add at most ${GATEWAY_MODEL_PATTERNS_MAX_COUNT} model patterns`,
  );

/** Access-policy form schema requiring at least one include pattern. */
export const GatewayModelPatternsRequiredIncludeFormSchema =
  GatewayModelPatternsFormSchema.min(
    1,
    "Add at least one model pattern",
  ).refine(hasIncludePattern, GATEWAY_POLICY_INCLUDE_REQUIRED_MESSAGE);

/** Server-side model-pattern schema where `[]` means all models (deduplicates entries). */
export const GatewayModelPatternsSchema =
  GatewayModelPatternsFormSchema.transform((patterns) => [
    ...new Set(patterns),
  ]);

/** Server-side access-policy schema requiring at least one include pattern. */
export const GatewayModelPatternsRequiredIncludeSchema =
  GatewayModelPatternsRequiredIncludeFormSchema.transform((patterns) => [
    ...new Set(patterns),
  ]);
