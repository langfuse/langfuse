import * as z from "zod";

import {
  DeleteApiKeySchema,
  deleteApiKey,
} from "@/src/features/apiKeys/server/deleteApiKey";
import {
  UpdateApiKeySchema,
  updateApiKey,
} from "@/src/features/apiKeys/server/updateApiKey";
import {
  authenticatedProcedure,
  createTRPCRouter,
  protectedOrganizationProcedure,
} from "@/src/server/api/trpc";

/** apiKeysRouter manages the organization's user, project, and organization api keys */
export const apiKeysRouter = createTRPCRouter({
  delete: protectedOrganizationProcedure
    .input(DeleteApiKeySchema.and(z.object({ orgId: z.string() })))
    .mutation(deleteApiKey),
  update: authenticatedProcedure
    .input(UpdateApiKeySchema)
    .mutation(updateApiKey),
});
