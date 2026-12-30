import {
  CreateApiKeyInputSchema,
  createApiKey,
} from "@/src/features/apiKeys/server/createApiKey";
import {
  DeleteApiKeySchema,
  deleteApiKey,
} from "@/src/features/apiKeys/server/deleteApiKey";
import {
  FindApiKeyBySecretSchema,
  findApiKeyBySecret,
} from "@/src/features/apiKeys/server/findApiKeyBySecret";
import {
  ListApiKeysSchema,
  listApiKeys,
} from "@/src/features/apiKeys/server/listApiKeys";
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
  create: authenticatedProcedure
    .input(CreateApiKeyInputSchema)
    .mutation(createApiKey),
  delete: authenticatedProcedure
    .input(DeleteApiKeySchema)
    .mutation(deleteApiKey),
  // a mutation, so the secret travels in the request body rather than the URL
  findBySecret: protectedOrganizationProcedure
    .input(FindApiKeyBySecretSchema)
    .mutation(findApiKeyBySecret),
  list: protectedOrganizationProcedure
    .input(ListApiKeysSchema)
    .query(listApiKeys),
  update: authenticatedProcedure
    .input(UpdateApiKeySchema)
    .mutation(updateApiKey),
});
