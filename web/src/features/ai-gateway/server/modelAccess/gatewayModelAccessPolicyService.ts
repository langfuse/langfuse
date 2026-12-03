import {
  InvalidRequestError,
  LangfuseConflictError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import { Prisma, type PrismaClient } from "@langfuse/shared/src/db";

import {
  GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_ID,
  GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_NAME,
  GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_PATTERNS,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_BULK_DELETE,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_PER_ORGANIZATION,
} from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import { isGatewayModelExcludePattern } from "@/src/features/ai-gateway/fns/gatewayModelPatterns";
import { parseGatewayAllowedModels } from "@/src/features/ai-gateway/fns/parseGatewayAllowedModels";
import { invalidateGatewayResolveCacheForOrganization } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import type {
  GatewayModelAccessPolicyAssignment,
  GatewayModelAccessPolicyAssignmentInput,
  GatewayModelAccessPolicyRow,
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
const RESERVED_DEFAULT_NAME_MESSAGE =
  'The name "Default" is reserved for the built-in organization default policy';

export type GatewayModelAccessPolicyBulkTarget =
  | { type: "ids"; ids: string[] }
  | { type: "matching"; searchQuery?: string };

export class GatewayModelAccessPolicyService {
  private readonly repository: GatewayModelAccessPolicyRepository;

  constructor(private readonly prisma: PrismaClient) {
    this.repository = new GatewayModelAccessPolicyRepository(prisma);
  }

  /**
   * Pattern lists of policies matching a gateway key (or user), in the resolve
   * cache's shape. Returns null when the org has not customized Default
   * (implicit `*`, allowing every connection-enabled model).
   */
  async resolveForKey(params: {
    organizationId: string;
    apiKeyId?: string | null;
    userId: string | null;
  }): Promise<string[][] | null> {
    const policies = await this.repository.findAssigned(params);
    const hasCustomDefault = policies.some((policy) => policy.isDefault);
    if (!hasCustomDefault) return null;
    return policies.map((policy) => toStoredPatterns(policy.allowedModels));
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
      defaultPolicy: page.defaultPolicy
        ? toPolicyDto(page.defaultPolicy, params.viewer)
        : toVirtualDefaultPolicyDto(),
      policies: page.rows.map((row) => toPolicyDto(row, params.viewer)),
      totalCount: page.totalCount,
      customCount: page.customCount,
    };
  }

  listMatchingCustom(params: { organizationId: string; searchQuery?: string }) {
    return this.repository.listMatchingCustom(params);
  }

  async updateDefault(params: {
    organizationId: string;
    allowedModels: string[];
    session: OrgAuthedContext["session"];
  }) {
    const before = await this.repository.findDefault(params.organizationId);
    const isUnrestrictedDefault = isDefaultWildcardOnly(params.allowedModels);

    const after = await this.prisma.$transaction(async (tx) => {
      const repo = new GatewayModelAccessPolicyRepository(tx);
      if (isUnrestrictedDefault) {
        await repo.deleteDefault(params.organizationId);
        return null;
      }
      return repo.upsertDefault({
        organizationId: params.organizationId,
        name: GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_NAME,
        allowedModels: params.allowedModels,
        createdBy: params.session.user.id,
      });
    });

    await invalidateGatewayResolveCacheForOrganization(params.organizationId);
    await auditLog(
      {
        session: params.session,
        resourceType: "gatewayModelAccessPolicy",
        resourceId:
          after?.id ?? before?.id ?? GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_ID,
        action: "update",
        before: before
          ? toAuditSnapshot(before)
          : {
              isDefault: true,
              allowedModels: [...GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_PATTERNS],
            },
        after: after
          ? toAuditSnapshot(after)
          : {
              isDefault: true,
              allowedModels: [...GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_PATTERNS],
            },
      },
      this.prisma,
    );

    const viewer = {
      canManageGateway: true,
      userId: params.session.user.id,
    };
    return after ? toPolicyDto(after, viewer) : toVirtualDefaultPolicyDto();
  }

  async create(params: {
    organizationId: string;
    name: string;
    allowedModels: string[];
    assignments: GatewayModelAccessPolicyAssignmentInput[];
    excludeFromDefault?: boolean;
    session: OrgAuthedContext["session"];
  }) {
    assertCustomPolicyName(params.name);
    const assignments = await this.normalizeAndValidateAssignments(
      params.organizationId,
      params.assignments,
    );

    const { created, updatedDefaultBefore, updatedDefaultAfter } =
      await this.writePolicy(async (tx) => {
        const repo = new GatewayModelAccessPolicyRepository(tx);
        const existingCount = await repo.countCustomByOrganization(
          params.organizationId,
        );
        if (existingCount >= GATEWAY_MODEL_ACCESS_POLICY_MAX_PER_ORGANIZATION) {
          throw new InvalidRequestError(
            `Organizations can have at most ${GATEWAY_MODEL_ACCESS_POLICY_MAX_PER_ORGANIZATION} model access policies`,
          );
        }

        const created = await repo.createCustom({
          organizationId: params.organizationId,
          name: params.name,
          allowedModels: params.allowedModels,
          assignments,
          createdBy: params.session.user.id,
        });

        let updatedDefaultBefore: GatewayModelAccessPolicyRecord | null = null;
        let updatedDefaultAfter: GatewayModelAccessPolicyRecord | null = null;
        if (params.excludeFromDefault) {
          updatedDefaultBefore = await repo.findDefault(params.organizationId);
          const currentDefaultPatterns = updatedDefaultBefore
            ? toStoredPatterns(updatedDefaultBefore.allowedModels)
            : [...GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_PATTERNS];
          const nextDefaultPatterns = appendExcludesToDefaultPatterns(
            currentDefaultPatterns,
            params.allowedModels,
          );
          if (nextDefaultPatterns !== null) {
            updatedDefaultAfter = await repo.upsertDefault({
              organizationId: params.organizationId,
              name: GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_NAME,
              allowedModels: nextDefaultPatterns,
              createdBy: params.session.user.id,
            });
          }
        }

        return { created, updatedDefaultBefore, updatedDefaultAfter };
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
    if (updatedDefaultAfter) {
      await auditLog(
        {
          session: params.session,
          resourceType: "gatewayModelAccessPolicy",
          resourceId: updatedDefaultAfter.id,
          action: "update",
          before: updatedDefaultBefore
            ? toAuditSnapshot(updatedDefaultBefore)
            : {
                isDefault: true,
                allowedModels: [
                  ...GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_PATTERNS,
                ],
              },
          after: toAuditSnapshot(updatedDefaultAfter),
        },
        this.prisma,
      );
    }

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
    assignments: GatewayModelAccessPolicyAssignmentInput[];
    session: OrgAuthedContext["session"];
  }) {
    assertCustomPolicyName(params.name);
    const existing = await this.repository.findCustomById({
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

    const updated = await this.writePolicy((tx) =>
      new GatewayModelAccessPolicyRepository(tx).updateCustom({
        organizationId: params.organizationId,
        id: params.id,
        name: params.name,
        allowedModels: params.allowedModels,
        assignments,
      }),
    );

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
    const { before, after } = await this.prisma.$transaction(async (tx) => {
      const repo = new GatewayModelAccessPolicyRepository(tx);
      const ids = await this.resolveBulkTargetIds(
        repo,
        params.organizationId,
        params.target,
        "updated",
      );
      const existing = await repo.findCustomByIds({
        organizationId: params.organizationId,
        ids,
      });
      if (existing.length === 0) {
        return {
          before: existing,
          after: [] as GatewayModelAccessPolicyRecord[],
        };
      }
      const updated = await repo.replaceAssignmentsForCustomIds({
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
      const existing = await repo.findCustomByIds({
        organizationId: params.organizationId,
        ids,
      });
      if (existing.length === 0) return [];
      await repo.deleteManyCustom({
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
            await repo.listMatchingCustom({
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

  private async normalizeAndValidateAssignments(
    organizationId: string,
    assignments: GatewayModelAccessPolicyAssignmentInput[],
    existing?: {
      existingApiKeyIds: ReadonlySet<string>;
      existingUserIds: ReadonlySet<string>;
      existingGroupIds: ReadonlySet<string>;
    },
  ): Promise<GatewayModelAccessPolicyAssignmentInput[]> {
    const deduped = deduplicateAssignments(assignments);
    if (deduped.length === 0) {
      throw new InvalidRequestError("Select who this policy applies to");
    }

    const apiKeyIds = deduped.flatMap((a) =>
      a.scope === "API_KEY" && !existing?.existingApiKeyIds.has(a.apiKeyId)
        ? [a.apiKeyId]
        : [],
    );
    const userIds = deduped.flatMap((a) =>
      a.scope === "USER" && !existing?.existingUserIds.has(a.userId)
        ? [a.userId]
        : [],
    );
    const groupIds = deduped.flatMap((a) =>
      a.scope === "GROUP" && !existing?.existingGroupIds.has(a.groupId)
        ? [a.groupId]
        : [],
    );

    if (
      apiKeyIds.length === 0 &&
      userIds.length === 0 &&
      groupIds.length === 0
    ) {
      return deduped;
    }

    const valid = await this.repository.findValidTargetIds({
      organizationId,
      apiKeyIds,
      userIds,
      groupIds,
    });
    if (apiKeyIds.some((id) => !valid.apiKeyIds.has(id))) {
      throw new LangfuseNotFoundError("Selected gateway key not found");
    }
    if (userIds.some((id) => !valid.userIds.has(id))) {
      throw new LangfuseNotFoundError("Selected organization member not found");
    }
    if (groupIds.some((id) => !valid.groupIds.has(id))) {
      throw new LangfuseNotFoundError("Selected organization group not found");
    }
    return deduped;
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

function assertCustomPolicyName(name: string) {
  if (
    name.trim().toLowerCase() ===
    GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_NAME.toLowerCase()
  ) {
    throw new InvalidRequestError(RESERVED_DEFAULT_NAME_MESSAGE);
  }
}

function isDefaultWildcardOnly(patterns: readonly string[]) {
  return patterns.length === 1 && patterns[0] === "*";
}

function appendExcludesToDefaultPatterns(
  currentDefaultPatterns: readonly string[],
  policyPatterns: readonly string[],
): string[] | null {
  const toExclude = policyPatterns
    .filter(
      (pattern) => !isGatewayModelExcludePattern(pattern) && pattern !== "*",
    )
    .map((pattern) => `-${pattern}`);
  if (toExclude.length === 0) return null;

  const existingLower = new Set(
    currentDefaultPatterns.map((pattern) => pattern.toLowerCase()),
  );
  const next = [...currentDefaultPatterns];
  for (const exclude of toExclude) {
    if (!existingLower.has(exclude.toLowerCase())) {
      existingLower.add(exclude.toLowerCase());
      next.push(exclude);
    }
  }
  if (next.length > GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS) {
    throw new InvalidRequestError(
      `Default policy cannot exceed ${GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS} patterns`,
    );
  }
  return next;
}

function deduplicateAssignments(
  assignments: GatewayModelAccessPolicyAssignmentInput[],
): GatewayModelAccessPolicyAssignmentInput[] {
  const seen = new Set<string>();
  const result: GatewayModelAccessPolicyAssignmentInput[] = [];
  for (const assignment of assignments) {
    const key = assignmentDedupeKey(assignment);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(assignment);
  }
  return result;
}

function assignmentDedupeKey(
  assignment: GatewayModelAccessPolicyAssignmentInput,
) {
  switch (assignment.scope) {
    case "API_KEY":
      return `API_KEY:${assignment.apiKeyId}`;
    case "USER":
      return `USER:${assignment.userId}`;
    case "GROUP":
      return `GROUP:${assignment.groupId}`;
    default:
      return assertUnreachable(assignment);
  }
}

function toStoredPatterns(value: unknown): string[] {
  return parseGatewayAllowedModels(value) ?? [];
}

function toVirtualDefaultPolicyDto(): GatewayModelAccessPolicyRow {
  return {
    id: GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_ID,
    name: GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_NAME,
    isDefault: true,
    isCustomized: false,
    allowedModels: [...GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_PATTERNS],
    assignments: [
      {
        id: "default-organization",
        scope: "ORGANIZATION",
        label: "Everyone",
      },
    ],
  };
}

function toPolicyDto(
  row: GatewayModelAccessPolicyRecord,
  viewer: { canManageGateway: boolean; userId: string },
): GatewayModelAccessPolicyRow {
  const allowedModels = toStoredPatterns(row.allowedModels);
  return {
    id: row.id,
    name: row.name,
    isDefault: row.isDefault,
    isCustomized: row.isDefault ? !isDefaultWildcardOnly(allowedModels) : true,
    allowedModels,
    assignments: row.assignments.map(
      (assignment): GatewayModelAccessPolicyAssignment => {
        switch (assignment.scope) {
          case "ORGANIZATION":
            return {
              id: assignment.id,
              scope: "ORGANIZATION",
              label: "Everyone",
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
    isDefault: row.isDefault,
    allowedModels: toStoredPatterns(row.allowedModels),
    assignments: row.assignments.map((a) => ({
      scope: a.scope,
      apiKeyId: a.apiKeyId,
      userId: a.userId,
      groupId: a.groupId,
    })),
  };
}
