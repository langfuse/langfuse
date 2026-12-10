import * as z from "zod";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
} from "@/src/server/api/trpc";
import { requestableFeatureKeys } from "@/src/features/feature-enablement-requests/features";
import { requestFeatureFromAdmins } from "@/src/features/feature-enablement-requests/server/featureEnablementRequestService";

export const featureEnablementRequestsRouter = createTRPCRouter({
  requestFromAdmins: protectedOrganizationProcedure
    .input(
      z.object({
        orgId: z.string(),
        feature: z.enum(requestableFeatureKeys),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const orgId = ctx.session.orgId;
      return requestFeatureFromAdmins({
        prisma: ctx.prisma,
        requester: ctx.session.user,
        orgId,
        orgName: ctx.session.user.organizations.find((o) => o.id === orgId)
          ?.name,
        featureKey: input.feature,
      });
    }),
});
