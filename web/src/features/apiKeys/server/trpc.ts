import {
  CreateApiKeySchema,
  createApiKey,
} from "@/src/features/apiKeys/server/createApiKey";
import {
  DeleteApiKeySchema,
  deleteApiKey,
} from "@/src/features/apiKeys/server/deleteApiKey";
import {
  ListApiKeysSchema,
  listApiKeys,
} from "@/src/features/apiKeys/server/listApiKeys";
import { withOwnerActions } from "@/src/features/apiKeys/server/apiKeyOwnerActions";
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
    .input(CreateApiKeySchema)
    .mutation(createApiKey),
  delete: authenticatedProcedure
    .input(DeleteApiKeySchema)
    .mutation(deleteApiKey),
  list: protectedOrganizationProcedure
    .input(ListApiKeysSchema)
    .query(async ({ ctx, input }) => {
      const { apiKeys, totalCount } = await listApiKeys({ ctx, input });
      return {
        apiKeys: await withOwnerActions({ ctx, orgId: input.orgId, apiKeys }),
        totalCount,
      };
    }),
  update: authenticatedProcedure
    .input(UpdateApiKeySchema)
    .mutation(updateApiKey),
});
