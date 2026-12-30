import { randomUUID } from "crypto";
import { deleteSessionViewsWithoutProjectAccess } from "@/src/features/sessions/server/fns/deleteSessionViewsWithoutProjectAccess";
import {
  ForbiddenError,
  InternalServerError,
  LangfuseConflictError,
} from "@langfuse/shared";
import type { Prisma, PrismaClient } from "@langfuse/shared/src/db";
import {
  clearModelCacheForProject,
  DefaultEvalModelService,
  invalidateCachedOrgApiKeys,
  invalidateCachedProjectApiKeys,
  ProjectDeleteQueue,
  QueueJobs,
} from "@langfuse/shared/src/server";
import { deleteProjectMemberships } from "@langfuse/shared/memberships";
import { OrganizationId, ProjectId } from "@langfuse/shared/rbac";
import {
  revokeGroupRoles,
  transferApiKeyRoles,
} from "@langfuse/shared/rbac/server";
import { reconcileTopicsConnectionsForProject } from "@langfuse/shared/topics/server";
import { GATEWAY_INGESTION_PROJECT_TRANSFER_MESSAGE } from "@/src/features/ai-gateway/fns/gatewayIngestionModePolicy";
import { GatewayConfigService } from "@/src/features/ai-gateway/server/config/gatewayConfigService";
import { invalidateGatewayResolveCacheForOrganization } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import {
  auditLog,
  type AuditLogActor,
} from "@/src/features/audit-logs/auditLog";
import { deleteApiKeys } from "@/src/features/apiKeys/server/fns/deleteApiKeys";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { withPrisma } from "@/src/features/context/withPrisma";
import { withTransaction } from "@/src/features/context/withTransaction";
import { emitChbProjectEvent } from "@/src/ee/features/billing/server/chb/chbProjectEvents";

/** projectOrganization loads the id and name of a project's organization */
const projectOrganization = {
  organization: { select: { id: true, name: true } },
} satisfies Prisma.ProjectInclude;

type UpdateProjectParams = {
  organizationId: string;
  projectId: string;
  data: Prisma.ProjectUpdateInput;
  actor: AuditLogActor;
};

type DeleteProjectParams = {
  organizationId: string;
  projectId: string;
  actor: AuditLogActor;
  /** context is the caller the project's deleted api keys are audited as */
  context: AuthorizationContext;
  /** Whether the actor holds `gateway:manage`, required to delete the gateway's ingestion project. */
  canManageGateway: boolean;
};

type TransferProjectParams = {
  /** The organization the project belongs to before the transfer. */
  organizationId: string;
  targetOrganizationId: string;
  projectId: string;
  actor: AuditLogActor;
};

export class ProjectService {
  constructor(private readonly prisma: PrismaClient) {}

  /**
   * update locks the project, then writes the row and an audit log of the row
   * it replaced. Callers must check `project:update`.
   */
  async update(params: UpdateProjectParams) {
    const { organizationId, projectId, data } = params;
    return this.prisma.$transaction(async (tx) => {
      // Hold the row until this update commits so the before snapshot is the
      // state this write replaces, not a row a concurrent update already changed.
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId} AND org_id = ${organizationId} FOR UPDATE`;
      const where = { id: projectId, orgId: organizationId };
      const before = await tx.project.findFirst({
        where,
        include: projectOrganization,
      });
      const after = await tx.project.update({
        where,
        data,
        include: projectOrganization,
      });
      await auditLog(
        {
          ...params.actor,
          resourceType: "project",
          resourceId: projectId,
          action: "update",
          before,
          after,
        },
        tx,
      );
      return after;
    });
  }

  /**
   * delete soft-deletes a project and queues its hard delete. If the project
   * is the AI Gateway's ingestion project, it also turns the gateway off.
   * Callers must check `project:delete`.
   */
  async delete(params: DeleteProjectParams) {
    const project = await this.softDeleteAndUnlinkGateway(params);
    await auditLog({
      ...params.actor,
      resourceType: "project",
      resourceId: params.projectId,
      before: project,
      action: "delete",
    });
    // Refresh org-scoped keys' baked projectIds now that a project is gone.
    await invalidateCachedOrgApiKeys(params.organizationId);
    // Soft-delete is the billing-relevant moment: the customer stops being
    // billable now, not when the async hard-delete worker finishes.
    emitChbProjectEvent({
      type: "LANGFUSE_PROJECT_DELETED",
      orgId: params.organizationId,
      projectId: params.projectId,
    });
    await this.queueHardDelete(params);
  }

  /**
   * transfer moves a project into another organization. Transferring the source
   * organization's AI Gateway default ingestion project is rejected with a
   * conflict error so gateway tracing is not silently disabled. The project
   * keeps its data and API keys, loses its memberships and user role
   * assignments, and rebinds its default eval model and topics connections to
   * the destination organization. Callers must check `projects:transfer_org` in
   * both organizations.
   */
  async transfer(params: TransferProjectParams) {
    const { organizationId, targetOrganizationId, projectId } = params;

    await this.prisma.$transaction(async (tx) => {
      if (
        await new GatewayConfigService(tx).isDefaultIngestionProject({
          organizationId,
          projectId,
        })
      ) {
        throw new LangfuseConflictError(
          GATEWAY_INGESTION_PROJECT_TRANSFER_MESSAGE,
        );
      }
      await tx.project.update({
        where: { id: projectId, orgId: organizationId },
        data: { orgId: targetOrganizationId },
      });
      // Limits set by the source organization end with its ownership. Limits
      // set in the project move with it.
      await tx.ingestionLimit.deleteMany({
        where: { projectId, enforcedByOrg: true },
      });
      await tx.ingestionLimit.updateMany({
        where: { projectId },
        data: { orgId: targetOrganizationId },
      });
      await deleteProjectMemberships(tx, { projectId });
      await revokeGroupRoles(tx, { ownerId: ProjectId(projectId) });
      await transferApiKeyRoles(tx, {
        ownerId: ProjectId(projectId),
        newTenantId: OrganizationId(targetOrganizationId),
      });
      const viewOwners = await tx.sessionView.findMany({
        where: { projectId, createdBy: { not: null } },
        distinct: ["createdBy"],
        select: { createdBy: true },
      });
      for (const { createdBy } of viewOwners) {
        if (createdBy === null) continue;
        await deleteSessionViewsWithoutProjectAccess(tx, {
          userId: createdBy,
          orgId: targetOrganizationId,
          projectId,
        });
      }
    });

    await auditLog({
      ...params.actor,
      resourceType: "project",
      resourceId: projectId,
      action: "transfer",
      before: { orgId: organizationId },
      after: { orgId: targetOrganizationId },
    });

    // API keys need to be deleted from cache. Otherwise, they will still be valid.
    // It has to be called after the db is done to prevent new API keys from being cached.
    await invalidateCachedProjectApiKeys(projectId);

    // Both orgs' org-scoped keys bake a projectId set that just changed.
    await invalidateCachedOrgApiKeys(organizationId);
    await invalidateCachedOrgApiKeys(targetOrganizationId);

    // A transfer is a delete for the source org and a create for the
    // destination one. CHB's registry is keyed by (organizationId,
    // projectId), so emitting only one side leaves the source org billed for
    // usage it no longer owns, or the destination org unmetered. Each emit
    // no-ops unless that org is CHB-billed, so a Stripe-to-Stripe transfer
    // sends nothing.
    emitChbProjectEvent({
      type: "LANGFUSE_PROJECT_DELETED",
      orgId: organizationId,
      projectId,
    });
    emitChbProjectEvent({
      type: "LANGFUSE_PROJECT_CREATED",
      orgId: targetOrganizationId,
      projectId,
    });

    await Promise.all([
      DefaultEvalModelService.reconcileConnectionForProject(projectId),
      reconcileTopicsConnectionsForProject(projectId),
      // Cached model matches may hold the source organization's definitions.
      clearModelCacheForProject(projectId),
    ]);
  }

  private async softDeleteAndUnlinkGateway(params: DeleteProjectParams) {
    const { project, clearedGateway } = await withTransaction(
      withPrisma(params.context, this.prisma),
      async (txCtx, tx) => {
        const clearedGateway = await new GatewayConfigService(
          tx,
        ).clearIngestionProject(params);
        // Decided on the cleared row, so a project selected as the ingestion
        // project while this delete runs still requires the permission.
        if (clearedGateway && !params.canManageGateway) {
          throw new ForbiddenError(
            "Deleting the AI Gateway ingestion project requires the gateway:manage permission.",
          );
        }
        await deleteApiKeys({
          ctx: txCtx,
          input: {
            projectId: params.projectId,
          },
        });
        const project = await tx.project.update({
          where: { id: params.projectId, orgId: params.organizationId },
          data: { deletedAt: new Date() },
        });
        return { project, clearedGateway };
      },
    );
    if (clearedGateway) {
      await invalidateGatewayResolveCacheForOrganization(params.organizationId);
    }
    return project;
  }

  private async queueHardDelete(params: DeleteProjectParams) {
    const projectDeleteQueue = ProjectDeleteQueue.getInstance();
    if (!projectDeleteQueue) {
      throw new InternalServerError(
        "ProjectDeleteQueue is not available. Please try again later.",
      );
    }
    await projectDeleteQueue.add(QueueJobs.ProjectDelete, {
      timestamp: new Date(),
      id: randomUUID(),
      payload: { projectId: params.projectId, orgId: params.organizationId },
      name: QueueJobs.ProjectDelete,
    });
  }
}
