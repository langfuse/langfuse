import { z } from "zod/v4";

import {
  requireGatewayAdmin,
  requireGatewayRead,
} from "@/src/features/ai-gateway/server/gatewayAccess";
import { GatewayVirtualModelService } from "@/src/features/ai-gateway/server/virtualModels/gatewayVirtualModelService";
import {
  GatewayVirtualModelSlugSchema,
  GatewayVirtualModelStepsSchema,
} from "@/src/features/ai-gateway/types/gatewayVirtualModel";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
} from "@/src/server/api/trpc";

const organizationInput = z.object({ orgId: z.string() });
const virtualModelIdInput = organizationInput.extend({ id: z.string() });
const offsetPaginatedOrganizationInput = organizationInput.extend({
  page: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(100).default(50),
});

export const gatewayVirtualModelRouter = createTRPCRouter({
  list: protectedOrganizationProcedure
    .input(
      offsetPaginatedOrganizationInput.extend({
        searchQuery: z.string().trim().optional(),
      }),
    )
    .query(async ({ input, ctx }) => {
      requireGatewayRead({ session: ctx.session, orgId: input.orgId });
      return new GatewayVirtualModelService(ctx.prisma).list({
        organizationId: input.orgId,
        searchQuery: input.searchQuery || undefined,
        page: input.page,
        limit: input.limit,
      });
    }),

  listSummary: protectedOrganizationProcedure
    .input(organizationInput)
    .query(async ({ input, ctx }) => {
      requireGatewayRead({ session: ctx.session, orgId: input.orgId });
      return new GatewayVirtualModelService(ctx.prisma).listSummary(
        input.orgId,
      );
    }),

  create: protectedOrganizationProcedure
    .input(
      organizationInput.extend({
        slug: GatewayVirtualModelSlugSchema,
        steps: GatewayVirtualModelStepsSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayVirtualModelService(ctx.prisma).create({
        organizationId: input.orgId,
        slug: input.slug,
        steps: input.steps,
        session: ctx.session,
      });
    }),

  update: protectedOrganizationProcedure
    .input(
      virtualModelIdInput.extend({
        slug: GatewayVirtualModelSlugSchema,
        steps: GatewayVirtualModelStepsSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayVirtualModelService(ctx.prisma).update({
        organizationId: input.orgId,
        id: input.id,
        slug: input.slug,
        steps: input.steps,
        session: ctx.session,
      });
    }),

  delete: protectedOrganizationProcedure
    .input(virtualModelIdInput)
    .mutation(async ({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayVirtualModelService(ctx.prisma).delete({
        organizationId: input.orgId,
        id: input.id,
        session: ctx.session,
      });
    }),
});
