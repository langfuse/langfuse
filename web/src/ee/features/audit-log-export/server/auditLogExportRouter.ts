import { z } from "zod";
import { randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import {
  AUDIT_LOG_EXPORT_ENTITLEMENTS,
  BlobStorageIntegrationFileType,
} from "@langfuse/shared";
import { decrypt } from "@langfuse/shared/encryption";
import {
  logger,
  BlobStorageIntegrationProcessingQueue,
  QueueJobs,
} from "@langfuse/shared/src/server";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
  protectedOrganizationProcedureWithoutTracing,
  type OrgAuthedContext,
} from "@/src/server/api/trpc";
import { getAuditRequestContext } from "@/src/features/audit-logs/server/getAuditRequestContext";
import { throwIfNoEntitlements } from "@/src/features/entitlements/server/hasEntitlement";
import { throwIfNoOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import {
  deleteBlobStorageIntegration,
  upsertBlobStorageIntegration,
} from "@/src/features/blobstorage-integration/service";
import { runBlobStorageTestUpload } from "@/src/features/blobstorage-integration/testUpload";
import {
  auditBlobStorageAction,
  toBlobStorageConfigResponse,
  recordRunNowFailure,
  recordValidationFailure,
  withDecryptedSecret,
} from "@/src/features/blobstorage-integration/routerOutcomes";
import {
  canPlanUseStorageRoleAuth,
  getSessionPlanForOrg,
  getStorageRoleAuthAvailability,
} from "@/src/ee/features/storage-role-auth/server/storageRoleAuthEntitlement";
import { auditLogExportFormSchemaBase } from "@/src/ee/features/audit-log-export/types";
import {
  validateAzureContainerName,
  validateRoleAuth,
} from "@/src/features/blobstorage-integration/validation";

const orgInput = z.object({ orgId: z.string() });

// Reading and deleting stay open without the entitlements, so an organization
// that lost them can see why its export stopped and remove the credentials.
const assertAuditLogExportAccess = ({
  session,
  orgId,
  requireEntitlements = true,
}: {
  session: OrgAuthedContext["session"];
  orgId: string;
  requireEntitlements?: boolean;
}) => {
  throwIfNoOrganizationAccess({
    session,
    organizationId: orgId,
    scope: "orgAuditLogExport:CRUD",
  });
  if (!requireEntitlements) return;
  throwIfNoEntitlements({
    entitlements: AUDIT_LOG_EXPORT_ENTITLEMENTS,
    orgId,
    sessionUser: session.user,
  });
};

export const auditLogExportRouter = createTRPCRouter({
  get: protectedOrganizationProcedure
    .input(orgInput)
    .query(async ({ input, ctx }) => {
      assertAuditLogExportAccess({
        session: ctx.session,
        orgId: input.orgId,
        requireEntitlements: false,
      });
      const row = await ctx.prisma.blobStorageIntegration.findUnique({
        where: { orgId: input.orgId },
      });
      return {
        config: row ? toBlobStorageConfigResponse(row) : null,
        ...getStorageRoleAuthAvailability(
          getSessionPlanForOrg({
            sessionUser: ctx.session.user,
            orgId: input.orgId,
          }),
        ),
      };
    }),

  // Untraced: the response is the decrypted external ID.
  getExternalId: protectedOrganizationProcedureWithoutTracing
    .input(orgInput)
    .query(async ({ input, ctx }) => {
      assertAuditLogExportAccess({
        session: ctx.session,
        orgId: input.orgId,
      });
      const row = await ctx.prisma.blobStorageIntegration.findUnique({
        where: { orgId: input.orgId },
        select: { externalId: true },
      });
      return row?.externalId ? decrypt(row.externalId) : null;
    }),

  update: protectedOrganizationProcedure
    .input(
      auditLogExportFormSchemaBase
        .extend({
          orgId: z.string(),
          // Drop the base default so an omitted value preserves the persisted
          // fileType instead of rewriting it.
          fileType: z.enum(BlobStorageIntegrationFileType).optional(),
        })
        .superRefine(validateAzureContainerName)
        .superRefine(validateRoleAuth),
    )
    .mutation(async ({ input, ctx }) => {
      assertAuditLogExportAccess({
        session: ctx.session,
        orgId: input.orgId,
      });
      const { orgId, ...rest } = input;
      const saved = await upsertBlobStorageIntegration({
        prisma: ctx.prisma,
        owner: { scope: "ORGANIZATION", orgId },
        canUseRoleAuth: canPlanUseStorageRoleAuth(
          getSessionPlanForOrg({ sessionUser: ctx.session.user, orgId }),
        ),
        audit: {
          actor: { session: ctx.session },
          request: getAuditRequestContext(ctx.headers),
        },
        data: {
          type: rest.type,
          bucketName: rest.bucketName,
          endpoint: rest.endpoint || null,
          region: rest.region,
          authType: rest.authType,
          accessKeyId: rest.accessKeyId ?? null,
          secretAccessKey: rest.secretAccessKey ?? null,
          roleArn: rest.roleArn ?? null,
          prefix: rest.prefix ?? "",
          exportFrequency: rest.exportFrequency,
          enabled: rest.enabled,
          forcePathStyle: rest.forcePathStyle,
          fileType: rest.fileType,
          exportMode: rest.exportMode,
          exportStartDate: rest.exportStartDate ?? null,
          exportFieldGroups: rest.exportFieldGroups,
          compressed: rest.compressed,
        },
      });
      return toBlobStorageConfigResponse(saved);
    }),

  delete: protectedOrganizationProcedure
    .input(orgInput)
    .mutation(async ({ input, ctx }) => {
      assertAuditLogExportAccess({
        session: ctx.session,
        orgId: input.orgId,
        requireEntitlements: false,
      });
      const deleted = await deleteBlobStorageIntegration({
        prisma: ctx.prisma,
        owner: { scope: "ORGANIZATION", orgId: input.orgId },
        audit: {
          actor: { session: ctx.session },
          request: getAuditRequestContext(ctx.headers),
        },
      });
      if (!deleted) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Audit log export not found for this organization",
        });
      }
    }),

  runNow: protectedOrganizationProcedure
    .input(orgInput)
    .mutation(async ({ input, ctx }) => {
      assertAuditLogExportAccess({
        session: ctx.session,
        orgId: input.orgId,
      });
      // Failures before the row is loaded are recorded against the
      // organization.
      const audit = {
        session: ctx.session,
        resourceId: input.orgId,
        request: getAuditRequestContext(ctx.headers),
        label: "audit log export",
      };
      try {
        const integration = await ctx.prisma.blobStorageIntegration.findUnique({
          where: { orgId: input.orgId },
        });
        if (!integration) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Audit log export not found for this organization",
          });
        }
        audit.resourceId = integration.id;
        if (!integration.enabled) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Audit log export is disabled",
          });
        }

        const queue = BlobStorageIntegrationProcessingQueue.getInstance();
        if (!queue) {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "BlobStorageIntegrationProcessingQueue not initialized",
          });
        }

        const jobId = `org-${input.orgId}-manual-${new Date().toISOString()}`;
        await queue.add(
          QueueJobs.BlobStorageIntegrationOrgProcessingJob,
          {
            id: randomUUID(),
            name: QueueJobs.BlobStorageIntegrationOrgProcessingJob,
            timestamp: new Date(),
            payload: { orgId: input.orgId },
          },
          { jobId },
        );

        logger.info(
          `Manual audit log export job queued for organization ${input.orgId}`,
        );

        await auditBlobStorageAction({
          ...audit,
          action: "runNow",
          after: { outcome: "success", jobId },
        });

        return { success: true, jobId };
      } catch (e) {
        throw await recordRunNowFailure(e, audit);
      }
    }),

  validate: protectedOrganizationProcedure
    .input(orgInput)
    .mutation(async ({ input, ctx }) => {
      assertAuditLogExportAccess({
        session: ctx.session,
        orgId: input.orgId,
      });
      const audit = {
        session: ctx.session,
        resourceId: input.orgId,
        request: getAuditRequestContext(ctx.headers),
        label: "audit log export",
        subject: `organization ${input.orgId}`,
      };
      try {
        const integration = await ctx.prisma.blobStorageIntegration.findUnique({
          where: { orgId: input.orgId },
        });
        if (!integration) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message:
              "Audit log export not found for this organization. Please save your configuration first.",
          });
        }
        audit.resourceId = integration.id;

        const result = await runBlobStorageTestUpload({
          orgId: input.orgId,
          config: withDecryptedSecret(integration),
          stored: integration,
        });
        if (result.outcome !== "success") {
          throw result.error;
        }
        const { testFileName, signedUrl } = result;

        logger.info(
          `Audit log export validation successful for organization ${input.orgId}`,
        );

        await auditBlobStorageAction({
          ...audit,
          action: "validate",
          after: { outcome: "success", testFileName },
        });

        return {
          success: true,
          message: "Validation successful! Test file uploaded.",
          testFileName,
          signedUrl,
        };
      } catch (e) {
        throw await recordValidationFailure(e, audit);
      }
    }),
});
