import { z } from "zod";

import { auditLog } from "@/src/features/audit-logs/auditLog";
import { getAuditRequestContext } from "@/src/features/audit-logs/server/getAuditRequestContext";
import { throwIfNoEntitlement } from "@/src/features/entitlements/server/hasEntitlement";
import { throwIfNoProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  createTRPCRouter,
  protectedProjectProcedure,
  protectedProjectProcedureWithoutTracing,
} from "@/src/server/api/trpc";
import { blobStorageIntegrationFormSchemaBase } from "@/src/features/blobstorage-integration/types";
import {
  validateAzureContainerName,
  validateExportFieldGroups,
  validateRoleAuth,
} from "@/src/features/blobstorage-integration/validation";
import {
  upsertBlobStorageIntegration,
  withProjectExportSource,
} from "@/src/features/blobstorage-integration/service";
import { runBlobStorageTestUpload } from "@/src/features/blobstorage-integration/testUpload";
import {
  auditBlobStorageAction,
  toBlobStorageConfigResponse,
  recordRunNowFailure,
  recordValidationFailure,
  withDecryptedSecret,
} from "@/src/features/blobstorage-integration/routerOutcomes";
import { resolveExportSource } from "@/src/features/analytics-integrations/server/exportSource";
import { toBlobStorageIntegrationAuditSnapshot } from "@/src/features/analytics-integrations/server/auditSnapshot";
import { TRPCError } from "@trpc/server";
import { type Session } from "next-auth";
import { env } from "@/src/env.mjs";
import {
  logger,
  BlobStorageIntegrationProcessingQueue,
  QueueJobs,
} from "@langfuse/shared/src/server";
import { getCrossAccountRoleArn } from "@langfuse/shared/src/server/ee/storageRoleAuth/storageRoleCredentials";
import { canSessionUseStorageRoleAuth } from "@/src/ee/features/storage-role-auth/server/storageRoleAuthEntitlement";
import { randomUUID } from "crypto";
import { decrypt } from "@langfuse/shared/encryption";
import {
  AnalyticsIntegrationExportSource,
  BlobStorageIntegrationFileType,
  ForbiddenError,
  InvalidRequestError,
} from "@langfuse/shared";

// Reading and deleting stay open without the entitlement, so an organization
// that lost it can see why its export stopped and remove the credentials.
const assertBlobStorageIntegrationAccess = ({
  session,
  projectId,
  requireEntitlement = true,
}: {
  session: Session;
  projectId: string;
  requireEntitlement?: boolean;
}) => {
  if (!session.user) {
    throw new TRPCError({ code: "UNAUTHORIZED" });
  }
  throwIfNoProjectAccess({
    session,
    projectId,
    scope: "integrations:CRUD",
  });
  if (!requireEntitlement) return;
  throwIfNoEntitlement({
    entitlement: "scheduled-blob-exports",
    projectId,
    sessionUser: session.user,
  });
};

export const blobStorageIntegrationRouter = createTRPCRouter({
  get: protectedProjectProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ input, ctx }) => {
      assertBlobStorageIntegrationAccess({
        session: ctx.session,
        projectId: input.projectId,
        requireEntitlement: false,
      });
      try {
        const row = await ctx.prisma.blobStorageIntegration.findFirst({
          where: {
            projectId: input.projectId,
          },
        });
        const config = row ? toBlobStorageConfigResponse(row) : null;

        const deploymentRoleArn = getCrossAccountRoleArn();
        const planIncludesRoleAuth = canSessionUseStorageRoleAuth({
          sessionUser: ctx.session.user,
          projectId: input.projectId,
        });
        return {
          config,
          writeMode: env.LANGFUSE_MIGRATION_V4_WRITE_MODE,
          // Null when this deployment or the plan does not offer IAM role auth.
          crossAccountRoleArn: planIncludesRoleAuth ? deploymentRoleArn : null,
          // The deployment offers IAM role auth, but the plan does not.
          roleAuthRequiresUpgrade:
            deploymentRoleArn !== null && !planIncludesRoleAuth,
        };
      } catch (e) {
        logger.error(`Failed to get blob storage integration`, e);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to get blob storage integration",
        });
      }
    }),

  // Untraced: the response is the decrypted external ID.
  getExternalId: protectedProjectProcedureWithoutTracing
    .input(z.object({ projectId: z.string() }))
    .query(async ({ input, ctx }) => {
      assertBlobStorageIntegrationAccess({
        session: ctx.session,
        projectId: input.projectId,
      });
      const row = await ctx.prisma.blobStorageIntegration.findUnique({
        where: { projectId: input.projectId },
        select: { externalId: true },
      });
      return row?.externalId ? decrypt(row.externalId) : null;
    }),

  update: protectedProjectProcedure
    .input(
      blobStorageIntegrationFormSchemaBase
        .extend({
          projectId: z.string(),
          // Drop the base schema default so an omitted value preserves the
          // persisted source instead of rewriting it to the legacy default.
          exportSource: z.enum(AnalyticsIntegrationExportSource).optional(),
          // Same for fileType: drop the base default so an omitted value
          // preserves the persisted fileType instead of rewriting it.
          fileType: z.enum(BlobStorageIntegrationFileType).optional(),
        })
        .superRefine(validateAzureContainerName)
        .superRefine(validateExportFieldGroups)
        .superRefine(validateRoleAuth),
    )
    .mutation(async ({ input, ctx }) => {
      try {
        assertBlobStorageIntegrationAccess({
          session: ctx.session,
          projectId: input.projectId,
        });

        const existingIntegration =
          await ctx.prisma.blobStorageIntegration.findUnique({
            where: { projectId: input.projectId },
            select: { createdAt: true, exportSource: true },
          });

        // Validates the requested source and resolves what a CREATE should
        // carry. Shared with the PostHog and Mixpanel routers and the public
        // REST handler, so every write path agrees. See export-source-policy.ts.
        const createExportSource = await resolveExportSource({
          db: ctx.prisma,
          projectId: input.projectId,
          requestedExportSource: input.exportSource,
          existingIntegration:
            existingIntegration && withProjectExportSource(existingIntegration),
        });

        const { projectId, ...rest } = input;

        return await upsertBlobStorageIntegration({
          prisma: ctx.prisma,
          projectId,
          createExportSource,
          canUseRoleAuth: canSessionUseStorageRoleAuth({
            sessionUser: ctx.session.user,
            projectId,
          }),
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
            exportSource: rest.exportSource,
            exportFieldGroups: rest.exportFieldGroups,
            compressed: rest.compressed,
          },
        });
      } catch (e) {
        if (e instanceof TRPCError) {
          throw e;
        }
        if (e instanceof InvalidRequestError) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: e.message,
          });
        }
        if (e instanceof ForbiddenError) {
          throw new TRPCError({ code: "FORBIDDEN", message: e.message });
        }
        logger.error(`Failed to update blob storage integration`, e);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to update blob storage integration",
        });
      }
    }),
  delete: protectedProjectProcedure
    .input(z.object({ projectId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      try {
        assertBlobStorageIntegrationAccess({
          session: ctx.session,
          projectId: input.projectId,
          requireEntitlement: false,
        });
        await ctx.prisma.$transaction(async (tx) => {
          const deleted = await tx.blobStorageIntegration.delete({
            where: {
              projectId: input.projectId,
            },
          });
          await auditLog(
            {
              session: ctx.session,
              action: "delete",
              resourceType: "blobStorageIntegration",
              resourceId: input.projectId,
              before: toBlobStorageIntegrationAuditSnapshot(deleted),
              request: getAuditRequestContext(ctx.headers),
            },
            tx,
          );
        });
      } catch (e) {
        if (e instanceof TRPCError) {
          throw e;
        }
        logger.error(`Failed to delete blob storage integration`, e);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to delete blob storage integration",
        });
      }
    }),

  runNow: protectedProjectProcedure
    .input(z.object({ projectId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const audit = {
        session: ctx.session,
        resourceId: input.projectId,
        request: getAuditRequestContext(ctx.headers),
        label: "blob storage integration",
      };
      try {
        assertBlobStorageIntegrationAccess({
          session: ctx.session,
          projectId: input.projectId,
        });

        // Check if integration exists and is enabled
        const integration = await ctx.prisma.blobStorageIntegration.findUnique({
          where: {
            projectId: input.projectId,
          },
        });

        if (!integration) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Blob storage integration not found for this project",
          });
        }

        if (!integration.enabled) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Blob storage integration is disabled",
          });
        }

        // Get the processing queue
        const blobStorageIntegrationProcessingQueue =
          BlobStorageIntegrationProcessingQueue.getInstance();
        if (!blobStorageIntegrationProcessingQueue) {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "BlobStorageIntegrationProcessingQueue not initialized",
          });
        }

        // Create a unique job ID for manual runs to avoid conflicts
        const jobId = `${input.projectId}-manual-${new Date().toISOString()}`;

        // Enqueue the processing job
        await blobStorageIntegrationProcessingQueue.add(
          QueueJobs.BlobStorageIntegrationProcessingJob,
          {
            id: randomUUID(),
            name: QueueJobs.BlobStorageIntegrationProcessingJob,
            timestamp: new Date(),
            payload: {
              projectId: input.projectId,
            },
          },
          {
            jobId,
          },
        );

        logger.info(
          `Manual blob storage integration job queued for project ${input.projectId}`,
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

  validate: protectedProjectProcedure
    .input(z.object({ projectId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const audit = {
        session: ctx.session,
        resourceId: input.projectId,
        request: getAuditRequestContext(ctx.headers),
        label: "blob storage integration",
        subject: `project ${input.projectId}`,
      };
      try {
        assertBlobStorageIntegrationAccess({
          session: ctx.session,
          projectId: input.projectId,
        });

        // Get persisted configuration
        const integration = await ctx.prisma.blobStorageIntegration.findUnique({
          where: {
            projectId: input.projectId,
          },
          include: { project: { select: { orgId: true } } },
        });

        if (!integration?.project) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message:
              "Blob storage integration not found for this project. Please save your configuration first.",
          });
        }

        const result = await runBlobStorageTestUpload({
          projectId: input.projectId,
          orgId: integration.project.orgId,
          config: withDecryptedSecret(integration),
          stored: integration,
        });
        if (result.outcome !== "success") {
          throw result.error;
        }
        const { testFileName, signedUrl } = result;

        logger.info(
          `Blob storage validation successful for project ${input.projectId}`,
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
