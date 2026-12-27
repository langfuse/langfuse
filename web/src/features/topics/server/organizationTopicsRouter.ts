import { z } from "zod";
import {
  organizationTopicsSettingsSchema,
  topicsModelSettingsSchema,
} from "@langfuse/shared/topics";
import {
  readOrganizationTopicsSettings,
  saveOrganizationTopicsSettings,
} from "@langfuse/shared/topics/server";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { throwIfNoOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
  protectedOrganizationProcedureWithoutTracing,
} from "@/src/server/api/trpc";

const organizationInput = z.object({ orgId: z.string().min(1) });

export const organizationTopicsRouter = createTRPCRouter({
  read: protectedOrganizationProcedure
    .input(organizationInput)
    // Deleted connections leave empty slots that an admin must be able to repair.
    .output(
      organizationTopicsSettingsSchema.extend({
        models: topicsModelSettingsSchema.nullable(),
      }),
    )
    .query(({ ctx, input: { orgId } }) => {
      throwIfNoOrganizationAccess({
        session: ctx.session,
        organizationId: orgId,
        scope: "organizationLlmApiKeys:read",
      });
      return readOrganizationTopicsSettings(orgId);
    }),

  save: protectedOrganizationProcedureWithoutTracing
    .input(
      organizationInput.extend({
        settings: organizationTopicsSettingsSchema,
        /** Confirms that projects with other embeddings rebuild their maps. */
        rebuildMaps: z.boolean().default(false),
      }),
    )
    .mutation(async ({ ctx, input: { orgId, settings, rebuildMaps } }) => {
      throwIfNoOrganizationAccess({
        session: ctx.session,
        organizationId: orgId,
        scope: "organizationLlmApiKeys:CUD",
      });
      const before = await readOrganizationTopicsSettings(orgId);
      const result = await saveOrganizationTopicsSettings(
        orgId,
        settings,
        ctx.session.user.id,
        { rebuildMaps },
      );
      if (!result.saved) return result;
      await auditLog({
        session: ctx.session,
        resourceType: "organization",
        resourceId: orgId,
        action: "updateTopicsSettings",
        before: { topics: before },
        after: { topics: settings },
      });
      return result;
    }),
});
