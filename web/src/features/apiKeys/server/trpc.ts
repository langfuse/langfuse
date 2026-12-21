import {
  CreateApiKeySchema,
  createApiKey,
} from "@/src/features/apiKeys/server/createApiKey";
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
} from "@/src/server/api/trpc";

/** apiKeysRouter manages the organization's user, project, and organization api keys */
export const apiKeysRouter = createTRPCRouter({
  create: authenticatedProcedure
    .input(CreateApiKeySchema)
    .mutation(createApiKey),
  delete: authenticatedProcedure
    .input(DeleteApiKeySchema)
    .mutation(deleteApiKey),
  update: authenticatedProcedure
    .input(UpdateApiKeySchema)
    .mutation(updateApiKey),
});
