import {
  InvalidRequestError,
  LangfuseConflictError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import {
  type GatewayReasoningLevel as PrismaGatewayReasoningLevel,
  Prisma,
  type PrismaClient,
} from "@langfuse/shared/src/db";

import {
  GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_NAME,
  GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_PATTERNS,
  GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_REQUEST_OPTIONS,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_BULK_DELETE,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_PER_ORGANIZATION,
} from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import { parseGatewayAllowedModels } from "@/src/features/ai-gateway/fns/parseGatewayAllowedModels";
import { normalizeAndValidateGatewayTargetAssignments } from "@/src/features/ai-gateway/server/gatewayTargetAssignments";
import { invalidateGatewayResolveCacheForOrganization } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import type {
  GatewayEffectiveModelAccessPolicy,
  GatewayModelAccessPolicyAssignment,
  GatewayModelAccessPolicyAssignmentInput,
  GatewayModelAccessPolicyRow,
  GatewayReasoningLevel,
} from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import { assertUnreachable } from "@/src/utils/types";
import {
  type GatewayModelAccessPolicyRecord,
  GatewayModelAccessPolicyRepository,
} from "./gatewayModelAccessPolicyRepository";

const DUPLICATE_NAME_MESSAGE =
  "A model access policy with this name already exists";
const DUPLICATE_DEFAULT_POLICY_MESSAGE =
  "Another policy already applies to Everyone (default). Edit or delete it first.";
const BULK_DEFAULT_POLICY_MESSAGE =
  "Only one policy can apply to Everyone (default)";

export type GatewayModelAccessPolicyBulkTarget =
  | { type: "ids"; ids: string[] }
  | { type: "matching"; searchQuery?: string };

export class GatewayModelAccessPolicyService {
  private readonly repository: GatewayModelAccessPolicyRepository;

  constructor(private readonly prisma: PrismaClient) {
    this.repository = new GatewayModelAccessPolicyRepository(prisma);
  }

  /**
   * Pattern lists governing a gateway key (or user), in the resolve cache's
   * shape. Policies assigned to a caller's GROUP, USER, or API_KEY replace any
   * ORGANIZATION ("Everyone") policy (unioned when multiple match). If no
   * policy matches at all (e.g. Everyone policy was deleted), returns `[]`
   * (no models allowed).
   */
  async resolveForKey(params: {
    organizationId: string;
    apiKeyId?: string | null;
    userId: string | null;
    includeGroups?: boolean;
  }): Promise<GatewayEffectiveModelAccessPolicy[]> {
    const policies = await this.repository.findAssigned(params);
    const specificPolicies = policies.filter(
      (policy) => !isOrgWidePolicy(policy),
    );
    const active =
      specificPolicies.length > 0
        ? specificPolicies
        : policies.filter((policy) => isOrgWidePolicy(policy));
    return active.map((policy) => ({
      allowedModels: toStoredPatterns(policy.allowedModels),
      onlyPricedModels: policy.onlyPricedModels,
      allowFastMode: policy.allowFastMode,
      maxReasoningLevel: fromPrismaReasoningLevel(policy.maxReasoningLevel),
    }));
  }

  /**
   * Policies reachable by at least one caller in the organization (every
   * policy with at least one assignment). Used for org-wide connection counts
   * and unpriced model banners.
   */
  async resolveOrgEffective(
    organizationId: string,
  ): Promise<GatewayEffectiveModelAccessPolicy[]> {
    const policies =
      await this.repository.findAllWithAssignmentsCount(organizationId);
    return policies
      .filter((policy) => policy._count.assignments > 0)
      .map((policy) => ({
        allowedModels: toStoredPatterns(policy.allowedModels),
        onlyPricedModels: policy.onlyPricedModels,
        allowFastMode: policy.allowFastMode,
        maxReasoningLevel: fromPrismaReasoningLevel(policy.maxReasoningLevel),
      }));
  }

  /**
   * On an organization's very first connection (when no policies exist yet),
   * creates a normal "Default" (`*`, priced models only -> Everyone) policy so
   * new gateways work out of the box without exposing unpriced models. Never
   * mutates existing policies on subsequent connections.
   */
  async ensureDefaultPolicyForNewConnection(
    tx: Prisma.TransactionClient,
    params: {
      organizationId: string;
      existingConnectionCount: number;
      userId: string;
    },
  ) {
    if (params.existingConnectionCount > 0) return;
    const repo = new GatewayModelAccessPolicyRepository(tx);
    await repo.lockOrganizationForPolicySeed(params.organizationId);
    const existingCount = await repo.countByOrganization(params.organizationId);
    if (existingCount > 0) return;

    await repo.create({
      organizationId: params.organizationId,
      name: GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_NAME,
      allowedModels: [...GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_PATTERNS],
      onlyPricedModels: true,
      ...GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_REQUEST_OPTIONS,
      assignments: [{ scope: "ORGANIZATION" }],
      createdBy: params.userId,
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
      policies: page.rows.map((row) => toPolicyDto(row, params.viewer)),
      totalCount: page.totalCount,
      organizationCount: page.organizationCount,
      defaultPolicyId: page.defaultPolicyId,
    };
  }

  listMatching(params: { organizationId: string; searchQuery?: string }) {
    return this.repository.listMatching(params);
  }

  async create(params: {
    organizationId: string;
    name: string;
    allowedModels: string[];
    onlyPricedModels: boolean;
    allowFastMode: boolean;
    maxReasoningLevel: GatewayReasoningLevel | null;
    assignments: GatewayModelAccessPolicyAssignmentInput[];
    session: OrgAuthedContext["session"];
  }) {
    const assignments = await this.normalizeAndValidateAssignments(
      params.organizationId,
      params.assignments,
    );

    const created = await this.writePolicy(async (tx) => {
      const repo = new GatewayModelAccessPolicyRepository(tx);
      await repo.lockOrganizationForPolicySeed(params.organizationId);
      const existingCount = await repo.countByOrganization(
        params.organizationId,
      );
      if (existingCount >= GATEWAY_MODEL_ACCESS_POLICY_MAX_PER_ORGANIZATION) {
        throw new InvalidRequestError(
          `Organizations can have at most ${GATEWAY_MODEL_ACCESS_POLICY_MAX_PER_ORGANIZATION} model access policies`,
        );
      }
      await this.assertSingleDefaultPolicy(
        repo,
        params.organizationId,
        assignments,
      );

      return repo.create({
        organizationId: params.organizationId,
        name: params.name,
        allowedModels: params.allowedModels,
        onlyPricedModels: params.onlyPricedModels,
        allowFastMode: params.allowFastMode,
        maxReasoningLevel: toPrismaReasoningLevel(params.maxReasoningLevel),
        assignments,
        createdBy: params.session.user.id,
      });
    });

    await invalidateGatewayResolveCacheForOrganization(params.organizationId);
    await auditLog(
      {
        session: params.session,
        resourceType: "gatewayModelAccessPolicy",
        resourceId: created.id,
        action: "create",
        after: toAuditSnapshot(created),
      },
      this.prisma,
    );

    return toPolicyDto(created, {
      canManageGateway: true,
      userId: params.session.user.id,
    });
  }

  async update(params: {
    organizationId: string;
    id: string;
    name: string;
    allowedModels: string[];
    onlyPricedModels: boolean;
    allowFastMode?: boolean;
    maxReasoningLevel?: GatewayReasoningLevel | null;
    expectedUpdatedAt?: Date;
    assignments: GatewayModelAccessPolicyAssignmentInput[];
    session: OrgAuthedContext["session"];
  }) {
    const existing = await this.repository.findById({
      organizationId: params.organizationId,
      id: params.id,
    });
    if (!existing) {
      throw new LangfuseNotFoundError("Model access policy not found");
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
      const repo = new GatewayModelAccessPolicyRepository(tx);
      await this.assertSingleDefaultPolicy(
        repo,
        params.organizationId,
        assignments,
        params.id,
      );
      const saved = await repo.update({
        organizationId: params.organizationId,
        id: params.id,
        name: params.name,
        allowedModels: params.allowedModels,
        onlyPricedModels: params.onlyPricedModels,
        ...(params.allowFastMode !== undefined
          ? { allowFastMode: params.allowFastMode }
          : {}),
        ...(params.maxReasoningLevel !== undefined
          ? {
              maxReasoningLevel: toPrismaReasoningLevel(
                params.maxReasoningLevel,
              ),
            }
          : {}),
        expectedUpdatedAt: params.expectedUpdatedAt,
        assignments,
      });
      if (!saved) {
        throw new LangfuseConflictError(
          "This policy changed while the dialog was open. Reload and try again.",
        );
      }
      return saved;
    });

    await invalidateGatewayResolveCacheForOrganization(params.organizationId);
    await auditLog(
      {
        session: params.session,
        resourceType: "gatewayModelAccessPolicy",
        resourceId: updated.id,
        action: "update",
        before: toAuditSnapshot(existing),
        after: toAuditSnapshot(updated),
      },
      this.prisma,
    );

    return toPolicyDto(updated, {
      canManageGateway: true,
      userId: params.session.user.id,
    });
  }

  async setAssignmentsForMany(params: {
    organizationId: string;
    target: GatewayModelAccessPolicyBulkTarget;
    assignments: GatewayModelAccessPolicyAssignmentInput[];
    session: OrgAuthedContext["session"];
  }) {
    const assignments = await this.normalizeAndValidateAssignments(
      params.organizationId,
      params.assignments,
    );
    const { before, after } = await this.writePolicy(async (tx) => {
      const repo = new GatewayModelAccessPolicyRepository(tx);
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
          after: [] as GatewayModelAccessPolicyRecord[],
        };
      }
      if (assignments.some((a) => a.scope === "ORGANIZATION")) {
        if (existing.length > 1) {
          throw new InvalidRequestError(BULK_DEFAULT_POLICY_MESSAGE);
        }
        await this.assertSingleDefaultPolicy(
          repo,
          params.organizationId,
          assignments,
          existing[0]!.id,
        );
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
            resourceType: "gatewayModelAccessPolicy",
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
    target: GatewayModelAccessPolicyBulkTarget;
    session: OrgAuthedContext["session"];
  }) {
    const deleted = await this.prisma.$transaction(async (tx) => {
      const repo = new GatewayModelAccessPolicyRepository(tx);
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
            resourceType: "gatewayModelAccessPolicy",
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
    repo: GatewayModelAccessPolicyRepository,
    organizationId: string,
    target: GatewayModelAccessPolicyBulkTarget,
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

    if (ids.length > GATEWAY_MODEL_ACCESS_POLICY_MAX_BULK_DELETE) {
      throw new InvalidRequestError(
        `At most ${GATEWAY_MODEL_ACCESS_POLICY_MAX_BULK_DELETE} model access policies can be ${actionVerb} at once. Narrow the search filter.`,
      );
    }
    return ids;
  }

  private normalizeAndValidateAssignments(
    organizationId: string,
    assignments: GatewayModelAccessPolicyAssignmentInput[],
    existing?: {
      existingApiKeyIds: ReadonlySet<string>;
      existingUserIds: ReadonlySet<string>;
      existingGroupIds: ReadonlySet<string>;
    },
  ): Promise<GatewayModelAccessPolicyAssignmentInput[]> {
    return normalizeAndValidateGatewayTargetAssignments(this.prisma, {
      organizationId,
      assignments,
      emptyMessage: "Select who this policy applies to",
      existing,
    });
  }

  private async assertSingleDefaultPolicy(
    repo: GatewayModelAccessPolicyRepository,
    organizationId: string,
    assignments: readonly GatewayModelAccessPolicyAssignmentInput[],
    excludePolicyId?: string,
  ) {
    if (
      !assignments.some((assignment) => assignment.scope === "ORGANIZATION")
    ) {
      return;
    }
    const existingDefaultId = await repo.findDefaultPolicyId(organizationId);
    if (existingDefaultId !== null && existingDefaultId !== excludePolicyId) {
      throw new LangfuseConflictError(DUPLICATE_DEFAULT_POLICY_MESSAGE);
    }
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
        const target = String(error.meta?.target ?? "");
        if (target.includes("organization_key")) {
          throw new LangfuseConflictError(DUPLICATE_DEFAULT_POLICY_MESSAGE);
        }
        throw new LangfuseConflictError(DUPLICATE_NAME_MESSAGE);
      }
      throw error;
    }
  }
}

function isOrgWidePolicy(policy: {
  assignments: readonly { scope: string }[];
}) {
  return policy.assignments.some(
    (assignment) => assignment.scope === "ORGANIZATION",
  );
}

function toStoredPatterns(value: unknown): string[] {
  return parseGatewayAllowedModels(value) ?? [];
}

function toPrismaReasoningLevel(
  level: GatewayReasoningLevel | null,
): PrismaGatewayReasoningLevel | null {
  return level ? (level.toUpperCase() as PrismaGatewayReasoningLevel) : null;
}

function fromPrismaReasoningLevel(
  level: PrismaGatewayReasoningLevel | null,
): GatewayReasoningLevel | null {
  return level ? (level.toLowerCase() as GatewayReasoningLevel) : null;
}

function toPolicyDto(
  row: GatewayModelAccessPolicyRecord,
  viewer: { canManageGateway: boolean; userId: string },
): GatewayModelAccessPolicyRow {
  return {
    id: row.id,
    name: row.name,
    allowedModels: toStoredPatterns(row.allowedModels),
    onlyPricedModels: row.onlyPricedModels,
    allowFastMode: row.allowFastMode,
    maxReasoningLevel: fromPrismaReasoningLevel(row.maxReasoningLevel),
    updatedAt: row.updatedAt,
    assignments: row.assignments.map(
      (assignment): GatewayModelAccessPolicyAssignment => {
        switch (assignment.scope) {
          case "ORGANIZATION":
            return {
              id: assignment.id,
              scope: "ORGANIZATION",
              label: "Everyone (default)",
            };
          case "GROUP":
            return {
              id: assignment.id,
              scope: "GROUP",
              groupId: viewer.canManageGateway ? assignment.groupId : null,
              label: viewer.canManageGateway
                ? (assignment.group?.displayName ?? "Group")
                : null,
            };
          case "USER": {
            const canSeeUser =
              viewer.canManageGateway || assignment.userId === viewer.userId;
            return {
              id: assignment.id,
              scope: "USER",
              userId: canSeeUser ? assignment.userId : null,
              label: canSeeUser
                ? (assignment.user?.name ??
                  assignment.user?.email ??
                  assignment.userId)
                : null,
              email: canSeeUser ? (assignment.user?.email ?? null) : null,
            };
          }
          case "API_KEY": {
            const canSeeKey =
              viewer.canManageGateway ||
              assignment.apiKey?.userId === viewer.userId;
            return {
              id: assignment.id,
              scope: "API_KEY",
              apiKeyId: canSeeKey ? assignment.apiKeyId : null,
              label: canSeeKey
                ? (assignment.apiKey?.note ??
                  assignment.apiKey?.displaySecretKey ??
                  assignment.apiKeyId)
                : null,
            };
          }
          default:
            return assertUnreachable(assignment.scope);
        }
      },
    ),
  };
}

function toAuditSnapshot(row: GatewayModelAccessPolicyRecord) {
  return {
    id: row.id,
    name: row.name,
    allowedModels: toStoredPatterns(row.allowedModels),
    onlyPricedModels: row.onlyPricedModels,
    allowFastMode: row.allowFastMode,
    maxReasoningLevel: fromPrismaReasoningLevel(row.maxReasoningLevel),
    assignments: row.assignments.map((a) => ({
      scope: a.scope,
      apiKeyId: a.apiKeyId,
      userId: a.userId,
      groupId: a.groupId,
    })),
  };
}
