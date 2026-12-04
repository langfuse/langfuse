import {
  deleteApiKeyFromDb,
  invalidateCachedApiKeys as invalidateCachedApiKeysShared,
  invalidateCachedOrgApiKeys as invalidateCachedOrgApiKeysShared,
  invalidateCachedProjectApiKeys as invalidateCachedProjectApiKeysShared,
} from "@langfuse/shared/src/server";
import {
  type PrismaClient,
  type ApiKey,
  type ApiKeyScope,
} from "@langfuse/shared/src/db";
import { type Redis, type Cluster } from "ioredis";

/** ApiAuthService invalidates cached API-key authorization contexts and deletes API keys. */
export class ApiAuthService {
  prisma: PrismaClient;
  redis: Redis | Cluster | null;

  constructor(prisma: PrismaClient, redis: Redis | Cluster | null) {
    this.prisma = prisma;
    this.redis = redis;
  }

  // this function needs to be called, when the organisation is updated
  // - when projects move across organisations, the orgId in the API key cache needs to be updated
  // - when the plan of the org changes, the plan in the API key cache needs to be updated as well
  async invalidateCachedApiKeys(apiKeys: ApiKey[], identifier: string) {
    await invalidateCachedApiKeysShared(apiKeys, identifier, this.redis);
  }

  async invalidateCachedOrgApiKeys(orgId: string) {
    await invalidateCachedOrgApiKeysShared(orgId, this.redis);
  }

  async invalidateCachedProjectApiKeys(projectId: string) {
    await invalidateCachedProjectApiKeysShared(projectId, this.redis);
  }

  /**
   * Deletes an API key from the database and invalidates it in Redis if available.
   * @param id - The ID of the API key to delete.
   * @param entityId - The ID of the entity (project or organization) to which the API key belongs.
   * @param scope - The scope of the API key (either "PROJECT" or "ORGANIZATION").
   */
  async deleteApiKey(id: string, entityId: string, scope: ApiKeyScope) {
    return deleteApiKeyFromDb({
      prisma: this.prisma,
      id,
      entityId,
      scope,
      redis: this.redis,
    });
  }
}
