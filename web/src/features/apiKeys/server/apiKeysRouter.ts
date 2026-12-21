import * as z from "zod";

import { StringNoHTML } from "@langfuse/shared";

import {
  deleteApiKey,
  updateApiKey,
} from "@/src/features/apiKeys/server/apiKeyService";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
} from "@/src/server/api/trpc";

/** apiKeysRouter manages the organization's user, project, and organization api keys */
export const apiKeysRouter = createTRPCRouter({
  update: protectedOrganizationProcedure
    .input(z.object({ orgId: z.string(), id: z.string(), name: StringNoHTML }))
    .mutation(async ({ input, ctx }) => {
      return updateApiKey({
        ctx,
        input: { orgId: input.orgId, id: input.id, name: input.name },
      });
    }),
  delete: protectedOrganizationProcedure
    .input(z.object({ orgId: z.string(), id: z.string() }))
    .mutation(async ({ input, ctx }) => {
      await deleteApiKey({ ctx, input: { orgId: input.orgId, id: input.id } });
    }),
});
