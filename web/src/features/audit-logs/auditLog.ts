import {
  prisma as _prisma,
  type Role,
  AuditLogRecordType,
  type Prisma,
} from "@langfuse/shared/src/db";
import {
  type AuditLogActor as StagedAuditLogActor,
  type AuditRequestContext,
} from "@langfuse/shared";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  type ResourceId,
} from "@langfuse/shared/rbac";
import { type Session } from "next-auth";
import {
  deriveAuditLogEventId,
  formatSubmittedPublicKeyForLog,
  getSystemAuditLogActorForApiKeyId,
  getSystemAuditLogActorForUserId,
  getAuditLogResourceRefs,
  logger,
  recordIncrement,
  stageAuditLogEvents,
  type StageAuditLogEventInput,
} from "@langfuse/shared/src/server";
import { env } from "@/src/env.mjs";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { type PrismaContext } from "@/src/features/context/withPrisma";
import { isAuditLogEnabled } from "@/src/features/audit-logs/isAuditLogEnabled";
import { rolesFor } from "@/src/features/rbac/authorize";
import { type Policy } from "@/src/features/rbac/types";

/** adminApiKeyId names the instance admin key in audit records */
const adminApiKeyId = "ADMIN_API_KEY";

type AuditableResource =
  | "annotationQueue"
  | "annotationQueueItem"
  | "annotationQueueAssignment"
  | "organization"
  | "orgMembership"
  | "projectMembership"
  | "membershipInvitation"
  | "comment"
  | "datasetItem"
  | "dataset"
  | "datasetRun"
  | "datasetRunItem"
  | "trace"
  | "project"
  | "observation"
  | "score"
  | "scoreConfig"
  | "model"
  | "defaultLlmModel"
  | "notificationPreference"
  | "prompt"
  | "promptProtectedLabel"
  | "skill"
  | "session"
  | "apiKey"
  | "evalTemplate"
  | "job"
  | "blobStorageIntegration"
  | "externalMediaStorageIntegration"
  | "posthogIntegration"
  | "mixpanelIntegration"
  | "webCalloutEndpoint"
  | "llmApiKey"
  | "llmTool"
  | "llmSchema"
  | "batchExport"
  | "stripeCheckoutSession"
  | "batchAction"
  | "automation"
  | "action"
  | "dashboardWidget"
  | "dashboard"
  | "slackIntegration"
  | "cloudSpendAlert"
  | "verifiedDomain"
  | "ssoConfig"
  | "gatewayConfig"
  | "gatewayAiConnection"
  | "gatewaySpendLimit"
  | "gatewayGuardrail"
  | "gatewayModelAccessPolicy"
  | "gatewayVirtualModel"
  | "topicConfig"
  | "group"
  | "supportAccess"
  // legacy resources
  | "membership";

export type AuditLogActor =
  | {
      userId: string;
      orgId: string;
      orgRole?: Role;
      projectId?: string;
      projectRole?: Role;
    }
  | {
      session: UserSession & { orgId: string; projectId?: string };
    }
  | {
      apiKeyId: string;
      orgId: string;
      projectId?: string;
    }
  | PrincipalActor;

/** AuditLogParams is an audited change in one org, and optionally one of its projects */
export type AuditLogParams = AuditedChange & {
  orgId: string;
  projectId?: string;
};

export type AuditLog = AuditedChange & AuditLogActor;

/** AuditedChange is what an audit record says happened to a resource */
type AuditedChange = {
  resourceType: AuditableResource;
  resourceId: string;
  action: string;
  before?: unknown;
  after?: unknown;
  // The caller's IP, User-Agent and request id, from getAuditRequestContext.
  // Only the staged ClickHouse event stores it; the Postgres row has no column
  // for it.
  request?: AuditRequestContext;
};

const STAGED_RECORD_SELECT = {
  id: true,
  createdAt: true,
} satisfies Prisma.AuditLogSelect;

// Mirrors each audit log record into the application logs so that actors can be
// correlated with web/worker log lines (e.g. trace deletions) without querying
// the audit_logs table. Only ids are logged, no emails or names.
function logAuditEvent(
  log: AuditLog,
  actor: {
    type: AuditLogRecordType;
    orgId: string;
    projectId?: string;
    userId?: string;
    apiKeyId?: string;
    publicKey?: string;
  },
) {
  let actorLabel = actor.userId;
  if (actor.type === AuditLogRecordType.API_KEY) {
    actorLabel = actor.publicKey
      ? formatSubmittedPublicKeyForLog(actor.publicKey)
      : actor.apiKeyId;
  }

  logger.info(
    `Audit log: ${log.resourceType}.${log.action} ${log.resourceId} by ${actor.type} ${actorLabel}`,
    {
      auditLog: true,
      resourceType: log.resourceType,
      resourceId: log.resourceId,
      action: log.action,
      actorType: actor.type,
      userId: actor.userId,
      apiKeyId: actor.apiKeyId,
      publicKey: actor.publicKey,
      orgId: actor.orgId,
      projectId: actor.projectId,
    },
  );
}

/** auditLog records a change as the caller ctx authorizes, or as the actor the log names */
export async function auditLog(...args: AuditLogArgs) {
  if (isContextArgs(args)) {
    const [ctx, params, prisma] = args;
    return writeAuditLog(
      { ...params, ...toAuditLogActor(ctx, params) },
      ctx.prisma ?? prisma,
    );
  }
  const [log, prisma] = args;
  return writeAuditLog(log, prisma);
}

/** isContextArgs reports whether auditLog was called with an authorization context */
function isContextArgs(args: AuditLogArgs): args is ContextAuditLogArgs {
  return "principal" in args[0];
}

/** toAuditLogActor names the principal ctx authorizes in the org and project of a change */
function toAuditLogActor(
  ctx: AuthorizationContext,
  { orgId, projectId }: Pick<AuditLogParams, "orgId" | "projectId">,
): PrincipalActor {
  const { principal } = ctx;
  switch (principal.kind) {
    case "user":
      return {
        kind: principal.kind,
        userId: principal.user.id,
        orgId,
        projectId,
        supportAccess: hasSupportAccess(principal.organizations, orgId),
        roleIds: roleIdsFor(ctx, orgId, projectId),
      };
    case "ephemeral":
      return {
        kind: principal.kind,
        userId: principal.userId,
        orgId,
        projectId,
        supportAccess: hasSupportAccess(principal.organizations, orgId),
        roleIds: roleIdsFor(ctx, orgId, projectId),
      };
    case "apiKey":
      return {
        kind: principal.kind,
        apiKeyId: principal.apiKeyId,
        orgId,
        projectId,
        roleIds: roleIdsFor(ctx, orgId, projectId),
      };
    case "admin":
      return {
        kind: principal.kind,
        apiKeyId: adminApiKeyId,
        orgId,
        projectId,
      };
    default: {
      const exhaustiveCheck: never = principal;
      throw new Error(`unknown principal: ${String(exhaustiveCheck)}`);
    }
  }
}

/** hasSupportAccess reports whether orgId is reached through a support access grant */
function hasSupportAccess(
  organizations: { orgId: string; supportAccess: boolean }[],
  orgId: string,
): boolean {
  return organizations.some((org) => org.orgId === orgId && org.supportAccess);
}

/** roleIdsFor lists, per policy set of ctx, the roles that govern orgId or projectId */
function roleIdsFor(
  { policies }: AuthorizationContext,
  orgId: string,
  projectId: string | undefined,
): RoleIds {
  const tenant = OrganizationId(orgId);
  const resources = scopeResources(tenant, projectId);
  return policies.map((set) => [
    ...new Set(
      resources.flatMap((resource) =>
        rolesFor({ policies: [set] }, tenant, resource),
      ),
    ),
  ]);
}

/** scopeResources is the org, and the project when there is one, a change is scoped to */
function scopeResources(
  tenant: OrganizationId,
  projectId: string | undefined,
): ResourceId[] {
  if (!projectId) return [tenant];
  return [tenant, ProjectId(projectId)];
}

/** writeAuditLog persists and stages one audit record as the actor the log names */
async function writeAuditLog(log: AuditLog, prisma?: AuditLogClient) {
  // Audit log records are an enterprise feature, so they are only persisted
  // when the instance is licensed for them. logAuditEvent below is deliberately
  // NOT gated: it is operator telemetry rather than the audited record itself
  // (ids only, no before/after diff), it is the sole actor trail for mutations
  // that have no parallel logger call of their own, and the actor logging added
  // alongside it elsewhere — batch actions, trace deletion — is ungated too.
  const persistRecord = isAuditLogEnabled();
  // Persisted records are also staged for ClickHouse. The worker relay that
  // drains the staging table runs under the same license condition.
  const stageRecord = env.LANGFUSE_AUDIT_LOG_STAGING_ENABLED === "true";

  const db = prisma ?? _prisma;
  // Defer JSON.stringify(before/after) until we know the record will be
  // persisted — a full prompt or observation object is non-trivial to
  // serialise, and unlicensed self-hosted instances call auditLog() on every
  // mutation only to discard it at the persistRecord gate below.
  const makeShared = () => ({
    resourceType: log.resourceType,
    resourceId: log.resourceId,
    action: log.action,
    before: log.before ? JSON.stringify(log.before) : undefined,
    after: log.after ? JSON.stringify(log.after) : undefined,
  });

  if ("apiKeyId" in log) {
    // Sequential find + create, not $transaction. Interactive transactions
    // use a 5s timeout and hold a pooled connection across both awaits, so
    // an event-loop stall can 500 public API writes that only need an audit log.
    const apiKey = await db.apiKey.findUnique({
      where: { id: log.apiKeyId },
      select: {
        isInAppAgentKey: true,
        createdByUserId: true,
        publicKey: true,
        // The staged event names the user an in-app agent key acts for.
        createdByUser: stageRecord
          ? { select: { name: true, email: true } }
          : false,
      },
    });

    const userId =
      apiKey?.isInAppAgentKey === true
        ? (apiKey.createdByUserId ?? undefined)
        : undefined;

    // Actor telemetry is ungated — see top-of-function comment.
    logAuditEvent(log, {
      type: AuditLogRecordType.API_KEY,
      orgId: log.orgId,
      projectId: log.projectId,
      userId,
      apiKeyId: log.apiKeyId,
      publicKey: apiKey?.publicKey,
    });

    if (!persistRecord) return;

    const record = await db.auditLog.create({
      data: {
        apiKeyId: log.apiKeyId,
        userId,
        orgId: log.orgId,
        projectId: log.projectId,
        type: AuditLogRecordType.API_KEY,
        ...makeShared(),
      },
      select: STAGED_RECORD_SELECT,
    });

    if (stageRecord) {
      await stageChangeEvent(
        log,
        record,
        { orgId: log.orgId, projectId: log.projectId },
        toApiKeyActor(
          log.apiKeyId,
          userId,
          userId ? apiKey?.createdByUser : undefined,
        ),
        db,
      );
    }

    return;
  }

  if ("session" in log) {
    const access = sessionAccess(
      log.session,
      log.session.orgId,
      log.session.projectId,
    );
    // Actor telemetry is ungated — see top-of-function comment.
    logAuditEvent(log, {
      type: AuditLogRecordType.USER,
      orgId: log.session.orgId,
      projectId: log.session.projectId,
      userId: log.session.user.id,
    });

    if (!persistRecord) return;

    const record = await db.auditLog.create({
      data: {
        userId: log.session.user.id,
        orgId: log.session.orgId,
        userOrgRole: access.orgRole,
        projectId: log.session.projectId,
        userProjectRole: access.projectRole,
        type: AuditLogRecordType.USER,
        ...makeShared(),
      },
      select: STAGED_RECORD_SELECT,
    });

    if (stageRecord) {
      await stageChangeEvent(
        log,
        record,
        { orgId: log.session.orgId, projectId: log.session.projectId },
        userActor(log.session.user, access),
        db,
      );
    }

    return;
  }

  if ("userId" in log) {
    const access = userAccess(log);
    // Actor telemetry is ungated — see top-of-function comment.
    logAuditEvent(log, {
      type: AuditLogRecordType.USER,
      orgId: log.orgId,
      projectId: log.projectId,
      userId: log.userId,
    });

    if (!persistRecord) return;

    const record = await db.auditLog.create({
      data: {
        userId: log.userId,
        orgId: log.orgId,
        userOrgRole: access.orgRole,
        projectId: log.projectId,
        userProjectRole: access.projectRole,
        type: AuditLogRecordType.USER,
        ...makeShared(),
      },
      select: STAGED_RECORD_SELECT,
    });

    if (stageRecord) {
      await stageChangeEvent(
        log,
        record,
        { orgId: log.orgId, projectId: log.projectId },
        userActor({ id: log.userId }, access),
        db,
      );
    }

    return;
  }
}

/** toUserActor names the session's user as actor, with the roles they hold on orgId and projectId. */
export function toUserActor(
  session: UserSession,
  orgId: string,
  projectId?: string,
): StagedAuditLogActor {
  return userActor(session.user, sessionAccess(session, orgId, projectId));
}

/** sessionAccess lists the session's roles on orgId and projectId, and whether the user reaches orgId through a ConductorOne support access grant. */
function sessionAccess(
  session: UserSession,
  orgId: string,
  projectId?: string,
): UserAccess {
  const tenant = OrganizationId(orgId);
  return {
    orgRole: joinRoles(rolesFor(session, tenant, tenant)),
    projectRole: projectId
      ? joinRoles(rolesFor(session, tenant, ProjectId(projectId)))
      : undefined,
    supportAccess: session.user.organizations.some(
      (org) => org.id === orgId && org.supportAccess === true,
    ),
  };
}

/** userAccess is the roles, and any support access grant, a user actor records */
function userAccess(
  actor: Extract<AuditLogActor, { userId: string }>,
): UserAccess {
  if ("kind" in actor) {
    const roles = formatRoleIds(actor.roleIds);
    if (actor.projectId) {
      return { projectRole: roles, supportAccess: actor.supportAccess };
    }
    return { orgRole: roles, supportAccess: actor.supportAccess };
  }
  return {
    orgRole: actor.orgRole && SystemRoleId(actor.orgRole),
    projectRole: actor.projectRole && SystemRoleId(actor.projectRole),
  };
}

/** formatRoleIds joins each policy set's roles with "," and the sets with a space */
function formatRoleIds(roleIds: RoleIds): string | undefined {
  return roleIds.map((set) => [...set].sort().join(",")).join(" ") || undefined;
}

/** joinRoles records role ids as one sorted, comma-separated value, or none. */
function joinRoles(roleIds: string[]): string | undefined {
  return [...roleIds].sort().join(",") || undefined;
}

/** userActor names user as actor with the given access. */
function userActor(
  user: { id: string; name?: string | null; email?: string | null },
  access: UserAccess,
): StagedAuditLogActor {
  const systemActor = getSystemAuditLogActorForUserId(user.id);
  if (systemActor) return systemActor;
  return {
    type: "USER",
    userId: user.id,
    name: user.name ?? undefined,
    email: user.email ?? undefined,
    orgRole: access.orgRole,
    projectRole: access.projectRole,
    supportAccess: access.supportAccess || undefined,
  };
}

/** `creator` is the user an in-app agent key acts for. */
export function toApiKeyActor(
  apiKeyId: string,
  userId: string | undefined,
  creator: { name?: string | null; email?: string | null } | null | undefined,
): StagedAuditLogActor {
  const systemActor = getSystemAuditLogActorForApiKeyId(apiKeyId);
  if (systemActor) return systemActor;
  return {
    type: "API_KEY",
    apiKeyId,
    userId,
    name: creator?.name ?? undefined,
    email: creator?.email ?? undefined,
  };
}

/**
 * Stages the change event of a Postgres `audit_logs` row for the ClickHouse
 * `audit_logs` table, under the id `deriveAuditLogEventId` gives that row.
 * The Postgres row stays the source of truth, so a failure here is logged and
 * counted and never fails the caller. Given a transaction client, it stages
 * on that transaction.
 */
async function stageChangeEvent(
  log: AuditLog,
  record: { id: string; createdAt: Date },
  scope: { orgId: string; projectId?: string },
  actor: StagedAuditLogActor,
  db: typeof _prisma | Prisma.TransactionClient,
) {
  try {
    const event: StageAuditLogEventInput = {
      id: deriveAuditLogEventId(record.id, record.createdAt),
      timestamp: record.createdAt,
      kind: "change",
      orgId: scope.orgId,
      projectId: scope.projectId,
      actor,
      resourceType: log.resourceType,
      resourceId: log.resourceId,
      resourceRefs: getAuditLogResourceRefs(log),
      action: log.action,
      // Staging serializes these itself. Falsy values are dropped, as in the
      // Postgres row.
      before: log.before || undefined,
      after: log.after || undefined,
      request: log.request,
    };
    // Only the base client has $transaction.
    if ("$transaction" in db) {
      await stageAuditLogEvents([event], db);
    } else {
      await stageInSavepoint(event, db);
    }
  } catch (error) {
    recordIncrement("langfuse.audit_log.staging_write_failed");
    logger.error("Failed to stage audit log event", {
      error,
      resourceType: log.resourceType,
      resourceId: log.resourceId,
      action: log.action,
      orgId: scope.orgId,
    });
  }
}

/**
 * Stages the event on the caller's transaction, so it commits or rolls back
 * with the audited mutation and holds no second connection. A failed insert
 * aborts a Postgres transaction, so the insert runs behind a savepoint that a
 * failure rolls back to, which leaves the caller's transaction usable. Calls
 * on one transaction must not overlap, because they share the savepoint name.
 */
async function stageInSavepoint(
  event: StageAuditLogEventInput,
  tx: Prisma.TransactionClient,
) {
  await tx.$executeRaw`SAVEPOINT audit_log_staging`;
  try {
    await stageAuditLogEvents([event], tx);
  } catch (error) {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT audit_log_staging`;
    throw error;
  }
  await tx.$executeRaw`RELEASE SAVEPOINT audit_log_staging`;
}

/** UserSession is the part of a signed-in session an audit log names its actor from. */
type UserSession = Pick<Session, "policies"> & {
  user: Pick<
    NonNullable<Session["user"]>,
    "id" | "name" | "email" | "organizations"
  >;
};

/** AuditLogClient is the client or transaction an audit record is written through */
type AuditLogClient = typeof _prisma | Prisma.TransactionClient;

/** ContextAuditLogArgs records a change as the caller an authorization context names */
type ContextAuditLogArgs = [
  ctx: AuthorizationContext & Partial<PrismaContext>,
  log: AuditLogParams,
  prisma?: AuditLogClient,
];

/** AuditLogArgs are auditLog's arguments: a context and its change, or a change naming its actor */
type AuditLogArgs =
  | ContextAuditLogArgs
  | [log: AuditLog, prisma?: AuditLogClient];

/** PrincipalActor is the principal an authorization context names in the org and project of a change */
type PrincipalActor = { orgId: string; projectId?: string } & (
  | {
      kind: "user" | "ephemeral";
      userId: string;
      supportAccess: boolean;
      roleIds: RoleIds;
    }
  | { kind: "apiKey"; apiKeyId: string; roleIds: RoleIds }
  | { kind: "admin"; apiKeyId: string }
);

/** RoleIds are an actor's roles on a change's org and project, one list per policy set */
type RoleIds = Policy["roleId"][][];

/** UserAccess is the roles a user holds on an org and project, and whether they act through a support access grant. */
type UserAccess = {
  orgRole?: string;
  projectRole?: string;
  supportAccess?: boolean;
};
