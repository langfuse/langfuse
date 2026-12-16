import { z } from "zod/v4";

import { GATEWAY_TARGET_MAX_ASSIGNMENTS } from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import type { GatewayMcpToolType } from "@/src/features/ai-gateway/types/gatewayMcpTool";
import {
  createGatewayTargetAssignmentsInputSchema,
  type GatewayTargetAssignment,
} from "@/src/features/ai-gateway/types/gatewayTargetAssignment";

export const GatewayMcpAccessPolicyAssignmentsInputSchema =
  createGatewayTargetAssignmentsInputSchema({
    emptyMessage: "Select who this policy applies to",
    maxTargets: GATEWAY_TARGET_MAX_ASSIGNMENTS,
  });

/** Stored `config` JSONB shape for `GatewayPolicy` rows with `type = MCP_ACCESS`. */
export const GatewayMcpAccessConfigSchema = z
  .object({
    patterns: z.array(z.string()).default([]),
    readOnlyOnly: z.boolean().default(false),
  })
  .strict();

export type GatewayMcpAccessConfig = z.infer<
  typeof GatewayMcpAccessConfigSchema
>;

export type GatewayMcpAccessPolicyRow = {
  id: string;
  name: string;
  patterns: string[];
  readOnlyOnly: boolean;
  updatedAt: Date;
  assignments: GatewayTargetAssignment[];
};

export type GatewayEffectiveMcpAccessPolicy = {
  patterns: string[];
  readOnlyOnly: boolean;
};

type GatewayMcpAccessCatalogTool = {
  name: string;
  type: GatewayMcpToolType;
};

export type GatewayMcpAccessCatalogServer = {
  id: string;
  name: string;
  tools: GatewayMcpAccessCatalogTool[];
  toolsUnavailable: boolean;
  unavailableReason: string | null;
};

export type GatewayMcpAccessCatalog = {
  servers: GatewayMcpAccessCatalogServer[];
};
