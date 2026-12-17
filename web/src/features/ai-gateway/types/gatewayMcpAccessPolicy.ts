import { z } from "zod/v4";

import type { GatewayMcpToolType } from "@/src/features/ai-gateway/types/gatewayMcpTool";
import type { GatewayTargetAssignment } from "@/src/features/ai-gateway/types/gatewayTargetAssignment";

/** Stored `config` JSONB shape for `GatewayPolicy` rows with `type = MCP_ACCESS`. */
export const GatewayMcpAccessConfigSchema = z
  .object({
    patterns: z
      .array(z.string().trim().toLowerCase())
      .default([])
      .transform((patterns) => [
        ...new Set(patterns.filter((pattern) => pattern.length > 0)),
      ]),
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

export type GatewayMcpAccessCatalogServer = {
  id: string;
  name: string;
  tools: Array<{ name: string; type: GatewayMcpToolType }>;
  toolsUnavailable: boolean;
  unavailableReason: string | null;
};

export type GatewayMcpAccessCatalog = {
  servers: GatewayMcpAccessCatalogServer[];
};
