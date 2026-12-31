import { type NextApiRequest, type NextApiResponse } from "next";

import { ForbiddenError, hasEntitlementBasedOnPlan } from "@langfuse/shared";
import { type ApiAccessScope } from "@langfuse/shared/src/server";

import { enforceAuth } from "@/src/features/public-api/server/enforceAuth";
import { RateLimitService } from "@/src/features/public-api/server/RateLimitService";

/**
 * authorizeBlobStorageRequest gates a blob-storage request on an organization key that holds
 * `action`, the `public-api` rate limit and, unless `requireEntitlement` is false, the blob-export
 * entitlement. It returns the verified scope, or null once it has sent the rate-limit response.
 * Writes need `organization:update` because they set the credentials and destination of an export.
 * Reads and deletes pass `requireEntitlement: false` so an organization that lost the entitlement
 * can inspect and remove its integrations.
 */
export async function authorizeBlobStorageRequest(
  req: NextApiRequest,
  res: NextApiResponse,
  {
    action,
    requireEntitlement = true,
  }: {
    action: "projects:read" | "organization:update";
    requireEntitlement?: boolean;
  },
): Promise<ApiAccessScope | null> {
  const authCheck = await enforceAuth({ req, action });
  if (!authCheck.success) {
    throw authCheck.error;
  }
  if (
    requireEntitlement &&
    !hasEntitlementBasedOnPlan({
      plan: authCheck.scope.plan,
      entitlement: "scheduled-blob-exports",
    })
  ) {
    throw new ForbiddenError(
      "scheduled-blob-exports entitlement required for this feature.",
    );
  }

  const rateLimit = await RateLimitService.getInstance().rateLimitRequest(
    authCheck.scope,
    "public-api",
  );
  if (rateLimit.isRateLimited()) {
    rateLimit.sendRestResponseIfLimited(res);
    return null;
  }

  return authCheck.scope;
}
