import {
  invalidateCachedApiKeys as invalidateCachedApiKeysShared,
  invalidateCachedOrgApiKeys as invalidateCachedOrgApiKeysShared,
  invalidateCachedProjectApiKeys as invalidateCachedProjectApiKeysShared,
} from "@langfuse/shared/src/server";
import { type PrismaClient } from "@langfuse/shared/src/db";
import { type Redis, type Cluster } from "ioredis";

/** ApiAuthService invalidates cached API-key authorization contexts. */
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
  async invalidateCachedApiKeys(
    apiKeys: Parameters<typeof invalidateCachedApiKeysShared>[0],
  ) {
    await invalidateCachedApiKeysShared(apiKeys, this.redis);
  }

  async invalidateCachedOrgApiKeys(orgId: string) {
    await invalidateCachedOrgApiKeysShared(orgId, this.redis);
  }

  async invalidateCachedProjectApiKeys(projectId: string) {
    await invalidateCachedProjectApiKeysShared(projectId, this.redis);
  }
}
