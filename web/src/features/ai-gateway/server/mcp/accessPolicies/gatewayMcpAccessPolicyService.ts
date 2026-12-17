import type { Prisma, PrismaClient } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";

import {
  GATEWAY_ACCESS_POLICY_DEFAULT_NAME,
  GATEWAY_ACCESS_POLICY_DEFAULT_PATTERNS,
  GATEWAY_ACCESS_POLICY_MAX_BULK_DELETE,
  GATEWAY_ACCESS_POLICY_MAX_PER_ORGANIZATION,
} from "@/src/features/ai-gateway/constants/gatewayAccessPolicies";
import { GATEWAY_DEFAULT_EVERYONE_LABEL } from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import { isGatewayExcludePattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/isGatewayExcludePattern";
import { GatewayMcpServerRepository } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpServerRepository";
import { GatewayMcpToolCatalogService } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpToolCatalogService";
import {
  type GatewayAssignedPolicyRecord,
  type GatewayPolicyBulkTarget,
  type GatewayPolicyRow,
  GatewayPolicyService,
  type GatewayPolicyTypeSpec,
  parseAssignedAccessPolicies,
} from "@/src/features/ai-gateway/server/policies/gatewayPolicyService";
import {
  type GatewayMcpAccessCatalog,
  type GatewayMcpAccessCatalogServer,
  type GatewayMcpAccessConfig,
  GatewayMcpAccessConfigSchema,
  type GatewayMcpAccessPolicyRow,
} from "@/src/features/ai-gateway/types/gatewayMcpAccessPolicy";
import type { GatewayTargetAssignmentInput } from "@/src/features/ai-gateway/types/gatewayTargetAssignment";
import type { OrgAuthedContext } from "@/src/server/api/trpc";

const CATALOG_FETCH_CONCURRENCY = 5;

const MCP_ACCESS_POLICY_SPEC: GatewayPolicyTypeSpec<GatewayMcpAccessConfig> = {
  type: "MCP_ACCESS",
  resourceType: "gatewayMcpAccessPolicy",
  everyoneLabel: GATEWAY_DEFAULT_EVERYONE_LABEL,
  maxPerOrganization: GATEWAY_ACCESS_POLICY_MAX_PER_ORGANIZATION,
  maxBulkCount: GATEWAY_ACCESS_POLICY_MAX_BULK_DELETE,
  singleDefaultPolicy: true,
  messages: {
    plural: "MCP access policies",
    emptyAssignments: "Select who this policy applies to",
    duplicateName: "An MCP access policy with this name already exists",
    duplicateDefaultPolicy:
      "Another policy already applies to Everyone (default). Edit or delete it first.",
    bulkDefaultPolicy: "Only one policy can apply to Everyone (default)",
    notFound: "MCP access policy not found",
    concurrentEdit:
      "This policy changed while the dialog was open. Reload and try again.",
  },
  parseConfig: (raw) => GatewayMcpAccessConfigSchema.parse(raw),
};

/**
 * Extracts effective `MCP_ACCESS` policies from a unified assigned-policy query
 * result and splits patterns into lowercased `includes`/`excludes` once on cache
 * miss so `/mcp/resolve` cache hits do zero pattern normalization.
 */
export function parseAssignedMcpAccessPolicies(
  assigned: readonly GatewayAssignedPolicyRecord[],
): Array<{ includes: string[]; excludes: string[]; readOnlyOnly: boolean }> {
  return parseAssignedAccessPolicies(
    assigned,
    "MCP_ACCESS",
    GatewayMcpAccessConfigSchema,
  ).map(splitPolicyPatterns);
}

function splitPolicyPatterns(config: GatewayMcpAccessConfig) {
  const includes: string[] = [];
  const excludes: string[] = [];
  for (const pattern of config.patterns) {
    if (isGatewayExcludePattern(pattern)) {
      const term = pattern.slice(1);
      if (term.length > 0) excludes.push(term);
    } else {
      includes.push(pattern);
    }
  }
  return { includes, excludes, readOnlyOnly: config.readOnlyOnly };
}

export class GatewayMcpAccessPolicyService {
  private readonly policies: GatewayPolicyService;
  private readonly mcpServers: GatewayMcpServerRepository;
  private readonly toolCatalog: GatewayMcpToolCatalogService;

  constructor(prisma: PrismaClient) {
    this.policies = new GatewayPolicyService(prisma);
    this.mcpServers = new GatewayMcpServerRepository(prisma);
    this.toolCatalog = new GatewayMcpToolCatalogService(prisma);
  }

  /** Seeds a normal "Default" (`*` -> Everyone) policy on an org's first MCP server. */
  ensureDefaultPolicyForNewServer(
    tx: Prisma.TransactionClient,
    params: {
      organizationId: string;
      existingServerCount: number;
      userId: string;
    },
  ): Promise<boolean> {
    return this.policies.ensureDefaultPolicy(tx, MCP_ACCESS_POLICY_SPEC, {
      organizationId: params.organizationId,
      existingResourceCount: params.existingServerCount,
      name: GATEWAY_ACCESS_POLICY_DEFAULT_NAME,
      config: {
        patterns: [...GATEWAY_ACCESS_POLICY_DEFAULT_PATTERNS],
        readOnlyOnly: false,
      },
      userId: params.userId,
    });
  }

  async list(params: {
    organizationId: string;
    searchQuery?: string;
    page: number;
    limit: number;
    viewer: { canManageGateway: boolean; userId: string };
  }) {
    const page = await this.policies.list(MCP_ACCESS_POLICY_SPEC, params);
    return {
      ...page,
      policies: page.policies.map(toMcpAccessPolicyRow),
    };
  }

  /**
   * Loads all registered MCP servers and their discoverable tools for the
   * policy dialog picker, flagging servers whose tools cannot be listed.
   */
  async listCatalog(params: {
    organizationId: string;
    userId: string;
  }): Promise<GatewayMcpAccessCatalog> {
    const servers = (
      await this.mcpServers.listMatching({
        organizationId: params.organizationId,
      })
    ).sort((a, b) => a.name.localeCompare(b.name));
    const results: GatewayMcpAccessCatalogServer[] = new Array(servers.length);
    let nextIndex = 0;

    const worker = async () => {
      while (nextIndex < servers.length) {
        const index = nextIndex;
        nextIndex += 1;
        const server = servers[index]!;
        try {
          const catalog = await this.toolCatalog.listTools({
            organizationId: params.organizationId,
            serverId: server.id,
            userId: params.userId,
            canManage: true,
            canInvoke: true,
          });
          results[index] = {
            id: server.id,
            name: server.name,
            tools: catalog.tools.map(({ name, type }) => ({ name, type })),
            toolsUnavailable:
              catalog.error !== null && catalog.tools.length === 0,
            unavailableReason: catalog.error,
          };
        } catch (error) {
          logger.warn("Failed to load MCP server tools for policy picker", {
            organizationId: params.organizationId,
            serverId: server.id,
            error,
          });
          results[index] = {
            id: server.id,
            name: server.name,
            tools: [],
            toolsUnavailable: true,
            unavailableReason: "Failed to load tools from this server.",
          };
        }
      }
    };

    const workerCount = Math.min(CATALOG_FETCH_CONCURRENCY, servers.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    return { servers: results };
  }

  async create(params: {
    organizationId: string;
    name: string;
    patterns: string[];
    readOnlyOnly: boolean;
    assignments: GatewayTargetAssignmentInput[];
    session: OrgAuthedContext["session"];
  }) {
    const created = await this.policies.create(MCP_ACCESS_POLICY_SPEC, {
      organizationId: params.organizationId,
      name: params.name,
      config: { patterns: params.patterns, readOnlyOnly: params.readOnlyOnly },
      assignments: params.assignments,
      session: params.session,
    });
    return toMcpAccessPolicyRow(created);
  }

  async update(params: {
    organizationId: string;
    id: string;
    name: string;
    patterns: string[];
    readOnlyOnly: boolean;
    expectedUpdatedAt?: Date;
    assignments: GatewayTargetAssignmentInput[];
    session: OrgAuthedContext["session"];
  }) {
    const updated = await this.policies.update(MCP_ACCESS_POLICY_SPEC, {
      organizationId: params.organizationId,
      id: params.id,
      name: params.name,
      config: { patterns: params.patterns, readOnlyOnly: params.readOnlyOnly },
      expectedUpdatedAt: params.expectedUpdatedAt,
      assignments: params.assignments,
      session: params.session,
    });
    return toMcpAccessPolicyRow(updated);
  }

  setAssignmentsForMany(params: {
    organizationId: string;
    target: GatewayPolicyBulkTarget;
    assignments: GatewayTargetAssignmentInput[];
    session: OrgAuthedContext["session"];
  }) {
    return this.policies.setAssignmentsForMany(MCP_ACCESS_POLICY_SPEC, params);
  }

  deleteMany(params: {
    organizationId: string;
    target: GatewayPolicyBulkTarget;
    session: OrgAuthedContext["session"];
  }) {
    return this.policies.deleteMany(MCP_ACCESS_POLICY_SPEC, params);
  }
}

function toMcpAccessPolicyRow(
  row: GatewayPolicyRow<GatewayMcpAccessConfig>,
): GatewayMcpAccessPolicyRow {
  return {
    id: row.id,
    name: row.name,
    patterns: row.config.patterns,
    readOnlyOnly: row.config.readOnlyOnly,
    updatedAt: row.updatedAt,
    assignments: row.assignments,
  };
}
