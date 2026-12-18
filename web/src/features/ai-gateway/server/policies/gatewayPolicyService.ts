import {
  InvalidRequestError,
  LangfuseConflictError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import {
  type GatewayPolicyType,
  Prisma,
  type PrismaClient,
} from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import { z } from "zod/v4";

import {
  mapGatewayTargetAssignments,
  normalizeAndValidateGatewayTargetAssignments,
} from "@/src/features/ai-gateway/server/gatewayTargetAssignments";
import { invalidateGatewayResolveCacheForOrganization } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import type {
  GatewayTargetAssignment,
  GatewayTargetAssignmentInput,
} from "@/src/features/ai-gateway/types/gatewayTargetAssignment";
import { type AuditLog, auditLog } from "@/src/features/audit-logs/auditLog";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import {
  type GatewayPolicyRecord,
  GatewayPolicyRepository,
} from "./gatewayPolicyRepository";

export function createGatewayPolicyBulkTargetInput(maxIds: number) {
  return z.discriminatedUnion("type", [
    z.object({
      type: z.literal("ids"),
      ids: z.array(z.string().min(1)).min(1).max(maxIds),
    }),
    z.object({
      type: z.literal("matching"),
      searchQuery: z.string().trim().optional(),
    }),
  ]);
}

export type GatewayPolicyBulkTarget = z.infer<
  ReturnType<typeof createGatewayPolicyBulkTargetInput>
>;

export type GatewayAssignedPolicyRecord = {
  id: string;
  type: GatewayPolicyType;
  name: string;
  config: unknown;
  isOrgWide: boolean;
  /**
   * Non-empty when the policy matched the caller strictly through GROUP
   * assignments; empty when matched via ORGANIZATION, USER, or API_KEY.
   */
  matchedGroupIds: string[];
};

export type GatewayPolicyRow<TConfig> = {
  id: string;
  name: string;
  config: TConfig;
  updatedAt: Date;
  assignments: GatewayTargetAssignment[];
};

export type GatewayPolicyTypeSpec<TConfig extends Prisma.InputJsonValue> = {
  type: GatewayPolicyType;
  resourceType: AuditLog["resourceType"];
  everyoneLabel: string;
  maxPerOrganization: number;
  maxBulkCount: number;
  /**
   * When true, at most one policy of this type per organization may target
   * `ORGANIZATION` ("Everyone"), enforced by both application checks and a
   * database partial unique index.
   */
  singleDefaultPolicy?: boolean;
  messages: {
    plural: string;
    emptyAssignments: string;
    duplicateName: string;
    duplicateDefaultPolicy?: string;
    bulkDefaultPolicy?: string;
    notFound: string;
    concurrentEdit: string;
  };
  parseConfig: (raw: unknown) => TConfig;
};

/**
 * Selects the active access policies for a given `type` (specific GROUP/USER/
 * API_KEY policies replace ORGANIZATION; multiple matching specific policies
 * union) and parses each config with `schema`, skipping malformed rows
 * defensively without falling back to the org-wide default.
 */
export function parseAssignedAccessPolicies<TConfig>(
  assigned: readonly GatewayAssignedPolicyRecord[],
  type: GatewayPolicyType,
  schema: {
    safeParse: (
      raw: unknown,
    ) =>
      | { success: true; data: TConfig }
      | { success: false; error: { message: string } };
  },
): TConfig[] {
  const matchingType = assigned.filter((policy) => policy.type === type);
  const specific = matchingType.filter((policy) => !policy.isOrgWide);
  const active =
    specific.length > 0
      ? specific
      : matchingType.filter((policy) => policy.isOrgWide);

  const result: TConfig[] = [];
  for (const policy of active) {
    const parsed = schema.safeParse(policy.config);
    if (!parsed.success) {
      logger.warn("Skipping gateway access policy with invalid config", {
        policyId: policy.id,
        type,
        error: parsed.error.message,
      });
      continue;
    }
    result.push(parsed.data);
  }
  return result;
}

/**
 * Shared storage, assignment validation, optimistic locking, bulk-operation,
 * cache-invalidation, audit-logging, and `/resolve` lookup engine for unified
 * stateless `GatewayPolicy` types (`MODEL_ACCESS`, `MODEL_RATE_LIMIT`, and
 * `MCP_ACCESS`).
 */
export class GatewayPolicyService {
  private readonly repository: GatewayPolicyRepository;

  constructor(private readonly prisma: PrismaClient) {
    this.repository = new GatewayPolicyRepository(prisma);
  }

  /**
   * Loads every unified policy assigned to a gateway key in a single query.
   * Callers partition the returned records by `type` into per-type evaluators.
   */
  async resolveAssignedForKey(params: {
    organizationId: string;
    apiKeyId?: string | null;
    userId: string | null;
    includeGroups?: boolean;
    types?: readonly GatewayPolicyType[];
  }): Promise<GatewayAssignedPolicyRecord[]> {
    const policies = await this.repository.findAssigned(params);
    return policies.map((policy) => {
      const isOrgWide = policy.assignments.some(
        (assignment) => assignment.scope === "ORGANIZATION",
      );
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
        type: policy.type,
        name: policy.name,
        config: policy.config,
        isOrgWide,
        matchedGroupIds,
      };
    });
  }

  listMatching<TConfig extends Prisma.InputJsonValue>(
    spec: GatewayPolicyTypeSpec<TConfig>,
    params: { organizationId: string; searchQuery?: string },
  ) {
    return this.repository.listMatching({
      organizationId: params.organizationId,
      type: spec.type,
      searchQuery: params.searchQuery,
    });
  }

  findDefaultPolicyId<TConfig extends Prisma.InputJsonValue>(
    spec: GatewayPolicyTypeSpec<TConfig>,
    organizationId: string,
  ) {
    return this.repository.findDefaultPolicyId({
      organizationId,
      type: spec.type,
    });
  }

  findAllWithAssignments<TConfig extends Prisma.InputJsonValue>(
    spec: GatewayPolicyTypeSpec<TConfig>,
    organizationId: string,
  ) {
    return this.repository.findAllWithAssignments({
      organizationId,
      type: spec.type,
    });
  }

  async ensureDefaultPolicy<TConfig extends Prisma.InputJsonValue>(
    tx: Prisma.TransactionClient,
    spec: GatewayPolicyTypeSpec<TConfig>,
    params: {
      organizationId: string;
      existingResourceCount: number;
      name: string;
      config: TConfig;
      userId: string;
    },
  ): Promise<boolean> {
    if (params.existingResourceCount > 0) return false;
    const repo = new GatewayPolicyRepository(tx);
    await repo.lockOrganizationForPolicyType(params.organizationId, spec.type);
    const existingCount = await repo.countByOrganization({
      organizationId: params.organizationId,
      type: spec.type,
    });
    if (existingCount > 0) return false;

    await repo.create({
      organizationId: params.organizationId,
      type: spec.type,
      name: params.name,
      config: spec.parseConfig(params.config),
      assignments: [{ scope: "ORGANIZATION" }],
      createdBy: params.userId,
    });
    return true;
  }

  async list<TConfig extends Prisma.InputJsonValue>(
    spec: GatewayPolicyTypeSpec<TConfig>,
    params: {
      organizationId: string;
      searchQuery?: string;
      page: number;
      limit: number;
      viewer: { canManageGateway: boolean; userId: string };
    },
  ) {
    const [page, defaultPolicyId] = await Promise.all([
      this.repository.listPage({
        organizationId: params.organizationId,
        type: spec.type,
        searchQuery: params.searchQuery,
        page: params.page,
        limit: params.limit,
      }),
      spec.singleDefaultPolicy
        ? this.repository.findDefaultPolicyId({
            organizationId: params.organizationId,
            type: spec.type,
          })
        : Promise.resolve(null),
    ]);
    return {
      policies: page.rows.map((row) => toPolicyRow(row, spec, params.viewer)),
      totalCount: page.totalCount,
      organizationCount: page.organizationCount,
      defaultPolicyId,
    };
  }

  async create<TConfig extends Prisma.InputJsonValue>(
    spec: GatewayPolicyTypeSpec<TConfig>,
    params: {
      organizationId: string;
      name: string;
      config: TConfig;
      assignments: GatewayTargetAssignmentInput[];
      session: OrgAuthedContext["session"];
    },
  ) {
    const config = spec.parseConfig(params.config);
    const assignments = await normalizeAndValidateGatewayTargetAssignments(
      this.prisma,
      {
        organizationId: params.organizationId,
        assignments: params.assignments,
        emptyMessage: spec.messages.emptyAssignments,
      },
    );

    const created = await this.writePolicy(spec, async (tx) => {
      const repo = new GatewayPolicyRepository(tx);
      await repo.lockOrganizationForPolicyType(
        params.organizationId,
        spec.type,
      );
      const existingCount = await repo.countByOrganization({
        organizationId: params.organizationId,
        type: spec.type,
      });
      if (existingCount >= spec.maxPerOrganization) {
        throw new InvalidRequestError(
          `Organizations can have at most ${spec.maxPerOrganization} ${spec.messages.plural}`,
        );
      }
      if (spec.singleDefaultPolicy) {
        await this.assertSingleDefaultPolicy(
          repo,
          spec,
          params.organizationId,
          assignments,
        );
      }

      return repo.create({
        organizationId: params.organizationId,
        type: spec.type,
        name: params.name,
        config,
        assignments,
        createdBy: params.session.user.id,
      });
    });

    await invalidateGatewayResolveCacheForOrganization(params.organizationId);
    await auditLog(
      {
        session: params.session,
        resourceType: spec.resourceType,
        resourceId: created.id,
        action: "create",
        after: toAuditSnapshot(created),
      },
      this.prisma,
    );

    return toPolicyRow(created, spec, {
      canManageGateway: true,
      userId: params.session.user.id,
    });
  }

  async update<TConfig extends Prisma.InputJsonValue>(
    spec: GatewayPolicyTypeSpec<TConfig>,
    params: {
      organizationId: string;
      id: string;
      name: string;
      config: TConfig | ((existing: TConfig) => TConfig);
      expectedUpdatedAt?: Date;
      assignments: GatewayTargetAssignmentInput[];
      session: OrgAuthedContext["session"];
    },
  ) {
    const existing = await this.repository.findById({
      organizationId: params.organizationId,
      type: spec.type,
      id: params.id,
    });
    if (!existing) {
      throw new LangfuseNotFoundError(spec.messages.notFound);
    }

    const config = spec.parseConfig(
      typeof params.config === "function"
        ? params.config(spec.parseConfig(existing.config))
        : params.config,
    );

    const assignments = await normalizeAndValidateGatewayTargetAssignments(
      this.prisma,
      {
        organizationId: params.organizationId,
        assignments: params.assignments,
        emptyMessage: spec.messages.emptyAssignments,
        existingAssignments: existing.assignments,
      },
    );

    const updated = await this.writePolicy(spec, async (tx) => {
      const repo = new GatewayPolicyRepository(tx);
      if (spec.singleDefaultPolicy) {
        await this.assertSingleDefaultPolicy(
          repo,
          spec,
          params.organizationId,
          assignments,
          params.id,
        );
      }
      const saved = await repo.update({
        organizationId: params.organizationId,
        type: spec.type,
        id: params.id,
        name: params.name,
        config,
        expectedUpdatedAt: params.expectedUpdatedAt,
        assignments,
      });
      if (!saved) {
        throw new LangfuseConflictError(spec.messages.concurrentEdit);
      }
      return saved;
    });

    await invalidateGatewayResolveCacheForOrganization(params.organizationId);
    await auditLog(
      {
        session: params.session,
        resourceType: spec.resourceType,
        resourceId: updated.id,
        action: "update",
        before: toAuditSnapshot(existing),
        after: toAuditSnapshot(updated),
      },
      this.prisma,
    );

    return toPolicyRow(updated, spec, {
      canManageGateway: true,
      userId: params.session.user.id,
    });
  }

  async setAssignmentsForMany<TConfig extends Prisma.InputJsonValue>(
    spec: GatewayPolicyTypeSpec<TConfig>,
    params: {
      organizationId: string;
      target: GatewayPolicyBulkTarget;
      assignments: GatewayTargetAssignmentInput[];
      session: OrgAuthedContext["session"];
    },
  ) {
    const assignments = await normalizeAndValidateGatewayTargetAssignments(
      this.prisma,
      {
        organizationId: params.organizationId,
        assignments: params.assignments,
        emptyMessage: spec.messages.emptyAssignments,
      },
    );
    const { before, after } = await this.writePolicy(spec, async (tx) => {
      const repo = new GatewayPolicyRepository(tx);
      const ids = await this.resolveBulkTargetIds(
        repo,
        spec,
        params.organizationId,
        params.target,
        "updated",
      );
      const existing = await repo.findByIds({
        organizationId: params.organizationId,
        type: spec.type,
        ids,
      });
      if (existing.length === 0) {
        return {
          before: existing,
          after: [] as GatewayPolicyRecord[],
        };
      }
      if (
        spec.singleDefaultPolicy &&
        assignments.some((assignment) => assignment.scope === "ORGANIZATION")
      ) {
        if (existing.length > 1) {
          throw new InvalidRequestError(
            spec.messages.bulkDefaultPolicy ??
              "Only one policy can apply to Everyone (default)",
          );
        }
        await this.assertSingleDefaultPolicy(
          repo,
          spec,
          params.organizationId,
          assignments,
          existing[0]!.id,
        );
      }
      const updated = await repo.replaceAssignmentsForIds({
        organizationId: params.organizationId,
        type: spec.type,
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
            resourceType: spec.resourceType,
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

  async deleteMany<TConfig extends Prisma.InputJsonValue>(
    spec: GatewayPolicyTypeSpec<TConfig>,
    params: {
      organizationId: string;
      target: GatewayPolicyBulkTarget;
      session: OrgAuthedContext["session"];
    },
  ) {
    const deleted = await this.prisma.$transaction(async (tx) => {
      const repo = new GatewayPolicyRepository(tx);
      const ids = await this.resolveBulkTargetIds(
        repo,
        spec,
        params.organizationId,
        params.target,
        "deleted",
      );
      const existing = await repo.findByIds({
        organizationId: params.organizationId,
        type: spec.type,
        ids,
      });
      if (existing.length === 0) return [];
      await repo.deleteMany({
        organizationId: params.organizationId,
        type: spec.type,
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
            resourceType: spec.resourceType,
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

  private async resolveBulkTargetIds<TConfig extends Prisma.InputJsonValue>(
    repo: GatewayPolicyRepository,
    spec: GatewayPolicyTypeSpec<TConfig>,
    organizationId: string,
    target: GatewayPolicyBulkTarget,
    actionVerb: "updated" | "deleted",
  ) {
    const ids =
      target.type === "ids"
        ? [...new Set(target.ids)]
        : (
            await repo.listMatching({
              organizationId,
              type: spec.type,
              searchQuery: target.searchQuery,
            })
          ).map(({ id }) => id);

    if (ids.length > spec.maxBulkCount) {
      throw new InvalidRequestError(
        `At most ${spec.maxBulkCount} ${spec.messages.plural} can be ${actionVerb} at once. Narrow the search filter.`,
      );
    }
    return ids;
  }

  private async assertSingleDefaultPolicy<
    TConfig extends Prisma.InputJsonValue,
  >(
    repo: GatewayPolicyRepository,
    spec: GatewayPolicyTypeSpec<TConfig>,
    organizationId: string,
    assignments: readonly GatewayTargetAssignmentInput[],
    excludePolicyId?: string,
  ) {
    if (
      !assignments.some((assignment) => assignment.scope === "ORGANIZATION")
    ) {
      return;
    }
    await repo.lockOrganizationForPolicyType(organizationId, spec.type);
    const existingDefaultId = await repo.findDefaultPolicyId({
      organizationId,
      type: spec.type,
    });
    if (existingDefaultId !== null && existingDefaultId !== excludePolicyId) {
      throw new LangfuseConflictError(
        spec.messages.duplicateDefaultPolicy ?? spec.messages.duplicateName,
      );
    }
  }

  private async writePolicy<T, TConfig extends Prisma.InputJsonValue>(
    spec: GatewayPolicyTypeSpec<TConfig>,
    run: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.prisma.$transaction(run);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        const target = Array.isArray(error.meta?.target)
          ? error.meta.target.map(String)
          : [String(error.meta?.target ?? "")];
        const isDefaultPolicyViolation =
          spec.singleDefaultPolicy &&
          (error.meta?.modelName === "GatewayPolicyAssignment" ||
            target.some(
              (entry) =>
                entry.includes("org_model_access_key") ||
                entry.includes("org_mcp_access_key"),
            ) ||
            (target.length === 1 && target[0] === "organization_id") ||
            error.message.includes(
              "gateway_policy_assignments_org_model_access_key",
            ) ||
            error.message.includes(
              "gateway_policy_assignments_org_mcp_access_key",
            ));
        if (isDefaultPolicyViolation) {
          throw new LangfuseConflictError(
            spec.messages.duplicateDefaultPolicy ?? spec.messages.duplicateName,
          );
        }
        throw new LangfuseConflictError(spec.messages.duplicateName);
      }
      throw error;
    }
  }
}

function toPolicyRow<TConfig extends Prisma.InputJsonValue>(
  row: GatewayPolicyRecord,
  spec: GatewayPolicyTypeSpec<TConfig>,
  viewer: { canManageGateway: boolean; userId: string },
): GatewayPolicyRow<TConfig> {
  return {
    id: row.id,
    name: row.name,
    config: spec.parseConfig(row.config),
    updatedAt: row.updatedAt,
    assignments: mapGatewayTargetAssignments(
      row.assignments,
      viewer,
      spec.everyoneLabel,
    ),
  };
}

function toAuditSnapshot(row: GatewayPolicyRecord) {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    config: row.config,
    assignments: row.assignments.map((a) => ({
      scope: a.scope,
      apiKeyId: a.apiKeyId,
      userId: a.userId,
      groupId: a.groupId,
    })),
  };
}
