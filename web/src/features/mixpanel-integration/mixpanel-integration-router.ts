import { z } from "zod";

import { auditLog } from "@/src/features/audit-logs/auditLog";
import { getAuditRequestContext } from "@/src/features/audit-logs/server/getAuditRequestContext";
import {
  assertPersistedExportSourceAllowed,
  resolveExportSource,
} from "@/src/features/analytics-integrations/server/exportSource";
import { isPrismaRecordNotFoundError } from "@langfuse/shared/src/server";
import { getDisplayCredential } from "@/src/features/analytics-integrations/server/displayCredential";
import {
  MIXPANEL_INTEGRATION_AUDIT_SELECT,
  toMixpanelIntegrationAuditSnapshot,
} from "@/src/features/analytics-integrations/server/auditSnapshot";
import { throwIfNoProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  createTRPCRouter,
  protectedProjectProcedure,
} from "@/src/server/api/trpc";
import { decrypt, encrypt } from "@langfuse/shared/encryption";
import { mixpanelIntegrationFormSchema } from "@/src/features/mixpanel-integration/types";
import { TRPCError } from "@trpc/server";
import { env } from "@/src/env.mjs";
import {
  AnalyticsIntegrationExportSource,
  LangfuseNotFoundError,
  LEGACY_ANALYTICS_EXPORTER_CUTOFF,
} from "@langfuse/shared";

export const mixpanelIntegrationRouter = createTRPCRouter({
  get: protectedProjectProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "integrations:CRUD",
      });
      const writeMode = env.LANGFUSE_MIGRATION_V4_WRITE_MODE;
      try {
        const dbConfig = await ctx.prisma.mixpanelIntegration.findFirst({
          where: {
            projectId: input.projectId,
          },
        });

        if (!dbConfig) {
          return { config: null, writeMode };
        }

        const { encryptedMixpanelProjectToken, exportSource, ...config } =
          dbConfig;

        // Write-only credential: never return the plaintext token (write-only credential).
        return {
          config: {
            ...config,
            exportSource,
            mixpanelProjectTokenDisplay: getDisplayCredential(
              decrypt(encryptedMixpanelProjectToken),
            ),
          },
          writeMode,
        };
      } catch (e) {
        console.error("mixpanel integration get", e);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
        });
      }
    }),

  update: protectedProjectProcedure
    .input(
      mixpanelIntegrationFormSchema.extend({
        projectId: z.string(),
        // Drop the base schema default so an omitted value preserves the
        // persisted source instead of rewriting it to the legacy default.
        exportSource: z.enum(AnalyticsIntegrationExportSource).optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "integrations:CRUD",
      });
      if (!env.ENCRYPTION_KEY) {
        if (env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION) {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Internal server error",
          });
        } else {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "Missing environment variable: `ENCRYPTION_KEY`. Please consult our docs: https://langfuse.com/self-hosting",
          });
        }
      }

      const existingIntegration =
        await ctx.prisma.mixpanelIntegration.findUnique({
          where: { projectId: input.projectId },
          select: {
            ...MIXPANEL_INTEGRATION_AUDIT_SELECT,
            createdAt: true,
            encryptedMixpanelProjectToken: true,
          },
        });

      // Write-only credential: blank/omitted keeps the persisted encrypted
      // value (write-only credential).
      const encryptedMixpanelProjectToken = input.mixpanelProjectToken
        ? encrypt(input.mixpanelProjectToken)
        : existingIntegration?.encryptedMixpanelProjectToken;
      if (!encryptedMixpanelProjectToken) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Mixpanel Project Token is required",
        });
      }
      const createExportSource = await resolveExportSource({
        db: ctx.prisma,
        projectId: input.projectId,
        requestedExportSource: input.exportSource,
        existingIntegration,
        exporterCutoff: LEGACY_ANALYTICS_EXPORTER_CUTOFF,
      });

      const { mixpanelProjectToken: _mixpanelProjectToken, ...config } = input;

      await ctx.prisma.$transaction(async (tx) => {
        const result = await tx.mixpanelIntegration.upsert({
          where: {
            projectId: input.projectId,
          },
          create: {
            projectId: input.projectId,
            mixpanelRegion: config.mixpanelRegion,
            encryptedMixpanelProjectToken,
            enabled: config.enabled,
            exportSource: createExportSource,
          },
          update: {
            encryptedMixpanelProjectToken,
            mixpanelRegion: config.mixpanelRegion,
            enabled: config.enabled,
            // undefined → Prisma omits the column → preserves the persisted
            // value on partial updates.
            exportSource: config.exportSource,
            // A re-enabled integration resumes from its old lastSyncAt; the
            // worker clears the flag once it reaches the live tail. CREATE gets
            // it from the column default.
            ...(config.enabled && !existingIntegration?.enabled
              ? { backfill: true }
              : {}),
            // lastError is deliberately left intact so the last fault stays
            // visible until a successful run clears it.
          },
        });

        assertPersistedExportSourceAllowed({
          existingIntegration,
          result,
          exporterCutoff: LEGACY_ANALYTICS_EXPORTER_CUTOFF,
        });

        await auditLog(
          {
            session: ctx.session,
            action: "update",
            resourceType: "mixpanelIntegration",
            resourceId: input.projectId,
            before: existingIntegration
              ? toMixpanelIntegrationAuditSnapshot(existingIntegration)
              : undefined,
            after: {
              ...toMixpanelIntegrationAuditSnapshot(result),
              request: { projectTokenProvided: !!input.mixpanelProjectToken },
            },
            request: getAuditRequestContext(ctx.headers),
          },
          tx,
        );
      });
    }),
  delete: protectedProjectProcedure
    .input(z.object({ projectId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "integrations:CRUD",
      });
      try {
        await ctx.prisma.$transaction(async (tx) => {
          const deleted = await tx.mixpanelIntegration.delete({
            where: {
              projectId: input.projectId,
            },
          });
          await auditLog(
            {
              session: ctx.session,
              action: "delete",
              resourceType: "mixpanelIntegration",
              resourceId: input.projectId,
              before: toMixpanelIntegrationAuditSnapshot(deleted),
              request: getAuditRequestContext(ctx.headers),
            },
            tx,
          );
        });
      } catch (error) {
        if (isPrismaRecordNotFoundError(error)) {
          throw new LangfuseNotFoundError("Mixpanel integration not found");
        }

        throw error;
      }
    }),
});
