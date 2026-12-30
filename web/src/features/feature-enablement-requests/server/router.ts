import * as z from "zod";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
} from "@/src/server/api/trpc";
import { requestableFeatureKeys } from "@/src/features/feature-enablement-requests/features";
import { FeatureEnablementRequestService } from "@/src/features/feature-enablement-requests/server/featureEnablementRequestService";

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
      return new FeatureEnablementRequestService(ctx.prisma).requestFromAdmins({
        session: ctx.session,
        orgId,
        orgName: ctx.session.user.organizations.find((o) => o.id === orgId)
          ?.name,
        featureKey: input.feature,
      });
    }),
});
