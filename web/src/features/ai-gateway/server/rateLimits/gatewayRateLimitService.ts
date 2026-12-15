import {
  InvalidRequestError,
  LangfuseConflictError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import {
  type GatewayRateLimitCallerScope as PrismaGatewayRateLimitCallerScope,
  type GatewayRateLimitModelScope as PrismaGatewayRateLimitModelScope,
  Prisma,
  type PrismaClient,
} from "@langfuse/shared/src/db";

import {
  GATEWAY_RATE_LIMIT_EVERYONE_LABEL,
  GATEWAY_RATE_LIMIT_MAX_BULK_DELETE,
  GATEWAY_RATE_LIMIT_MAX_PER_ORGANIZATION,
} from "@/src/features/ai-gateway/constants/gatewayRateLimits";
import { parseGatewayAllowedModels } from "@/src/features/ai-gateway/fns/parseGatewayAllowedModels";
import {
  mapGatewayTargetAssignments,
  normalizeAndValidateGatewayTargetAssignments,
} from "@/src/features/ai-gateway/server/gatewayTargetAssignments";
import { invalidateGatewayResolveCacheForOrganization } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import type {
  GatewayCachedRateLimitPolicy,
  GatewayRateLimitAssignmentInput,
  GatewayRateLimitCallerScope,
  GatewayRateLimitModelScope,
  GatewayRateLimitRow,
} from "@/src/features/ai-gateway/types/gatewayRateLimit";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import {
  type GatewayRateLimitPolicyRecord,
  GatewayRateLimitRepository,
} from "./gatewayRateLimitRepository";

const DUPLICATE_NAME_MESSAGE = "A rate limit with this name already exists";

export type GatewayRateLimitBulkTarget =
  | { type: "ids"; ids: string[] }
  | { type: "matching"; searchQuery?: string };

export class GatewayRateLimitService {
  private readonly repository: GatewayRateLimitRepository;

  constructor(private readonly prisma: PrismaClient) {
    this.repository = new GatewayRateLimitRepository(prisma);
  }

  /**
   * Every rate limit rule assigned to a gateway key (via Everyone, its key,
   * its user, or its user's groups), in the resolve cache's shape. All
   * matching rules apply.
   */
  async resolveForKey(params: {
    organizationId: string;
    apiKeyId: string;
    userId: string | null;
    includeGroups?: boolean;
  }): Promise<GatewayCachedRateLimitPolicy[]> {
    const policies = await this.repository.findAssigned(params);
    return policies.map((policy) => {
      const matchedNonGroup = policy.assignments.some(
        (assignment) => assignment.scope !== "GROUP",
      );
      const matchedGroupIds = matchedNonGroup
        ? []
        : [
            ...new Set(
              policy.assignments.flatMap((assignment) =>
                assignment.groupId ? [assignment.groupId] : [],
              ),
            ),
          ].sort();

      return {
        id: policy.id,
        name: policy.name,
        requestsPerMinute: policy.requestsPerMinute,
        modelPatterns: toStoredPatterns(policy.modelPatterns),
        callerScope: fromPrismaCallerScope(policy.callerScope),
        modelScope: fromPrismaModelScope(policy.modelScope),
        matchedGroupIds,
      };
    });
  }

  async list(params: {
    organizationId: string;
    searchQuery?: string;
    page: number;
    limit: number;
    viewer: { canManageGateway: boolean; userId: string };
  }) {
    const page = await this.repository.listPage(params);
    return {
      policies: page.rows.map((row) => toRateLimitDto(row, params.viewer)),
      totalCount: page.totalCount,
      organizationCount: page.organizationCount,
    };
  }

  async create(params: {
    organizationId: string;
    name: string;
    requestsPerMinute: number;
    modelPatterns: string[];
    callerScope: GatewayRateLimitCallerScope;
    modelScope: GatewayRateLimitModelScope;
    assignments: GatewayRateLimitAssignmentInput[];
    session: OrgAuthedContext["session"];
  }) {
    const assignments = await this.normalizeAndValidateAssignments(
      params.organizationId,
      params.assignments,
    );

    const created = await this.writePolicy(async (tx) => {
      const repo = new GatewayRateLimitRepository(tx);
      await repo.lockOrganizationForPolicyCreate(params.organizationId);
      const existingCount = await repo.countByOrganization(
        params.organizationId,
      );
      if (existingCount >= GATEWAY_RATE_LIMIT_MAX_PER_ORGANIZATION) {
        throw new InvalidRequestError(
          `Organizations can have at most ${GATEWAY_RATE_LIMIT_MAX_PER_ORGANIZATION} rate limits`,
        );
      }

      return repo.create({
        organizationId: params.organizationId,
        name: params.name,
        requestsPerMinute: params.requestsPerMinute,
        modelPatterns: params.modelPatterns,
        callerScope: toPrismaCallerScope(params.callerScope),
        modelScope: toPrismaModelScope(params.modelScope),
        assignments,
        createdBy: params.session.user.id,
      });
    });

    await invalidateGatewayResolveCacheForOrganization(params.organizationId);
    await auditLog(
      {
        session: params.session,
        resourceType: "gatewayRateLimitPolicy",
        resourceId: created.id,
        action: "create",
        after: toAuditSnapshot(created),
      },
      this.prisma,
    );

    return toRateLimitDto(created, {
      canManageGateway: true,
      userId: params.session.user.id,
    });
  }

  async update(params: {
    organizationId: string;
    id: string;
    name: string;
    requestsPerMinute: number;
    modelPatterns: string[];
    callerScope: GatewayRateLimitCallerScope;
    modelScope: GatewayRateLimitModelScope;
    expectedUpdatedAt?: Date;
    assignments: GatewayRateLimitAssignmentInput[];
    session: OrgAuthedContext["session"];
  }) {
    const existing = await this.repository.findById({
      organizationId: params.organizationId,
      id: params.id,
    });
    if (!existing) {
      throw new LangfuseNotFoundError("Rate limit not found");
    }

    const existingApiKeyIds = new Set(
      existing.assignments.flatMap((a) => (a.apiKeyId ? [a.apiKeyId] : [])),
    );
    const existingUserIds = new Set(
      existing.assignments.flatMap((a) => (a.userId ? [a.userId] : [])),
    );
    const existingGroupIds = new Set(
      existing.assignments.flatMap((a) => (a.groupId ? [a.groupId] : [])),
    );

    const assignments = await this.normalizeAndValidateAssignments(
      params.organizationId,
      params.assignments,
      { existingApiKeyIds, existingUserIds, existingGroupIds },
    );

    const updated = await this.writePolicy(async (tx) => {
      const repo = new GatewayRateLimitRepository(tx);
      const saved = await repo.update({
        organizationId: params.organizationId,
        id: params.id,
        name: params.name,
        requestsPerMinute: params.requestsPerMinute,
        modelPatterns: params.modelPatterns,
        callerScope: toPrismaCallerScope(params.callerScope),
        modelScope: toPrismaModelScope(params.modelScope),
        expectedUpdatedAt: params.expectedUpdatedAt,
        assignments,
      });
      if (!saved) {
        throw new LangfuseConflictError(
          "This rate limit changed while the dialog was open. Reload and try again.",
        );
      }
      return saved;
    });

    await invalidateGatewayResolveCacheForOrganization(params.organizationId);
    await auditLog(
      {
        session: params.session,
        resourceType: "gatewayRateLimitPolicy",
        resourceId: updated.id,
        action: "update",
        before: toAuditSnapshot(existing),
        after: toAuditSnapshot(updated),
      },
      this.prisma,
    );

    return toRateLimitDto(updated, {
      canManageGateway: true,
      userId: params.session.user.id,
    });
  }

  async setAssignmentsForMany(params: {
    organizationId: string;
    target: GatewayRateLimitBulkTarget;
    assignments: GatewayRateLimitAssignmentInput[];
    session: OrgAuthedContext["session"];
  }) {
    const assignments = await this.normalizeAndValidateAssignments(
      params.organizationId,
      params.assignments,
    );
    const { before, after } = await this.writePolicy(async (tx) => {
      const repo = new GatewayRateLimitRepository(tx);
      const ids = await this.resolveBulkTargetIds(
        repo,
        params.organizationId,
        params.target,
        "updated",
      );
      const existing = await repo.findByIds({
        organizationId: params.organizationId,
        ids,
      });
      if (existing.length === 0) {
        return {
          before: existing,
          after: [] as GatewayRateLimitPolicyRecord[],
        };
      }
      const updated = await repo.replaceAssignmentsForIds({
        organizationId: params.organizationId,
        ids: existing.map(({ id }) => id),
        assignments,
      });
      return { before: existing, after: updated };
    });

    if (after.length === 0) return { updatedCount: 0 };

    await invalidateGatewayResolveCacheForOrganization(params.organizationId);
    const beforeById = new Map(before.map((row) => [row.id, row]));
    await Promise.all(
      after.map((row) =>
        auditLog(
          {
            session: params.session,
            resourceType: "gatewayRateLimitPolicy",
            resourceId: row.id,
            action: "update",
            before: beforeById.get(row.id)
              ? toAuditSnapshot(beforeById.get(row.id)!)
              : undefined,
            after: toAuditSnapshot(row),
          },
          this.prisma,
        ),
      ),
    );
    return { updatedCount: after.length };
  }

  async deleteMany(params: {
    organizationId: string;
    target: GatewayRateLimitBulkTarget;
    session: OrgAuthedContext["session"];
  }) {
    const deleted = await this.prisma.$transaction(async (tx) => {
      const repo = new GatewayRateLimitRepository(tx);
      const ids = await this.resolveBulkTargetIds(
        repo,
        params.organizationId,
        params.target,
        "deleted",
      );
      const existing = await repo.findByIds({
        organizationId: params.organizationId,
        ids,
      });
      if (existing.length === 0) return [];
      await repo.deleteMany({
        organizationId: params.organizationId,
        ids: existing.map(({ id }) => id),
      });
      return existing;
    });

    if (deleted.length === 0) return { deletedCount: 0 };

    await invalidateGatewayResolveCacheForOrganization(params.organizationId);
    await Promise.all(
      deleted.map((row) =>
        auditLog(
          {
            session: params.session,
            resourceType: "gatewayRateLimitPolicy",
            resourceId: row.id,
            action: "delete",
            before: toAuditSnapshot(row),
          },
          this.prisma,
        ),
      ),
    );
    return { deletedCount: deleted.length };
  }

  private async resolveBulkTargetIds(
    repo: GatewayRateLimitRepository,
    organizationId: string,
    target: GatewayRateLimitBulkTarget,
    actionVerb: "updated" | "deleted",
  ) {
    const ids =
      target.type === "ids"
        ? [...new Set(target.ids)]
        : (
            await repo.listMatching({
              organizationId,
              searchQuery: target.searchQuery,
            })
          ).map(({ id }) => id);

    if (ids.length > GATEWAY_RATE_LIMIT_MAX_BULK_DELETE) {
      throw new InvalidRequestError(
        `At most ${GATEWAY_RATE_LIMIT_MAX_BULK_DELETE} rate limits can be ${actionVerb} at once. Narrow the search filter.`,
      );
    }
    return ids;
  }

  private normalizeAndValidateAssignments(
    organizationId: string,
    assignments: GatewayRateLimitAssignmentInput[],
    existing?: {
      existingApiKeyIds: ReadonlySet<string>;
      existingUserIds: ReadonlySet<string>;
      existingGroupIds: ReadonlySet<string>;
    },
  ): Promise<GatewayRateLimitAssignmentInput[]> {
    return normalizeAndValidateGatewayTargetAssignments(this.prisma, {
      organizationId,
      assignments,
      emptyMessage: "Select who this rate limit applies to",
      existing,
    });
  }

  private async writePolicy<T>(
    run: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.prisma.$transaction(run);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new LangfuseConflictError(DUPLICATE_NAME_MESSAGE);
      }
      throw error;
    }
  }
}

const CALLER_SCOPE_TO_PRISMA: Record<
  GatewayRateLimitCallerScope,
  PrismaGatewayRateLimitCallerScope
> = {
  per_api_key: "PER_API_KEY",
  per_user: "PER_USER",
  per_group: "PER_GROUP",
  shared: "SHARED",
};

const PRISMA_TO_CALLER_SCOPE: Record<
  PrismaGatewayRateLimitCallerScope,
  GatewayRateLimitCallerScope
> = {
  PER_API_KEY: "per_api_key",
  PER_USER: "per_user",
  PER_GROUP: "per_group",
  SHARED: "shared",
};

const MODEL_SCOPE_TO_PRISMA: Record<
  GatewayRateLimitModelScope,
  PrismaGatewayRateLimitModelScope
> = {
  per_model: "PER_MODEL",
  per_connection: "PER_CONNECTION",
  shared: "SHARED",
};

const PRISMA_TO_MODEL_SCOPE: Record<
  PrismaGatewayRateLimitModelScope,
  GatewayRateLimitModelScope
> = {
  PER_MODEL: "per_model",
  PER_CONNECTION: "per_connection",
  SHARED: "shared",
};

function toStoredPatterns(value: unknown): string[] {
  return parseGatewayAllowedModels(value) ?? [];
}

function toPrismaCallerScope(scope: GatewayRateLimitCallerScope) {
  return CALLER_SCOPE_TO_PRISMA[scope];
}

function fromPrismaCallerScope(scope: PrismaGatewayRateLimitCallerScope) {
  return PRISMA_TO_CALLER_SCOPE[scope];
}

function toPrismaModelScope(scope: GatewayRateLimitModelScope) {
  return MODEL_SCOPE_TO_PRISMA[scope];
}

function fromPrismaModelScope(scope: PrismaGatewayRateLimitModelScope) {
  return PRISMA_TO_MODEL_SCOPE[scope];
}

function toRateLimitDto(
  row: GatewayRateLimitPolicyRecord,
  viewer: { canManageGateway: boolean; userId: string },
): GatewayRateLimitRow {
  return {
    id: row.id,
    name: row.name,
    requestsPerMinute: row.requestsPerMinute,
    modelPatterns: toStoredPatterns(row.modelPatterns),
    callerScope: fromPrismaCallerScope(row.callerScope),
    modelScope: fromPrismaModelScope(row.modelScope),
    updatedAt: row.updatedAt,
    assignments: mapGatewayTargetAssignments(
      row.assignments,
      viewer,
      GATEWAY_RATE_LIMIT_EVERYONE_LABEL,
    ),
  };
}

function toAuditSnapshot(row: GatewayRateLimitPolicyRecord) {
  return {
    id: row.id,
    name: row.name,
    requestsPerMinute: row.requestsPerMinute,
    modelPatterns: toStoredPatterns(row.modelPatterns),
    callerScope: fromPrismaCallerScope(row.callerScope),
    modelScope: fromPrismaModelScope(row.modelScope),
    assignments: row.assignments.map((a) => ({
      scope: a.scope,
      apiKeyId: a.apiKeyId,
      userId: a.userId,
      groupId: a.groupId,
    })),
  };
}
