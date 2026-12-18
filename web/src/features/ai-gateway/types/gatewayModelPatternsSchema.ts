import {
  GATEWAY_MODEL_PATTERN_MAX_LENGTH,
  GATEWAY_MODEL_PATTERNS_MAX_COUNT,
  GATEWAY_POLICY_INCLUDE_REQUIRED_MESSAGE,
} from "@/src/features/ai-gateway/constants/gatewayModelPatterns";
import { createGatewayPatternSchemas } from "@/src/features/ai-gateway/types/gatewayPatternSchemas";

const modelPatternSchemas = createGatewayPatternSchemas({
  singularLabel: "model pattern",
  pluralLabel: "model patterns",
  maxLength: GATEWAY_MODEL_PATTERN_MAX_LENGTH,
  maxCount: GATEWAY_MODEL_PATTERNS_MAX_COUNT,
  includeRequiredMessage: GATEWAY_POLICY_INCLUDE_REQUIRED_MESSAGE,
});

/** Base model-pattern array schema (zod/v4, shared by forms and server validation). */
export const GatewayModelPatternsFormSchema = modelPatternSchemas.formSchema;

/** Access-policy form schema requiring at least one include pattern. */
export const GatewayModelPatternsRequiredIncludeFormSchema =
  modelPatternSchemas.requiredIncludeFormSchema;

/** Server-side model-pattern schema where `[]` means all models (deduplicates entries). */
export const GatewayModelPatternsSchema = modelPatternSchemas.serverSchema;

/** Server-side access-policy schema requiring at least one include pattern. */
export const GatewayModelPatternsRequiredIncludeSchema =
  modelPatternSchemas.requiredIncludeServerSchema;
