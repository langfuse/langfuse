import { z } from "zod/v4";

import type { GatewayTargetAssignment } from "@/src/features/ai-gateway/types/gatewayTargetAssignment";

/** Stored `config` JSONB shape for `GatewayPolicy` rows with `type = MCP_ACCESS`. */
export const GatewayMcpAccessConfigSchema = z
  .object({
    patterns: z
      .array(
        z
          .string()
          .trim()
          .toLowerCase()
          .transform((pattern) =>
            pattern.startsWith("-") ? `-${pattern.slice(1).trim()}` : pattern,
          ),
      )
      .default([])
      .transform((patterns) => [
        ...new Set(
          patterns.filter((pattern) => pattern.length > 0 && pattern !== "-"),
        ),
      ]),
  })
  .strict();

export type GatewayMcpAccessConfig = z.infer<
  typeof GatewayMcpAccessConfigSchema
>;

export type GatewayMcpAccessPolicyRow = {
  id: string;
  name: string;
  patterns: string[];
  updatedAt: Date;
  assignments: GatewayTargetAssignment[];
};

export type GatewayMcpAccessCatalogServer = {
  id: string;
  name: string;
  tools: string[];
  toolsUnavailable: boolean;
  unavailableReason: string | null;
};

export type GatewayMcpAccessCatalog = {
  servers: GatewayMcpAccessCatalogServer[];
};
