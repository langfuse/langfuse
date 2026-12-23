import type { Prisma, PrismaClient } from "@langfuse/shared/src/db";

import {
  GATEWAY_ACCESS_POLICY_DEFAULT_NAME,
  GATEWAY_ACCESS_POLICY_DEFAULT_PATTERNS,
  GATEWAY_ACCESS_POLICY_MAX_BULK_DELETE,
  GATEWAY_ACCESS_POLICY_MAX_PER_ORGANIZATION,
} from "@/src/features/ai-gateway/constants/gatewayAccessPolicies";
import { GATEWAY_DEFAULT_EVERYONE_LABEL } from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import { parseStoredVirtualSources } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpServerRepository";
import { GatewayMcpToolCatalogService } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpToolCatalogService";
import {
  type GatewayPolicyBulkTarget,
  type GatewayPolicyRow,
  GatewayPolicyService,
  type GatewayPolicyTypeSpec,
} from "@/src/features/ai-gateway/server/policies/gatewayPolicyService";
import {
  type GatewayMcpAccessCatalog,
  type GatewayMcpAccessConfig,
  GatewayMcpAccessConfigSchema,
  type GatewayMcpAccessPolicyRow,
} from "@/src/features/ai-gateway/types/gatewayMcpAccessPolicy";
import type { GatewayTargetAssignmentInput } from "@/src/features/ai-gateway/types/gatewayTargetAssignment";
import type { OrgAuthedContext } from "@/src/server/api/trpc";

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

export class GatewayMcpAccessPolicyService {
  private readonly policies: GatewayPolicyService;
  private readonly toolCatalog: GatewayMcpToolCatalogService;

  constructor(private readonly prisma: PrismaClient) {
    this.policies = new GatewayPolicyService(prisma);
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
      config: { patterns: [...GATEWAY_ACCESS_POLICY_DEFAULT_PATTERNS] },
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
   * Lists registered MCP servers and any tool names already warm in the Redis
   * tools cache without making upstream HTTP calls; uncached servers are
   * fetched on demand via `aiGateway.mcp.listTools` when targeted in the picker.
   */
  async listCatalog(params: {
    organizationId: string;
    userId: string;
  }): Promise<GatewayMcpAccessCatalog> {
    const servers = await this.prisma.gatewayMcpServer.findMany({
      where: { organizationId: params.organizationId },
      orderBy: { name: "asc" },
      select: {
        id: true,
        type: true,
        name: true,
        authType: true,
        updatedAt: true,
        virtualSources: true,
      },
    });
    const remoteNameById = new Map(
      servers
        .filter((server) => server.type === "REMOTE")
        .map((server) => [server.id, server.name]),
    );
    const cachedByServer = await Promise.all(
      servers.map((server) =>
        server.type === "VIRTUAL"
          ? null
          : this.toolCatalog.readCachedToolNames({
              organizationId: params.organizationId,
              userId: params.userId,
              server,
            }),
      ),
    );
    return {
      servers: servers.map((server, index) => {
        if (server.type === "VIRTUAL") {
          const virtualSources = parseStoredVirtualSources(
            server.virtualSources,
          ).flatMap(({ serverId, tools }) => {
            const serverName = remoteNameById.get(serverId);
            return serverName ? [{ serverName, tools }] : [];
          });
          return {
            id: server.id,
            name: server.name,
            tools: [...new Set(virtualSources.flatMap(({ tools }) => tools))],
            virtualSources,
            toolsLoaded: true,
            toolsUnavailable: false,
            unavailableReason: null,
          };
        }
        const cached = cachedByServer[index] ?? null;
        return {
          id: server.id,
          name: server.name,
          tools: cached ?? [],
          toolsLoaded: cached !== null,
          toolsUnavailable: false,
          unavailableReason: null,
        };
      }),
    };
  }

  async create(params: {
    organizationId: string;
    name: string;
    patterns: string[];
    assignments: GatewayTargetAssignmentInput[];
    session: OrgAuthedContext["session"];
  }) {
    const created = await this.policies.create(MCP_ACCESS_POLICY_SPEC, {
      organizationId: params.organizationId,
      name: params.name,
      config: { patterns: params.patterns },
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
    expectedUpdatedAt?: Date;
    assignments: GatewayTargetAssignmentInput[];
    session: OrgAuthedContext["session"];
  }) {
    const updated = await this.policies.update(MCP_ACCESS_POLICY_SPEC, {
      organizationId: params.organizationId,
      id: params.id,
      name: params.name,
      config: { patterns: params.patterns },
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
    updatedAt: row.updatedAt,
    assignments: row.assignments,
  };
}
