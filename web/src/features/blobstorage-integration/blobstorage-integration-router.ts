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
import { upsertBlobStorageIntegration } from "@/src/features/blobstorage-integration/service";
import { resolveExportSource } from "@/src/features/analytics-integrations/server/exportSource";
import { toBlobStorageIntegrationAuditSnapshot } from "@/src/features/analytics-integrations/server/auditSnapshot";
import { TRPCError } from "@trpc/server";
import { type Session } from "next-auth";
import { env } from "@/src/env.mjs";
import {
  logger,
  BlobStorageIntegrationProcessingQueue,
  QueueJobs,
  StorageServiceFactory,
  storageKeys,
  blobStorageEndpointConnectionValidationOptions,
  validateBlobStorageBucketHost,
  validateBlobStorageEndpoint,
  assertGcsBlobStorageBucketAllowed,
} from "@langfuse/shared/src/server";
import { CrossAccountRoleError } from "@langfuse/shared/src/server/ee/customerRoleAuth/customerRoleCredentials";
import { createBlobStorageRoleCredentials } from "@langfuse/shared/src/server/ee/storageRoleAuth/blobStorageRoleCredentials";
import { getCrossAccountRoleArn } from "@langfuse/shared/src/server/ee/storageRoleAuth/storageRoleCredentials";
import { canSessionUseStorageRoleAuth } from "@/src/ee/features/storage-role-auth/server/storageRoleAuthEntitlement";
import { randomUUID } from "crypto";
import { decrypt } from "@langfuse/shared/encryption";
import {
  AnalyticsIntegrationExportSource,
  BlobStorageIntegrationType,
  BlobStorageIntegrationFileType,
  ForbiddenError,
  InvalidRequestError,
  StorageIntegrationAuthType,
} from "@langfuse/shared";

const getAuditLogErrorType = (error: unknown) => {
  if (error instanceof TRPCError) {
    return error.code;
  }
  if (error instanceof Error) {
    return error.name;
  }
  return "UnknownError";
};

const formatRootCause = (err: Error): string => {
  // SDK errors (e.g. S3, GCS) carry a descriptive name like
  // "SignatureDoesNotMatch" while .message is often generic ("Invalid argument.").
  const name = err.name && err.name !== "Error" ? err.name : "";
  if (name && err.message) return `${name}: ${err.message}`;
  return name || err.message;
};

const getErrorMessage = (error: unknown, fallback: string): string => {
  if (!(error instanceof Error)) return fallback;
  // Walk the full cause chain to find the deepest (most specific) error.
  // StorageService wraps SDK errors in multiple layers of handleStorageError.
  let deepest: Error = error;
  while (deepest.cause instanceof Error) {
    deepest = deepest.cause;
  }
  if (deepest !== error) {
    const rootCause = formatRootCause(deepest);
    if (rootCause) return `${error.message}: ${rootCause}`.slice(0, 500);
  }
  return error.message;
};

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
        // Never return the (encrypted) secret; only whether one is stored, so the
        // form can tell a keyless GCS integration from one with a key.
        let config = null;
        if (row) {
          const { secretAccessKey, externalId, ...rest } = row;
          config = {
            ...rest,
            hasSecretAccessKey: Boolean(secretAccessKey),
            // The external ID itself is only returned by getExternalId, on demand.
            hasExternalId: Boolean(externalId),
          };
        }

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
          existingIntegration,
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

        await auditLog({
          session: ctx.session,
          action: "runNow",
          resourceType: "blobStorageIntegration",
          resourceId: input.projectId,
          after: {
            outcome: "success",
            jobId,
          },
        }).catch((auditLogError) => {
          logger.error(
            `Failed to create audit log for blob storage integration run`,
            auditLogError,
          );
        });

        return { success: true, jobId };
      } catch (e) {
        logger.error(`Failed to trigger blob storage integration run`, e);
        await auditLog({
          session: ctx.session,
          action: "runNow",
          resourceType: "blobStorageIntegration",
          resourceId: input.projectId,
          after: {
            outcome: "failure",
            error: getAuditLogErrorType(e),
          },
        }).catch((auditLogError) => {
          logger.error(
            `Failed to create audit log for blob storage integration run`,
            auditLogError,
          );
        });
        if (e instanceof TRPCError) {
          throw e;
        }
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to trigger blob storage integration run",
        });
      }
    }),

  validate: protectedProjectProcedure
    .input(z.object({ projectId: z.string() }))
    .mutation(async ({ input, ctx }) => {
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

        if (!integration) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message:
              "Blob storage integration not found for this project. Please save your configuration first.",
          });
        }

        // Extract configuration from persisted data
        const {
          type,
          bucketName,
          endpoint,
          region,
          accessKeyId,
          secretAccessKey: encryptedSecretAccessKey,
          prefix,
          forcePathStyle,
        } = integration;

        const secretAccessKey = encryptedSecretAccessKey
          ? decrypt(encryptedSecretAccessKey)
          : undefined;

        if (endpoint) {
          await validateBlobStorageEndpoint(endpoint);
          await validateBlobStorageBucketHost({
            type,
            endpoint,
            bucketName,
            forcePathStyle,
          });
        }
        const isGcs = type === BlobStorageIntegrationType.GOOGLE_CLOUD_STORAGE;
        // GCS: stored secret = customer service account JSON key; none = the
        // deployment's default credentials, which only allowlisted buckets get.
        const gcsServiceAccountKey = isGcs ? secretAccessKey : undefined;
        if (isGcs && !gcsServiceAccountKey) {
          assertGcsBlobStorageBucketAllowed(bucketName);
        }

        const usesRole =
          integration.authType === StorageIntegrationAuthType.ROLE_ARN;
        const keys = isGcs
          ? undefined
          : storageKeys(accessKeyId || undefined, secretAccessKey);

        // Create storage service with provided configuration
        const storageService = StorageServiceFactory.getInstance({
          credentials: usesRole
            ? {
                type: "role",
                provider: createBlobStorageRoleCredentials({
                  ...integration,
                  orgId: integration.project.orgId,
                }),
              }
            : keys,
          bucketName,
          endpoint: endpoint || undefined,
          region: region || undefined,
          forcePathStyle: forcePathStyle || false,
          useAzureBlob: type === BlobStorageIntegrationType.AZURE_BLOB_STORAGE,
          useGoogleCloudStorage: isGcs,
          useOCIObjectStorage: false, // Not supported in blob storage integration
          googleCloudCredentials: gcsServiceAccountKey,
          awsSse: undefined,
          awsSseKmsKeyId: undefined,
          externalEndpoint: undefined,
          connectionValidation:
            blobStorageEndpointConnectionValidationOptions(),
          sendContentMd5: true,
        });

        // Create a test file
        const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
        const testFileName = `${prefix || ""}langfuse-validation-test-${timestamp}.txt`;
        const testContent = `Langfuse blob storage validation test
Project ID: ${input.projectId}
Timestamp: ${new Date().toISOString()}
Configuration: ${type} storage
This file can be safely deleted.`;

        // Upload the test file. Keyless GCS skips the signed URL: V4 signing
        // needs a private key, which ADC identities (e.g. GKE metadata) don't
        // have, and the export itself never signs. A GCS key can sign. IAM
        // role sessions cannot read objects, so a signed URL would not open.
        const testFile = {
          fileName: testFileName,
          fileType: "text/plain",
          data: testContent,
        };
        let signedUrl: string | undefined;
        if ((isGcs && !gcsServiceAccountKey) || usesRole) {
          await storageService.uploadFile(testFile);
        } else {
          ({ signedUrl } = await storageService.uploadWithSignedUrl({
            ...testFile,
            expiresInSeconds: 3600, // 1 hour
          }));
        }

        // Best-effort cleanup, a missing delete permission must not fail validation.
        try {
          await storageService.deleteFiles([testFileName]);
        } catch (deleteError) {
          logger.warn(
            `Failed to delete blob storage validation test file ${testFileName}`,
            deleteError,
          );
        }

        logger.info(
          `Blob storage validation successful for project ${input.projectId}`,
        );

        await auditLog({
          session: ctx.session,
          action: "validate",
          resourceType: "blobStorageIntegration",
          resourceId: input.projectId,
          after: {
            outcome: "success",
            testFileName,
          },
        }).catch((auditLogError) => {
          logger.error(
            `Failed to create audit log for blob storage integration validation`,
            auditLogError,
          );
        });

        return {
          success: true,
          message: "Validation successful! Test file uploaded.",
          testFileName,
          signedUrl,
        };
      } catch (e) {
        const errorMessage = getErrorMessage(
          e,
          "Unknown error occurred during validation",
        );

        logger.error(
          `Blob storage validation failed for project ${input.projectId}: ${errorMessage}`,
          e,
        );

        await auditLog({
          session: ctx.session,
          action: "validate",
          resourceType: "blobStorageIntegration",
          resourceId: input.projectId,
          after: {
            outcome: "failure",
            error: getAuditLogErrorType(e),
          },
        }).catch((auditLogError) => {
          logger.error(
            `Failed to create audit log for blob storage integration validation`,
            auditLogError,
          );
        });

        if (e instanceof TRPCError) {
          throw e;
        }
        if (e instanceof CrossAccountRoleError) {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Langfuse could not reach the storage. Try again later.",
          });
        }

        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Validation failed: ${errorMessage}`,
        });
      }
    }),
});
