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
import { compileGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import { formatGatewayModelSlug } from "@/src/features/ai-gateway/fns/formatGatewayModelSlug";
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
   * Pattern lists governing a gateway key (or user), in the resolve cache's
   * shape. Custom policies assigned to the caller replace Default (unioned when
   * multiple custom policies match). When no custom policy matches, falls back
   * to the organization's Default policy (null when uncustomized = implicit `*`).
   */
  async resolveForKey(params: {
    organizationId: string;
    apiKeyId?: string | null;
    userId: string | null;
  }): Promise<string[][] | null> {
    const policies = await this.repository.findAssigned(params);
    const customPolicies = policies.filter((policy) => !policy.isDefault);
    if (customPolicies.length > 0) {
      return customPolicies.map((policy) =>
        toStoredPatterns(policy.allowedModels),
      );
    }
    const defaultPolicy = policies.find((policy) => policy.isDefault);
    if (!defaultPolicy) return null;
    return [toStoredPatterns(defaultPolicy.allowedModels)];
  }

  /**
   * Pattern lists reachable by at least one caller in the organization (Default
   * plus every custom policy that has at least one assignment). Returns null
   * when Default is uncustomized (`*`), since any unassigned caller can reach
   * every model. Used for org-wide connection counts and unpriced model banners.
   */
  async resolveOrgEffective(
    organizationId: string,
  ): Promise<string[][] | null> {
    const policies =
      await this.repository.findAllWithAssignmentsCount(organizationId);
    const defaultPolicy = policies.find((policy) => policy.isDefault);
    if (!defaultPolicy) return null;

    const active = policies.filter(
      (policy) => policy.isDefault || policy._count.assignments > 0,
    );
    return active.map((policy) => toStoredPatterns(policy.allowedModels));
  }

  /**
   * When a new connection is added in an org with a customized non-empty
   * Default policy (such as a backfilled allow-list), extends Default with
   * `<connectionName>:*` so callers on Default can use the new connection.
   * Leaves strict allow-list Default (`[]`) untouched.
   */
  async ensureConnectionUsableInDefault(
    tx: Prisma.TransactionClient,
    params: { organizationId: string; connectionName: string; userId: string },
  ) {
    const repo = new GatewayModelAccessPolicyRepository(tx);
    const defaultPolicy = await repo.findDefault(params.organizationId);
    if (!defaultPolicy) return;
    const patterns = toStoredPatterns(defaultPolicy.allowedModels);
    if (patterns.length === 0) return;

    const wildcard = `${params.connectionName}:*`;
    const probeSlug = formatGatewayModelSlug(
      params.connectionName,
      "__gateway_new_connection_probe__",
    );
    if (compileGatewayModelAccessPolicies([patterns])(probeSlug)) return;

    const next = appendUniquePatterns(patterns, [wildcard]);
    if (next.length > GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS) return;
    await repo.upsertDefault({
      organizationId: params.organizationId,
      name: GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_NAME,
      allowedModels: next,
      createdBy: params.userId,
    });
  }

  /**
   * When a custom model is added in an org with a customized non-empty Default
   * policy that does not already match `<connectionName>:<model>`, appends it
   * to Default so the custom model is usable immediately.
   */
  async ensureModelUsableInDefault(
    tx: Prisma.TransactionClient,
    params: {
      organizationId: string;
      connectionName: string;
      model: string;
      userId: string;
    },
  ) {
    const repo = new GatewayModelAccessPolicyRepository(tx);
    const defaultPolicy = await repo.findDefault(params.organizationId);
    if (!defaultPolicy) return;
    const patterns = toStoredPatterns(defaultPolicy.allowedModels);
    if (patterns.length === 0) return;

    const slug = formatGatewayModelSlug(params.connectionName, params.model);
    if (compileGatewayModelAccessPolicies([patterns])(slug)) return;

    const next = appendUniquePatterns(patterns, [slug]);
    if (next.length > GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS) return;
    await repo.upsertDefault({
      organizationId: params.organizationId,
      name: GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_NAME,
      allowedModels: next,
      createdBy: params.userId,
    });
  }

  /**
   * Disables or re-enables unpriced models for a connection across Default and
   * every custom policy whose patterns match those models, so callers on custom
   * policies cannot bypass the toggle.
   */
  async setConnectionUnpricedModelsDisabled(params: {
    organizationId: string;
    connectionId: string;
    unpricedModels: string[];
    disable: boolean;
    session: OrgAuthedContext["session"];
  }) {
    const connection = await this.prisma.gatewayAiConnection.findFirst({
      where: {
        id: params.connectionId,
        organizationId: params.organizationId,
      },
      select: { id: true, name: true },
    });
    if (!connection) {
      throw new LangfuseNotFoundError("Provider connection");
    }

    const exclusions = params.unpricedModels.map(
      (model) => `-${formatGatewayModelSlug(connection.name, model)}`,
    );
    const exclusionLowerSet = new Set(
      exclusions.map((pattern) => pattern.toLowerCase()),
    );
    const unpricedSlugs = params.unpricedModels.map((model) =>
      formatGatewayModelSlug(connection.name, model),
    );

    await this.prisma.$transaction(async (tx) => {
      const repo = new GatewayModelAccessPolicyRepository(tx);
      const policies = await repo.findAllWithAssignmentsCount(
        params.organizationId,
      );
      const defaultPolicy = policies.find((policy) => policy.isDefault);

      if (params.disable) {
        if (!defaultPolicy) {
          const nextDefault = appendUniquePatterns(
            [...GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_PATTERNS],
            exclusions,
          );
          if (nextDefault.length > GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS) {
            throw new InvalidRequestError(
              `Policy cannot exceed ${GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS} patterns`,
            );
          }
          await repo.upsertDefault({
            organizationId: params.organizationId,
            name: GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_NAME,
            allowedModels: nextDefault,
            createdBy: params.session.user.id,
          });
        }

        for (const policy of policies) {
          const current = toStoredPatterns(policy.allowedModels);
          if (current.length === 0) continue;
          const matcher = compileGatewayModelAccessPolicies([current]);
          const matchedExclusions = unpricedSlugs
            .filter((slug) => matcher(slug))
            .map((slug) => `-${slug}`);
          if (matchedExclusions.length === 0) continue;
          const next = appendUniquePatterns(current, matchedExclusions);
          if (next.length > GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS) {
            throw new InvalidRequestError(
              `Policy "${policy.name}" cannot exceed ${GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS} patterns`,
            );
          }
          await repo.updatePatternsById({ id: policy.id, allowedModels: next });
        }
        return;
      }

      for (const policy of policies) {
        const current = toStoredPatterns(policy.allowedModels);
        const next = current.filter(
          (pattern) => !exclusionLowerSet.has(pattern.toLowerCase()),
        );
        if (next.length === current.length) continue;
        if (policy.isDefault && isDefaultWildcardOnly(next)) {
          await repo.deleteDefault(params.organizationId);
        } else {
          await repo.updatePatternsById({ id: policy.id, allowedModels: next });
        }
      }
    });

    await invalidateGatewayResolveCacheForOrganization(params.organizationId);
    await auditLog(
      {
        session: params.session,
        resourceType: "gatewayModelAccessPolicy",
        resourceId: connection.id,
        action: "update",
        after: {
          connectionId: connection.id,
          connectionName: connection.name,
          disableUnpriced: params.disable,
          unpricedCount: params.unpricedModels.length,
        },
      },
      this.prisma,
    );
    return { disableUnpriced: params.disable };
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
    session: OrgAuthedContext["session"];
  }) {
    assertCustomPolicyName(params.name);
    const assignments = await this.normalizeAndValidateAssignments(
      params.organizationId,
      params.assignments,
    );

    const created = await this.writePolicy(async (tx) => {
      const repo = new GatewayModelAccessPolicyRepository(tx);
      const existingCount = await repo.countCustomByOrganization(
        params.organizationId,
      );
      if (existingCount >= GATEWAY_MODEL_ACCESS_POLICY_MAX_PER_ORGANIZATION) {
        throw new InvalidRequestError(
          `Organizations can have at most ${GATEWAY_MODEL_ACCESS_POLICY_MAX_PER_ORGANIZATION} model access policies`,
        );
      }

      return repo.createCustom({
        organizationId: params.organizationId,
        name: params.name,
        allowedModels: params.allowedModels,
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

function appendUniquePatterns(
  current: readonly string[],
  additions: readonly string[],
) {
  const existingLower = new Set(
    current.map((pattern) => pattern.toLowerCase()),
  );
  const next = [...current];
  for (const pattern of additions) {
    const lower = pattern.toLowerCase();
    if (existingLower.has(lower)) continue;
    existingLower.add(lower);
    next.push(pattern);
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
