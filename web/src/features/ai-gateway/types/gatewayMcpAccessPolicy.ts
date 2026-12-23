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

/** Splits normalized MCP access patterns into lowercased `includes`/`excludes` on resolve cache miss. */
export const GatewayMcpEffectivePolicySchema =
  GatewayMcpAccessConfigSchema.transform(({ patterns }) => ({
    includes: patterns.filter((pattern) => !pattern.startsWith("-")),
    excludes: patterns
      .filter((pattern) => pattern.startsWith("-"))
      .map((pattern) => pattern.slice(1).trim())
      .filter((term) => term.length > 0),
  }));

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

type GatewayMcpAccessCatalogServer = {
  id: string;
  name: string;
  /** Names that policies match, so without the `<source>__` prefix for virtual servers. */
  tools: string[];
  /** Tools by source server; only set for virtual servers. */
  virtualSources?: { serverName: string; tools: string[] }[];
  /** False when tools were not in the Redis cache yet and should be fetched on demand. */
  toolsLoaded?: boolean;
  toolsUnavailable: boolean;
  unavailableReason: string | null;
};

export type GatewayMcpAccessCatalog = {
  servers: GatewayMcpAccessCatalogServer[];
};
