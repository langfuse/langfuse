import {
  ForbiddenError,
  InvalidRequestError,
  LangfuseConflictError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import {
  Prisma,
  Role,
  type GatewaySpendLimitInterval,
  type PrismaClient,
} from "@langfuse/shared/src/db";
import { organizationRoleAccessRights } from "@langfuse/shared/rbac";
import {
  getGatewaySpendSinceFromEvents,
  logger,
} from "@langfuse/shared/src/server";

import { auditLog } from "@/src/features/audit-logs/auditLog";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import {
  DEFAULT_GATEWAY_SPEND_BUDGET_ALERT_THRESHOLDS,
  type GatewaySpendBudgetAlertThreshold,
} from "@/src/features/ai-gateway/constants/gatewaySpendBudgetAlertThresholds";
import { areGatewaySpendBudgetAlertThresholdsEqual } from "@/src/features/ai-gateway/fns/spendLimits/areGatewaySpendBudgetAlertThresholdsEqual";
import { getGatewaySpendLimitWindowStart } from "@/src/features/ai-gateway/fns/gatewaySpendLimitWindow";
import { normalizeGatewaySpendBudgetAlertThresholds } from "@/src/features/ai-gateway/fns/spendLimits/normalizeGatewaySpendBudgetAlertThresholds";
import { pickEffectiveGroupSpendLimit } from "@/src/features/ai-gateway/fns/spendLimits/pickEffectiveGroupSpendLimit";
import { GatewayConfigService } from "@/src/features/ai-gateway/server/config/gatewayConfigService";
import { GatewayControlPlaneError } from "@/src/features/ai-gateway/server/gatewayControlPlaneError";
import {
  type CachedResolveContext,
  invalidateGatewayResolveCacheForApiKey,
  invalidateGatewayResolveCacheForOrganization,
} from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { GatewayApiKeyRepository } from "@/src/features/ai-gateway/server/apiKey/gatewayApiKeyRepository";
import {
  getKeyOwnerFilter,
  type GatewayUsageScope,
} from "@/src/features/ai-gateway/server/gatewayUsageScope";
import type { GatewayBudgetStatus } from "@/src/features/ai-gateway/constants/gatewayBudgetStatuses";
import { GATEWAY_USER_SCOPE } from "@/src/features/ai-gateway/server/team/gatewayTeamService";
import { toGatewaySpendLimitDto } from "./gatewaySpendLimitDto";
import {
  GatewaySpendLimitRepository,
  type GatewaySpendLimitRecord,
  type GatewaySubjectlessSpendLimitScope,
} from "./gatewaySpendLimitRepository";
import {
  GATEWAY_DEFAULT_SPEND_LIMIT_SCOPES,
  type GatewayDefaultSpendLimitTarget,
} from "./gatewayDefaultSpendLimits";
import { GATEWAY_ORGANIZATION_SPEND_LIMIT_SCOPE } from "./gatewayOrganizationSpendLimitScope";
import {
  type GatewaySpendLimitScope,
  toSpendLimitScope,
} from "./gatewaySpendLimitScope";

const GATEWAY_MEMBER_ROLES = Object.values(Role).filter((role) =>
  organizationRoleAccessRights[role].includes(GATEWAY_USER_SCOPE),
);

const BULK_WRITE_TIMEOUT_MS = 30_000;

const ADMIN_SET_BUDGET_RESET_FORBIDDEN =
  "A gateway admin set this key's spend budget, so only an admin can reset it.";

const GATEWAY_SPEND_LIMITS_UNAVAILABLE_REASON =
  "Please switch to ingestion mode usage to enable this";

type SpendLimitInput = {
  interval: GatewaySpendLimitInterval;
  limitUsd: number;
  alertThresholds?: GatewaySpendBudgetAlertThreshold[];
};

type SetForApiKeyParams = {
  organizationId: string;
  usageScope: GatewayUsageScope;
  apiKeyId: string;
  limit: SpendLimitInput | null;
  session: OrgAuthedContext["session"];
};

/**
 * Gateway spend limits, each capping one scope: an API key, set together with
 * the key or later by a gateway manager, or a user, capping all of the user's keys in the organization and
 * set only by gateway managers, or the whole organization, also set only by
 * gateway managers. Spend is read from the gateway ingestion project, so
 * limits can only be set while gateway requests are recorded. Every write
 * drops the cached /resolve context of the keys the scope covers, so the
 * gateway sees the change on their next request.
 *
 * Gateway managers may change every limit. Other gateway members may set
 * limits on their own keys and change only the limits they own. Whoever last
 * set a limit owns it, so a member cannot undo a manager's change.
 */
export class GatewaySpendLimitService {
  private readonly repository: GatewaySpendLimitRepository;
  private readonly apiKeys: GatewayApiKeyRepository;

  constructor(private readonly prisma: PrismaClient) {
    this.repository = new GatewaySpendLimitRepository(prisma);
    this.apiKeys = new GatewayApiKeyRepository(prisma);
  }

  /**
   * What ClickHouse has recorded against each key's first limit in its current
   * window, the limit the key list shows, or else against the organization's
   * default key budget. Keys with neither are absent. The
   * gateway enforces against its own counters, which run ahead of ClickHouse
   * by the ingestion delay.
   */
  async getApiKeysSpend(params: {
    organizationId: string;
    usageScope: GatewayUsageScope;
    apiKeyIds: string[];
  }) {
    const recordingProjectId = await this.getRecordingProjectId(
      params.organizationId,
    );
    if (!recordingProjectId) return { available: false, apiKeys: [] };
    const ownerUserId = getKeyOwnerFilter(params.usageScope);
    const ownLimits = await this.repository.listFirstForApiKeys({
      organizationId: params.organizationId,
      ownerUserId,
      apiKeyIds: params.apiKeyIds,
    });
    const fallback = await this.repository.findDefault({
      organizationId: params.organizationId,
      scope: "API_KEY",
    });
    const withOwnLimit = new Set(ownLimits.map(({ apiKeyId }) => apiKeyId));
    const defaultLimits = fallback
      ? (
          await this.apiKeys.filterVisibleGatewayApiKeyIds({
            organizationId: params.organizationId,
            ownerUserId,
            apiKeyIds: params.apiKeyIds.filter((id) => !withOwnLimit.has(id)),
          })
        ).map((apiKeyId) => ({ ...fallback, apiKeyId }))
      : [];
    const budgeted = [...ownLimits, ...defaultLimits].flatMap((limit) =>
      limit.apiKeyId ? [{ subjectId: limit.apiKeyId, limit }] : [],
    );
    const spend = await readSpend(recordingProjectId, "API_KEY", budgeted);
    return {
      available: true,
      apiKeys: budgeted.map(({ subjectId }) => ({
        id: subjectId,
        spentUsd: spend.get(subjectId) ?? 0,
      })),
    };
  }

  /**
   * One page of gateway keys or users, each with its budget, if any, and what
   * ClickHouse has recorded against it in its current window; `spentUsd` is
   * absent while spend is not recorded. A key or user without a budget of its
   * own has the organization's default, if one is set. Members see only their
   * own keys, and may edit only budgets they set; only gateway managers list
   * users.
   */
  listBudgets(params: {
    organizationId: string;
    usageScope: GatewayUsageScope;
    scope: "API_KEY" | "USER" | "GROUP";
    searchQuery?: string;
    userIds?: string[];
    groupIds?: string[];
    status: GatewayBudgetStatus;
    includeGroups?: boolean;
    page: number;
    limit: number;
  }) {
    return this.listSubjects({
      ...params,
      page: { page: params.page, limit: params.limit },
    });
  }

  searchFilterOptions(params: {
    organizationId: string;
    kind: "groups" | "users";
    searchQuery?: string;
    limit: number;
  }) {
    return this.repository.searchFilterOptions({
      organizationId: params.organizationId,
      memberRoles: GATEWAY_MEMBER_ROLES,
      kind: params.kind,
      searchQuery: params.searchQuery,
      limit: params.limit,
    });
  }

  /**
   * Every key or user matching a search and status, as `listBudgets` lists
   * them, for changes to everything matching. Spend is read only when the
   * status needs it.
   */
  async listMatchingSubjects(params: {
    organizationId: string;
    usageScope: GatewayUsageScope;
    scope: "API_KEY" | "USER" | "GROUP";
    searchQuery?: string;
    userIds?: string[];
    groupIds?: string[];
    status: GatewayBudgetStatus;
    includeGroups?: boolean;
  }) {
    if (params.status === "exceeded") {
      const { rows } = await this.listSubjects(params);
      return rows.map(({ subjectId, name }) => ({ subjectId, name }));
    }
    const { rows } = await this.repository.listSubjectsPage({
      organizationId: params.organizationId,
      scope: params.scope,
      memberRoles: GATEWAY_MEMBER_ROLES,
      ownerUserId: getKeyOwnerFilter(params.usageScope),
      searchQuery: params.searchQuery,
      userIds: params.userIds,
      groupIds: params.groupIds,
      status: params.status,
      hasDefault: (await this.repository.findDefault(params)) !== null,
      includeGroups: params.includeGroups,
    });
    return rows.map(({ subjectId, name }) => ({ subjectId, name }));
  }

  /**
   * The keys, users, or groups matching a search and status, with their budgets
   * and spend; without a page, all of them. Whether a budget is exceeded is
   * only known from ClickHouse, so for `exceeded` every budget is read and
   * paged after filtering.
   */
  private async listSubjects(params: {
    organizationId: string;
    usageScope: GatewayUsageScope;
    scope: "API_KEY" | "USER" | "GROUP";
    searchQuery?: string;
    userIds?: string[];
    groupIds?: string[];
    status: GatewayBudgetStatus;
    includeGroups?: boolean;
    page?: { page: number; limit: number };
  }) {
    const { page } = params;
    const fallback = await this.repository.findDefault(params);
    const listed = await this.repository.listSubjectsPage({
      organizationId: params.organizationId,
      scope: params.scope,
      memberRoles: GATEWAY_MEMBER_ROLES,
      ownerUserId: getKeyOwnerFilter(params.usageScope),
      searchQuery: params.searchQuery,
      userIds: params.userIds,
      groupIds: params.groupIds,
      status: params.status,
      hasDefault: fallback !== null,
      includeGroups: params.includeGroups,
      page: params.status === "exceeded" ? undefined : page,
    });
    if (listed.rows.length === 0)
      return { totalCount: listed.totalCount, rows: [] };
    const rows = await this.withSpend({
      ...params,
      fallback,
      rows: listed.rows,
    });
    if (params.status !== "exceeded") {
      return { totalCount: listed.totalCount, rows };
    }

    const exceeded = rows.filter(
      ({ spentUsd, spendLimit }) =>
        spendLimit !== null &&
        spentUsd !== undefined &&
        spentUsd >= spendLimit.limitUsd,
    );
    return {
      totalCount: exceeded.length,
      rows: page
        ? exceeded.slice(page.page * page.limit, (page.page + 1) * page.limit)
        : exceeded,
    };
  }

  private async withSpend(params: {
    organizationId: string;
    usageScope: GatewayUsageScope;
    scope: "API_KEY" | "USER" | "GROUP";
    rows: Awaited<
      ReturnType<GatewaySpendLimitRepository["listSubjectsPage"]>
    >["rows"];
    fallback: GatewaySpendLimitRecord | null;
    includeGroups?: boolean;
  }) {
    const ownUserId = getKeyOwnerFilter(params.usageScope);
    const isGroup = params.scope === "GROUP";
    const includeGroups = params.includeGroups ?? true;
    const winningGroupByUserId =
      params.scope === "USER" && includeGroups
        ? await findWinningGroupLimitsByUser(
            this.repository,
            params.organizationId,
            params.rows.flatMap(({ subjectId, limit }) =>
              limit === null ? [subjectId] : [],
            ),
          )
        : new Map<string, WinningGroupLimit>();

    const budgeted = params.rows.flatMap(({ subjectId, limit }) => {
      const applied = isGroup
        ? limit
        : (limit ??
          winningGroupByUserId.get(subjectId)?.limit ??
          params.fallback);
      return applied
        ? [{ subjectId: isGroup ? applied.id : subjectId, limit: applied }]
        : [];
    });
    const recordingProjectId =
      budgeted.length > 0
        ? await this.getRecordingProjectId(params.organizationId)
        : null;
    const spend = recordingProjectId
      ? await readSpend(recordingProjectId, params.scope, budgeted)
      : null;

    return params.rows.map(
      ({
        subjectId,
        name,
        user,
        memberCount,
        limit,
        memberDefaultLimit,
        limitsNotOwnedCount,
      }) => {
        const winningGroup = winningGroupByUserId.get(subjectId);
        const applied = isGroup
          ? limit
          : (limit ?? winningGroup?.limit ?? params.fallback);
        const appliedMemberDefault = isGroup
          ? (memberDefaultLimit ?? params.fallback)
          : null;
        const ownsAllLimits = limit !== null && limitsNotOwnedCount === 0;
        const spendKey = isGroup ? limit?.id : subjectId;
        return {
          id: subjectId,
          subjectId,
          name,
          user,
          memberCount,
          spendLimit: applied ? toGatewaySpendLimitDto(applied) : null,
          isDefault: !isGroup && limit === null && applied !== null,
          memberDefaultLimit: appliedMemberDefault
            ? toGatewaySpendLimitDto(appliedMemberDefault)
            : null,
          isMemberDefaultInherited:
            isGroup &&
            memberDefaultLimit === null &&
            appliedMemberDefault !== null,
          budgetGroup:
            !isGroup && limit === null && winningGroup
              ? {
                  id: winningGroup.group.id,
                  name: winningGroup.group.displayName,
                }
              : null,
          spentUsd:
            applied && spend && spendKey
              ? (spend.get(spendKey) ?? 0)
              : undefined,
          // Members may add a budget to their own keys without the default, and change only budgets they set.
          isEditable:
            ownUserId === undefined ||
            (params.scope === "API_KEY" &&
              (limit === null ? params.fallback === null : ownsAllLimits)),
          canResetBudget: isGroup
            ? ownUserId === undefined && limit !== null
            : ownUserId === undefined || ownsAllLimits,
          canResetMemberDefault:
            isGroup && ownUserId === undefined && memberDefaultLimit !== null,
        };
      },
    );
  }

  /**
   * Gives each key or user the same spend limit. Only gateway managers add
   * user budgets; members add budgets only to their own keys. Refuses all of
   * them, before writing any, if one already has a limit.
   */
  async createForSubjects(params: {
    organizationId: string;
    usageScope: GatewayUsageScope;
    scope: GatewaySpendLimitScope["type"];
    subjectIds: string[];
    limit: SpendLimitInput;
    session: OrgAuthedContext["session"];
  }) {
    const changes = [];
    for (const subjectId of params.subjectIds) {
      const scope = toSpendLimitScope(params.scope, subjectId);
      // Checks the caller may see the key or user before saying whether it has a budget.
      const change = await this.prepareChange({
        organizationId: params.organizationId,
        usageScope: params.usageScope,
        scope,
        limit: params.limit,
        session: params.session,
      });
      const existing = await this.repository.list({
        organizationId: params.organizationId,
        scope,
      });
      if (existing.length > 0) {
        const messageByScope: Record<GatewaySpendLimitScope["type"], string> = {
          API_KEY: "A selected key already has a spend budget",
          USER: "A selected user already has a spend budget",
          GROUP: "A selected group already has a group budget",
          GROUP_MEMBER_DEFAULT:
            "A selected group already has a member default budget",
        };
        throw new LangfuseConflictError(messageByScope[params.scope]);
      }
      changes.push(change);
    }
    await this.applyChanges(changes);
  }

  /**
   * Makes `limit` the only spend limit of each key or user, or removes theirs
   * when it is null. Every subject is checked before any is written, so a
   * refused one leaves all of them as they were.
   */
  async setForSubjects(params: {
    organizationId: string;
    usageScope: GatewayUsageScope;
    scope: GatewaySpendLimitScope["type"];
    subjectIds: string[];
    limit: SpendLimitInput | null;
    session: OrgAuthedContext["session"];
  }) {
    const changes = [];
    for (const subjectId of params.subjectIds) {
      changes.push(
        await this.prepareChange({
          ...params,
          scope: toSpendLimitScope(params.scope, subjectId),
        }),
      );
    }
    await this.applyChanges(changes);
  }

  /**
   * Zeros the current period's spend for one key or user budget while keeping
   * the limit intact. If the subject inherits the organization's default
   * budget, creates an explicit budget for the subject copied from the default
   * with a fresh counting start. Only gateway managers may reset user budgets
   * or another member's key; everyone else may reset only budgets they set on
   * their own keys, never one an admin set or the default.
   */
  async resetForSubject(params: {
    organizationId: string;
    usageScope: GatewayUsageScope;
    scope: GatewaySpendLimitScope["type"];
    subjectId: string;
    includeGroups?: boolean;
    session: OrgAuthedContext["session"];
  }) {
    if (
      (params.scope === "USER" ||
        params.scope === "GROUP" ||
        params.scope === "GROUP_MEMBER_DEFAULT") &&
      params.usageScope.scope !== "organization"
    ) {
      throw new ForbiddenError(
        params.scope === "USER"
          ? "Only gateway admins can reset user budgets."
          : "Only gateway admins can reset group budgets.",
      );
    }
    const scope = toSpendLimitScope(params.scope, params.subjectId);
    const subject = await this.requireSubject({
      organizationId: params.organizationId,
      usageScope: params.usageScope,
      scope,
    });
    const ownerUserId = getKeyOwnerFilter(params.usageScope);

    const runReset = () =>
      this.prisma.$transaction(async (tx) => {
        const repo = new GatewaySpendLimitRepository(tx);
        const existing = await repo.listForUpdate({
          organizationId: params.organizationId,
          scope,
        });
        if (
          ownerUserId !== undefined &&
          existing.some((before) => before.ownerUserId !== ownerUserId)
        ) {
          throw new ForbiddenError(ADMIN_SET_BUDGET_RESET_FORBIDDEN);
        }
        if (existing.length > 0) {
          const now = new Date();
          for (const before of existing) {
            const after = await repo.resetCountingStartedAt({
              id: before.id,
              countingStartedAt: nextCountingStartedAt(
                before.countingStartedAt,
                now,
              ),
            });
            await audit(tx, {
              session: params.session,
              action: "reset",
              before,
              after,
            });
          }
          return;
        }

        if (
          params.scope === "GROUP" ||
          params.scope === "GROUP_MEMBER_DEFAULT"
        ) {
          throw new LangfuseNotFoundError("Group has no spend budget");
        }

        const inheritedGroupLimit =
          params.scope === "USER" && (params.includeGroups ?? true)
            ? await findWinningGroupLimit(
                repo,
                params.organizationId,
                params.subjectId,
              )
            : null;
        const fallback =
          inheritedGroupLimit ??
          (await repo.findDefault({
            organizationId: params.organizationId,
            scope: params.scope,
          }));
        if (!fallback) {
          throw new LangfuseNotFoundError(
            params.scope === "API_KEY"
              ? "Gateway key has no spend budget"
              : "User has no spend budget",
          );
        }
        // Only gateway admins set defaults and group budgets, so members never own them.
        if (ownerUserId !== undefined) {
          throw new ForbiddenError(ADMIN_SET_BUDGET_RESET_FORBIDDEN);
        }
        const created = await repo.create({
          organizationId: params.organizationId,
          scope,
          interval: fallback.interval,
          limitUsd: fallback.limitUsd.toNumber(),
          alertThresholds: normalizeGatewaySpendBudgetAlertThresholds(
            fallback.alertThresholds,
          ),
          countingStartedAt: nextCountingStartedAt(
            fallback.countingStartedAt,
            new Date(),
          ),
          // Preserve the fallback's owner so members cannot subsequently edit or remove an admin-set cap.
          ownerUserId: fallback.ownerUserId,
        });
        await audit(tx, {
          session: params.session,
          action: "reset",
          before: fallback,
          after: created,
        });
      });

    try {
      await runReset();
    } catch (error) {
      // Two concurrent first resets of a default-budgeted subject race on creating its row; retry onto the locked update path.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        await runReset();
      } else {
        throw error;
      }
    }
    await subject.invalidateResolveCache();
  }

  /** Throws unless limits can be set, so a caller can check before writing anything else. */
  async requireAvailable(organizationId: string) {
    await this.requireRecordingProjectId(organizationId);
  }

  /**
   * Makes `limit` the key's only spend limit, or removes all of them when it
   * is null. An unchanged limit is left alone, so it keeps counting.
   */
  async setForApiKey(params: SetForApiKeyParams) {
    const apply = await this.prepareSetForApiKey(params);
    await apply();
  }

  /**
   * Runs the checks of `setForApiKey` and returns the write, so a caller can
   * refuse a request before changing anything else.
   */
  async prepareSetForApiKey(
    params: SetForApiKeyParams,
  ): Promise<() => Promise<void>> {
    const change = await this.prepareChange({
      ...params,
      scope: { type: "API_KEY", apiKeyId: params.apiKeyId },
    });
    return () => this.applyChanges([change]);
  }

  /**
   * Writes all changes in one transaction, so a refused write leaves every
   * limit as it was, then drops the gateway's cached contexts they affect.
   */
  private async applyChanges(changes: SpendLimitChange[]) {
    // A change to every matching key or user can write hundreds of limits and audit logs.
    await this.prisma.$transaction(
      async (tx) => {
        for (const change of changes) await change.write(tx);
      },
      { timeout: BULK_WRITE_TIMEOUT_MS },
    );
    for (const change of changes) await change.invalidateResolveCache();
  }

  /**
   * Makes `limit` the scope's only spend limit, or removes all of them when it
   * is null, after checking the caller may.
   */
  private async prepareChange(params: {
    organizationId: string;
    usageScope: GatewayUsageScope;
    scope: GatewaySpendLimitScope;
    limit: SpendLimitInput | null;
    session: OrgAuthedContext["session"];
  }): Promise<SpendLimitChange> {
    const { limit, organizationId, session, scope } = params;
    const subject = await this.requireSubject(params);
    const existing = await this.repository.list({ organizationId, scope });
    const kept = limit
      ? existing.find((candidate) => candidate.interval === limit.interval)
      : undefined;
    const { alertThresholds: normalizedThresholds, isUnchanged } =
      resolveSpendLimitChange(kept, limit);
    const changed = existing.filter(
      (candidate) => candidate !== kept || !isUnchanged,
    );
    const ownerUserId = getKeyOwnerFilter(params.usageScope);
    if (
      ownerUserId !== undefined &&
      changed.some((candidate) => candidate.ownerUserId !== ownerUserId)
    ) {
      throw new ForbiddenError(
        "A gateway admin set this key's spend budget, so only an admin can change it.",
      );
    }
    // A key's own budget replaces the default, so adding one would lift the admin's cap.
    if (
      ownerUserId !== undefined &&
      limit &&
      existing.length === 0 &&
      scope.type === "API_KEY" &&
      (await this.repository.findDefault({ organizationId, scope: "API_KEY" }))
    ) {
      throw new ForbiddenError(
        "This key has the organization's default budget, so only a gateway admin can change it.",
      );
    }
    if (limit && !isUnchanged) {
      await this.requireRecordingProjectId(organizationId);
    }

    const changesLimits = changed.length > 0 || (limit !== null && !kept);
    return {
      write: async (tx) => {
        for (const candidate of existing) {
          if (candidate !== kept) {
            await remove(tx, { before: candidate, session });
          }
        }
        if (limit && !kept) {
          await create(tx, {
            organizationId,
            scope,
            interval: limit.interval,
            limitUsd: limit.limitUsd,
            alertThresholds: normalizedThresholds!,
            session,
          });
        } else if (limit && kept && !isUnchanged) {
          await update(tx, {
            before: kept,
            limitUsd: limit.limitUsd,
            alertThresholds: normalizedThresholds!,
            session,
          });
        }
      },
      invalidateResolveCache: async () => {
        if (changesLimits) await subject.invalidateResolveCache();
      },
    };
  }

  /**
   * The organization's default budget for keys and for users, each applying to
   * every key or user without a budget of its own.
   */
  async getDefaults(organizationId: string) {
    const defaults = await this.repository.listDefaults(organizationId);
    const toBudget = (scope: GatewayDefaultSpendLimitTarget) => {
      const limit = defaults.find(
        (candidate) =>
          candidate.scope === GATEWAY_DEFAULT_SPEND_LIMIT_SCOPES[scope],
      );
      return limit ? toGatewaySpendLimitDto(limit) : null;
    };
    return { API_KEY: toBudget("API_KEY"), USER: toBudget("USER") };
  }

  /**
   * Makes `limit` the organization's default budget for keys or users, or
   * removes it when null. Every key of the organization may resolve it.
   */
  async setDefault(params: {
    organizationId: string;
    scope: GatewayDefaultSpendLimitTarget;
    limit: SpendLimitInput | null;
    session: OrgAuthedContext["session"];
  }) {
    await this.setSubjectless({
      ...params,
      scope: GATEWAY_DEFAULT_SPEND_LIMIT_SCOPES[params.scope],
      conflictMessage:
        "The default budget was changed at the same time. Reload and try again.",
    });
  }

  /**
   * The organization's own budget, which caps all of its gateway spend on top
   * of key and user budgets, with what ClickHouse has recorded against it in
   * its current window; `spentUsd` is absent while spend is not recorded.
   */
  async getOrganizationBudget(organizationId: string) {
    const limit = await this.repository.findSubjectless({
      organizationId,
      scope: GATEWAY_ORGANIZATION_SPEND_LIMIT_SCOPE,
    });
    if (!limit) return null;
    const recordingProjectId = await this.getRecordingProjectId(organizationId);
    // The budget stays visible and editable while its spend can't be read.
    const spentUsd = recordingProjectId
      ? await readSpend(recordingProjectId, "ORGANIZATION", [
          { subjectId: recordingProjectId, limit },
        ]).then(
          (spend) => spend.get(recordingProjectId) ?? 0,
          (error: unknown) => {
            logger.warn("Failed to read the organization's gateway spend", {
              organizationId,
              error,
            });
            return undefined;
          },
        )
      : undefined;
    return {
      spendLimit: toGatewaySpendLimitDto(limit),
      spentUsd,
    };
  }

  /**
   * What ClickHouse has recorded against one of a gateway key's total limits
   * since its counting start, so the gateway can restore the limit's counter
   * after it expired while the limit was idle. Only limits in the key's resolve
   * context are read, so a key cannot read another subject's spend.
   */
  async getRecordedTotalSpend(params: {
    context: Pick<
      CachedResolveContext,
      "organizationId" | "apiKeyId" | "userId" | "spendLimits"
    >;
    limitId: string;
    countingStartedAt: number;
  }) {
    const { context } = params;
    const limit = context.spendLimits.find(
      ({ id, counting_started_at }) =>
        id === params.limitId &&
        counting_started_at === params.countingStartedAt,
    );
    if (limit?.interval !== "total") {
      throw new GatewayControlPlaneError("Unknown total spend limit", 404);
    }
    const recordingProjectId = await this.getRecordingProjectId(
      context.organizationId,
    );
    if (!recordingProjectId) {
      throw new GatewayControlPlaneError("Gateway spend is not recorded", 503);
    }
    const subject = getRecordedSpendSubject(limit, context, recordingProjectId);
    if (!subject) {
      throw new GatewayControlPlaneError("Unknown total spend limit", 404);
    }
    const spend = await readSpend(recordingProjectId, subject.scope, [
      {
        subjectId: subject.id,
        limit: {
          interval: "TOTAL",
          countingStartedAt: new Date(limit.counting_started_at),
        },
      },
    ]);
    return spend.get(subject.id) ?? 0;
  }

  /** Makes `limit` the organization's own budget, or removes it when null. */
  async setOrganizationBudget(params: {
    organizationId: string;
    limit: SpendLimitInput | null;
    session: OrgAuthedContext["session"];
  }) {
    await this.setSubjectless({
      ...params,
      scope: GATEWAY_ORGANIZATION_SPEND_LIMIT_SCOPE,
      conflictMessage:
        "The organization budget was changed at the same time. Reload and try again.",
    });
  }

  /**
   * The caller's current budget status: the broadest exceeded spend budget
   * blocking their traffic in priority order Organization > User > API key,
   * and (for non-managers) their own effective user-level budget (explicit
   * USER limit or fallback USER_DEFAULT) with its current-window spend.
   * Gateway managers only check the organization budget. Never returns
   * organization spend totals.
   */
  async getBudgetStatus(params: {
    organizationId: string;
    usageScope: GatewayUsageScope;
    includeGroups?: boolean;
  }): Promise<GatewayBudgetStatusResult> {
    const recordingProjectId = await this.getRecordingProjectId(
      params.organizationId,
    );
    if (!recordingProjectId) return { exceeded: null, userBudget: null };

    const includeGroups = params.includeGroups ?? true;
    const userId =
      params.usageScope.scope === "ownUsage" ? params.usageScope.userId : null;
    const [orgLimit, userLimit, groupTotalLimits] = await Promise.all([
      this.repository.findSubjectless({
        organizationId: params.organizationId,
        scope: GATEWAY_ORGANIZATION_SPEND_LIMIT_SCOPE,
      }),
      userId
        ? this.findEffectiveUserLimit(
            params.organizationId,
            userId,
            includeGroups,
          )
        : Promise.resolve(null),
      userId && includeGroups
        ? this.repository.listGroupLimitsForUsers({
            organizationId: params.organizationId,
            userIds: [userId],
            scopes: ["GROUP"],
          })
        : Promise.resolve([]),
    ]);

    const [orgSpend, userSpend, groupSpend] = await Promise.all([
      orgLimit
        ? readSpend(recordingProjectId, "ORGANIZATION", [
            { subjectId: recordingProjectId, limit: orgLimit },
          ])
        : Promise.resolve(null),
      userLimit && userId
        ? readSpend(recordingProjectId, "USER", [
            { subjectId: userId, limit: userLimit },
          ])
        : Promise.resolve(null),
      groupTotalLimits.length > 0
        ? readSpend(
            recordingProjectId,
            "GROUP",
            groupTotalLimits.map(({ limit }) => ({
              subjectId: limit.id,
              limit,
            })),
          )
        : Promise.resolve(null),
    ]);

    const userBudget: GatewayOwnUserBudget | null =
      userLimit && userId
        ? {
            interval: userLimit.interval,
            limitUsd: userLimit.limitUsd.toNumber(),
            spentUsd: userSpend?.get(userId) ?? 0,
          }
        : null;

    if (
      orgLimit &&
      (orgSpend?.get(recordingProjectId) ?? 0) >= orgLimit.limitUsd.toNumber()
    ) {
      return {
        exceeded: {
          scope: "ORGANIZATION",
          interval: orgLimit.interval,
        },
        userBudget,
      };
    }

    if (!userId) {
      return { exceeded: null, userBudget: null };
    }

    const exceededGroup = groupTotalLimits.find(
      ({ limit }) =>
        (groupSpend?.get(limit.id) ?? 0) >= limit.limitUsd.toNumber(),
    );
    if (exceededGroup) {
      return {
        exceeded: {
          scope: "GROUP",
          interval: exceededGroup.limit.interval,
          groupName: exceededGroup.group.displayName,
        },
        userBudget,
      };
    }

    if (userBudget && userBudget.spentUsd >= userBudget.limitUsd) {
      return {
        exceeded: {
          scope: "USER",
          interval: userBudget.interval,
        },
        userBudget,
      };
    }

    const exceededKeys = await this.listSubjects({
      organizationId: params.organizationId,
      usageScope: params.usageScope,
      scope: "API_KEY",
      status: "exceeded",
    });
    if (exceededKeys.totalCount === 0) {
      return { exceeded: null, userBudget };
    }

    if (exceededKeys.totalCount === 1) {
      const onlyKey = exceededKeys.rows[0];
      if (onlyKey?.spendLimit) {
        return {
          exceeded: {
            scope: "API_KEY",
            exceededCount: 1,
            key: {
              name: onlyKey.name,
              interval: onlyKey.spendLimit.interval,
              canManageBudget: onlyKey.isEditable && onlyKey.canResetBudget,
            },
          },
          userBudget,
        };
      }
    }

    return {
      exceeded: {
        scope: "API_KEY",
        exceededCount: exceededKeys.totalCount,
      },
      userBudget,
    };
  }

  private async findEffectiveUserLimit(
    organizationId: string,
    userId: string,
    includeGroups = true,
  ) {
    const [ownUserLimit] = await this.repository.list({
      organizationId,
      scope: { type: "USER", userId },
    });
    if (ownUserLimit) return ownUserLimit;
    if (includeGroups) {
      const winningGroupLimit = await findWinningGroupLimit(
        this.repository,
        organizationId,
        userId,
      );
      if (winningGroupLimit) return winningGroupLimit;
    }
    return this.repository.findDefault({
      organizationId,
      scope: "USER",
    });
  }

  /**
   * Makes `limit` the organization's one limit of a scope without a subject,
   * or removes it when null. Like a budget of one key or user, an unchanged
   * limit keeps counting, a new amount keeps counting and a new interval
   * starts counting afresh. Every key of the organization may resolve it, so
   * all of them are dropped from the resolve cache.
   */
  private async setSubjectless(params: {
    organizationId: string;
    scope: GatewaySubjectlessSpendLimitScope;
    limit: SpendLimitInput | null;
    session: OrgAuthedContext["session"];
    conflictMessage: string;
  }) {
    const { organizationId, scope, limit, session } = params;
    const existing = await this.repository.findSubjectless({
      organizationId,
      scope,
    });
    const kept = existing?.interval === limit?.interval ? existing : null;
    const { alertThresholds: normalizedThresholds, isUnchanged } =
      resolveSpendLimitChange(kept, limit);
    if (isUnchanged) return;
    if (!limit && !existing) return;
    if (limit) await this.requireRecordingProjectId(organizationId);

    // One limit per scope, so a replaced one goes first, in the same
    // transaction so that a failed write keeps it.
    try {
      await this.prisma.$transaction(async (tx) => {
        if (kept && limit) {
          await update(tx, {
            before: kept,
            limitUsd: limit.limitUsd,
            alertThresholds: normalizedThresholds!,
            session,
          });
          return;
        }
        if (existing) await remove(tx, { before: existing, session });
        if (limit) {
          await createSubjectless(tx, {
            organizationId,
            scope,
            interval: limit.interval,
            limitUsd: limit.limitUsd,
            alertThresholds: normalizedThresholds!,
            session,
          });
        }
      });
    } catch (error) {
      // Another save of the same limit won: one created it (P2002) or removed the replaced one (P2025).
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === "P2002" || error.code === "P2025")
      ) {
        throw new LangfuseConflictError(params.conflictMessage);
      }
      throw error;
    }
    await invalidateGatewayResolveCacheForOrganization(organizationId);
  }

  /** What the scope applies to, if the caller may see it. */
  private async requireSubject(params: {
    organizationId: string;
    usageScope: GatewayUsageScope;
    scope: GatewaySpendLimitScope;
  }) {
    switch (params.scope.type) {
      case "API_KEY": {
        const apiKey = await this.apiKeys.getGatewayApiKeyForSpendLimits({
          organizationId: params.organizationId,
          ownerUserId: getKeyOwnerFilter(params.usageScope),
          apiKeyId: params.scope.apiKeyId,
        });
        if (!apiKey) throw new LangfuseNotFoundError("Gateway key not found");
        return {
          invalidateResolveCache: async () => {
            if (apiKey.fastHashedSecretKey) {
              await invalidateGatewayResolveCacheForApiKey(
                apiKey.fastHashedSecretKey,
              );
            }
          },
        };
      }
      case "USER": {
        const membership = await this.prisma.organizationMembership.findUnique({
          where: {
            orgId_userId: {
              orgId: params.organizationId,
              userId: params.scope.userId,
            },
          },
          select: { orgId: true },
        });
        if (!membership) throw new LangfuseNotFoundError("User not found");
        return {
          // Every key of the user resolves the limit, so all of them are dropped.
          invalidateResolveCache: () =>
            invalidateGatewayResolveCacheForOrganization(params.organizationId),
        };
      }
      case "GROUP":
      case "GROUP_MEMBER_DEFAULT": {
        const group = await this.prisma.group.findFirst({
          where: {
            id: params.scope.groupId,
            orgId: params.organizationId,
          },
          select: { id: true },
        });
        if (!group) throw new LangfuseNotFoundError("Group not found");
        return {
          invalidateResolveCache: () =>
            invalidateGatewayResolveCacheForOrganization(params.organizationId),
        };
      }
    }
  }

  private getRecordingProjectId(organizationId: string) {
    return new GatewayConfigService(this.prisma).getRecordingProjectId(
      organizationId,
    );
  }

  private async requireRecordingProjectId(organizationId: string) {
    const projectId = await this.getRecordingProjectId(organizationId);
    if (!projectId) {
      throw new InvalidRequestError(GATEWAY_SPEND_LIMITS_UNAVAILABLE_REASON);
    }
    return projectId;
  }
}

/**
 * What ClickHouse has recorded against each budget in its current window,
 * counted from when the budget was set if that is later.
 */
async function readSpend(
  projectId: string,
  scope: Parameters<typeof getGatewaySpendSinceFromEvents>[0]["scope"],
  budgeted: {
    subjectId: string;
    limit: Pick<GatewaySpendLimitRecord, "interval" | "countingStartedAt">;
  }[],
) {
  const now = new Date();
  const spend = await getGatewaySpendSinceFromEvents({
    projectId,
    scope,
    subjects: budgeted.map(({ subjectId, limit }) => ({
      id: subjectId,
      since: new Date(
        Math.max(
          getGatewaySpendLimitWindowStart(limit.interval, now).getTime(),
          limit.countingStartedAt.getTime(),
        ),
      ),
    })),
  });
  return new Map(spend.map(({ id, spendUsd }) => [id, spendUsd]));
}

/** Whose spend a resolved limit caps, as the spend query names it. */
function getRecordedSpendSubject(
  limit: Pick<CachedResolveContext["spendLimits"][number], "id" | "scope">,
  context: Pick<CachedResolveContext, "apiKeyId" | "userId">,
  recordingProjectId: string,
) {
  switch (limit.scope) {
    case "api_key":
      return { scope: "API_KEY" as const, id: context.apiKeyId };
    case "user":
      return context.userId
        ? { scope: "USER" as const, id: context.userId }
        : null;
    // Shared group totals are keyed by the limit id, as getBudgetStatus already does.
    case "group":
      return { scope: "GROUP" as const, id: limit.id };
    case "organization":
      return { scope: "ORGANIZATION" as const, id: recordingProjectId };
  }
}

async function create(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    scope: GatewaySpendLimitScope;
    interval: GatewaySpendLimitInterval;
    limitUsd: number;
    alertThresholds: GatewaySpendBudgetAlertThreshold[];
    session: OrgAuthedContext["session"];
  },
) {
  let limit: GatewaySpendLimitRecord;
  try {
    limit = await new GatewaySpendLimitRepository(tx).create({
      organizationId: params.organizationId,
      scope: params.scope,
      interval: params.interval,
      limitUsd: params.limitUsd,
      alertThresholds: params.alertThresholds,
      countingStartedAt: new Date(),
      ownerUserId: params.session.user.id,
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new LangfuseConflictError(
        "A budget for this interval already exists",
      );
    }
    throw error;
  }
  await audit(tx, { session: params.session, action: "create", after: limit });
}

async function createSubjectless(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    scope: GatewaySubjectlessSpendLimitScope;
    interval: GatewaySpendLimitInterval;
    limitUsd: number;
    alertThresholds: GatewaySpendBudgetAlertThreshold[];
    session: OrgAuthedContext["session"];
  },
) {
  const limit = await new GatewaySpendLimitRepository(tx).createSubjectless({
    organizationId: params.organizationId,
    scope: params.scope,
    interval: params.interval,
    limitUsd: params.limitUsd,
    alertThresholds: params.alertThresholds,
    countingStartedAt: new Date(),
    ownerUserId: params.session.user.id,
  });
  await audit(tx, { session: params.session, action: "create", after: limit });
}

async function update(
  tx: Prisma.TransactionClient,
  params: {
    before: GatewaySpendLimitRecord;
    limitUsd: number;
    alertThresholds: GatewaySpendBudgetAlertThreshold[];
    session: OrgAuthedContext["session"];
  },
) {
  const after = await new GatewaySpendLimitRepository(tx).updateLimit({
    id: params.before.id,
    limitUsd: params.limitUsd,
    alertThresholds: params.alertThresholds,
    clearAlerts: params.before.limitUsd.toNumber() !== params.limitUsd,
    userId: params.session.user.id,
  });
  await audit(tx, {
    session: params.session,
    action: "update",
    before: params.before,
    after,
  });
}

function resolveSpendLimitChange(
  kept: GatewaySpendLimitRecord | null | undefined,
  limit: SpendLimitInput | null,
) {
  if (!limit) {
    return { alertThresholds: undefined, isUnchanged: false };
  }
  const alertThresholds = normalizeGatewaySpendBudgetAlertThresholds(
    limit.alertThresholds ??
      kept?.alertThresholds ??
      DEFAULT_GATEWAY_SPEND_BUDGET_ALERT_THRESHOLDS,
  );
  const isUnchanged =
    kept != null &&
    kept.limitUsd.toNumber() === limit.limitUsd &&
    areGatewaySpendBudgetAlertThresholdsEqual(
      kept.alertThresholds,
      alertThresholds,
    );
  return { alertThresholds, isUnchanged };
}

/** Deleting stays possible without ingestion, so a limit can always be removed. */
async function remove(
  tx: Prisma.TransactionClient,
  params: {
    before: GatewaySpendLimitRecord;
    session: OrgAuthedContext["session"];
  },
) {
  await new GatewaySpendLimitRepository(tx).delete({ id: params.before.id });
  await audit(tx, {
    session: params.session,
    action: "delete",
    before: params.before,
  });
}

function nextCountingStartedAt(previous: Date, now: Date) {
  return new Date(Math.max(now.getTime(), previous.getTime() + 1));
}

function audit(
  tx: Prisma.TransactionClient,
  params: {
    session: OrgAuthedContext["session"];
    action: "create" | "update" | "delete" | "reset";
    before?: GatewaySpendLimitRecord;
    after?: GatewaySpendLimitRecord;
  },
) {
  const limit = params.after ?? params.before!;
  return auditLog(
    {
      session: params.session,
      resourceType: "gatewaySpendLimit",
      resourceId: limit.id,
      action: params.action,
      before: params.before,
      after: params.after,
    },
    tx,
  );
}

/** A checked change to one scope's limits, written later together with others. */
type SpendLimitChange = {
  write: (tx: Prisma.TransactionClient) => Promise<void>;
  invalidateResolveCache: () => Promise<void>;
};

type GatewayOwnUserBudget = {
  interval: GatewaySpendLimitInterval;
  limitUsd: number;
  spentUsd: number;
};

type GatewayBudgetStatusResult = {
  exceeded: GatewayExceededBudgetStatus | null;
  userBudget: GatewayOwnUserBudget | null;
};

type GatewayExceededBudgetStatus =
  | {
      scope: "ORGANIZATION";
      interval: GatewaySpendLimitInterval;
    }
  | {
      scope: "GROUP";
      interval: GatewaySpendLimitInterval;
      groupName: string;
    }
  | {
      scope: "USER";
      interval: GatewaySpendLimitInterval;
    }
  | {
      scope: "API_KEY";
      exceededCount: number;
      /** Present when exactly one of the member's gateway keys exceeded its budget. */
      key?: {
        name: string;
        interval: GatewaySpendLimitInterval;
        canManageBudget: boolean;
      };
    };

type WinningGroupLimit = {
  group: { id: string; displayName: string };
  limit: GatewaySpendLimitRecord;
};

async function findWinningGroupLimitsByUser(
  repo: GatewaySpendLimitRepository,
  organizationId: string,
  userIds: string[],
) {
  const winners = new Map<string, WinningGroupLimit>();
  if (userIds.length === 0) return winners;

  const groupLimits = await repo.listGroupLimitsForUsers({
    organizationId,
    userIds,
    scopes: ["GROUP_MEMBER_DEFAULT"],
  });
  const byUser = new Map<string, typeof groupLimits>();
  for (const entry of groupLimits) {
    const list = byUser.get(entry.userId);
    if (list) list.push(entry);
    else byUser.set(entry.userId, [entry]);
  }
  for (const [userId, entries] of byUser) {
    const winner = pickEffectiveGroupSpendLimit(
      entries.map((entry) => ({
        ...entry.limit,
        group: entry.group,
        record: entry.limit,
      })),
    );
    if (winner) {
      winners.set(userId, { group: winner.group, limit: winner.record });
    }
  }
  return winners;
}

async function findWinningGroupLimit(
  repo: GatewaySpendLimitRepository,
  organizationId: string,
  userId: string,
) {
  const winners = await findWinningGroupLimitsByUser(repo, organizationId, [
    userId,
  ]);
  return winners.get(userId)?.limit ?? null;
}
