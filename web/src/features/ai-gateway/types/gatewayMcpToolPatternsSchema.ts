import {
  GATEWAY_ACCESS_PATTERN_MAX_LENGTH,
  GATEWAY_ACCESS_PATTERNS_MAX_COUNT,
} from "@/src/features/ai-gateway/constants/gatewayAccessPolicies";
import { createGatewayPatternSchemas } from "@/src/features/ai-gateway/types/gatewayPatternSchemas";

const mcpToolPatternSchemas = createGatewayPatternSchemas({
  singularLabel: "tool pattern",
  pluralLabel: "tool patterns",
  maxLength: GATEWAY_ACCESS_PATTERN_MAX_LENGTH,
  maxCount: GATEWAY_ACCESS_PATTERNS_MAX_COUNT,
  includeRequiredMessage:
    "Add at least one include pattern (for example `*`) when excluding tools",
});

export const GatewayMcpToolPatternsRequiredIncludeFormSchema =
  mcpToolPatternSchemas.requiredIncludeFormSchema;

export const GatewayMcpToolPatternsRequiredIncludeSchema =
  mcpToolPatternSchemas.requiredIncludeServerSchema;
