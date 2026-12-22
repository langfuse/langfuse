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
      organizationInput.extend({ settings: organizationTopicsSettingsSchema }),
    )
    .mutation(async ({ ctx, input: { orgId, settings } }) => {
      throwIfNoOrganizationAccess({
        session: ctx.session,
        organizationId: orgId,
        scope: "organizationLlmApiKeys:CUD",
      });
      const before = await readOrganizationTopicsSettings(orgId);
      await saveOrganizationTopicsSettings(
        orgId,
        settings,
        ctx.session.user.id,
      );
      await auditLog({
        session: ctx.session,
        resourceType: "organization",
        resourceId: orgId,
        action: "updateTopicsSettings",
        before: { topics: before },
        after: { topics: settings },
      });
    }),
});
