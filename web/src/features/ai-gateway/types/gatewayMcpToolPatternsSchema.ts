import {
  GATEWAY_MCP_POLICY_INCLUDE_REQUIRED_MESSAGE,
  GATEWAY_MCP_TOOL_PATTERN_MAX_LENGTH,
  GATEWAY_MCP_TOOL_PATTERNS_MAX_COUNT,
} from "@/src/features/ai-gateway/constants/gatewayMcpAccessPolicies";
import { createGatewayPatternSchemas } from "@/src/features/ai-gateway/types/gatewayPatternSchemas";

const mcpToolPatternSchemas = createGatewayPatternSchemas({
  singularLabel: "tool pattern",
  pluralLabel: "tool patterns",
  maxLength: GATEWAY_MCP_TOOL_PATTERN_MAX_LENGTH,
  maxCount: GATEWAY_MCP_TOOL_PATTERNS_MAX_COUNT,
  includeRequiredMessage: GATEWAY_MCP_POLICY_INCLUDE_REQUIRED_MESSAGE,
});

export const GatewayMcpToolPatternsRequiredIncludeFormSchema =
  mcpToolPatternSchemas.requiredIncludeFormSchema;

export const GatewayMcpToolPatternsRequiredIncludeSchema =
  mcpToolPatternSchemas.requiredIncludeServerSchema;
