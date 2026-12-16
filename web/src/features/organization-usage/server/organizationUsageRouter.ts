import * as z from "zod";
import { TRPCError } from "@trpc/server";

import { throwIfNoOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
} from "@/src/server/api/trpc";
import { USAGE_BREAKDOWN_MAX_RANGE_MS } from "@/src/features/organization-usage/constants/usageBreakdown";
import { getOrgUsageBreakdown } from "@/src/features/organization-usage/server/usageBreakdown";
import { getBillingCycleStart } from "@langfuse/shared/src/server";

export const organizationUsageRouter = createTRPCRouter({
  breakdown: protectedOrganizationProcedure
    .input(
      z
        .object({
          orgId: z.string(),
          from: z.date().optional(),
          to: z.date().optional(),
        })
        .refine(
          (input) => (input.from === undefined) === (input.to === undefined),
          {
            message: "from and to must be provided together",
          },
        )
        .refine((input) => !input.from || !input.to || input.from < input.to, {
          message: "from must be before to",
        })
        .refine(
          (input) =>
            !input.from ||
            !input.to ||
            input.to.getTime() - input.from.getTime() <=
              USAGE_BREAKDOWN_MAX_RANGE_MS,
          { message: "Time range must not exceed one year" },
        ),
    )
    .query(async ({ input, ctx }) => {
      throwIfNoOrganizationAccess({
        organizationId: input.orgId,
        scope: "organizationUsage:read",
        session: ctx.session,
      });

      let from = input.from;
      let to = input.to;
      if (!from || !to) {
        const organization = await ctx.prisma.organization.findUnique({
          where: { id: input.orgId },
        });
        if (!organization) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Organization not found",
          });
        }
        const now = new Date();
        from = getBillingCycleStart(organization, now);
        to = now;
      }

      return await getOrgUsageBreakdown({
        prisma: ctx.prisma,
        orgId: input.orgId,
        from,
        to,
      });
    }),
});
