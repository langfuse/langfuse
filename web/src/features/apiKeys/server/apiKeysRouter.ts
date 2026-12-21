import * as z from "zod";

import { deleteApiKey } from "@/src/features/apiKeys/server/apiKeyService";
import {
  createTRPCRouter,
  protectedOrganizationProcedure,
} from "@/src/server/api/trpc";

/** apiKeysRouter manages the organization's user, project, and organization api keys */
export const apiKeysRouter = createTRPCRouter({
  delete: protectedOrganizationProcedure
    .input(z.object({ orgId: z.string(), id: z.string() }))
    .mutation(async ({ input, ctx }) => {
      await deleteApiKey({ ctx, input: { orgId: input.orgId, id: input.id } });
    }),
});
