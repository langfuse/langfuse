import { z } from "zod/v4";

import { GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import {
  requireGatewayAdmin,
  requireGatewayRead,
} from "@/src/features/ai-gateway/server/gatewayAccess";
import { GatewayVirtualModelService } from "@/src/features/ai-gateway/server/virtualModels/gatewayVirtualModelService";
import {
  GatewayVirtualModelConfigSchema,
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
  limit: z
    .number()
    .int()
    .min(1)
    .max(GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION)
    .default(50),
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

  create: protectedOrganizationProcedure
    .input(
      organizationInput.extend({
        slug: GatewayVirtualModelSlugSchema,
        steps: GatewayVirtualModelStepsSchema,
        config: GatewayVirtualModelConfigSchema.optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayVirtualModelService(ctx.prisma).create({
        organizationId: input.orgId,
        slug: input.slug,
        steps: input.steps,
        config: input.config,
        session: ctx.session,
      });
    }),

  update: protectedOrganizationProcedure
    .input(
      virtualModelIdInput.extend({
        slug: GatewayVirtualModelSlugSchema,
        steps: GatewayVirtualModelStepsSchema,
        config: GatewayVirtualModelConfigSchema.optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireGatewayAdmin({ session: ctx.session, orgId: input.orgId });
      return new GatewayVirtualModelService(ctx.prisma).update({
        organizationId: input.orgId,
        id: input.id,
        slug: input.slug,
        steps: input.steps,
        config: input.config,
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
