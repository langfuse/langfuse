import { type NextApiRequest, type NextApiResponse } from "next";

import { handleGetGroups } from "@/src/ee/features/admin-api/server/groups";
import { hasEntitlementBasedOnPlan } from "@langfuse/shared";
import { enforceAuth } from "@/src/features/public-api/server/enforceAuth";
import { writeOrgError } from "@/src/features/public-api/server/writeError";
import { RateLimitService } from "@/src/features/public-api/server/RateLimitService";
import { cors, runMiddleware } from "@/src/features/public-api/server/cors";
import { logger } from "@langfuse/shared/src/server";

/** handler lists the organization's groups and the roles they grant, for organization-scoped API keys. */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  await runMiddleware(req, res, cors);

  if (req.method !== "GET") {
    logger.error(
      `Method not allowed for ${req.method} on /api/public/organizations/groups`,
    );
    return res.status(405).json({ error: "Method not allowed" });
  }

  const authCheck = await enforceAuth({ req, action: "groups:read" });
  if (!authCheck.success) {
    return writeOrgError(res, authCheck.error);
  }

  if (
    !hasEntitlementBasedOnPlan({
      plan: authCheck.scope.plan,
      entitlement: "admin-api",
    })
  ) {
    return res.status(403).json({
      error: "This feature is not available on your current plan.",
    });
  }

  const rateLimitCheck = await RateLimitService.getInstance().rateLimitRequest(
    authCheck.scope,
    "public-api",
  );
  if (rateLimitCheck?.isRateLimited()) {
    return rateLimitCheck.sendRestResponseIfLimited(res);
  }

  try {
    return await handleGetGroups(req, res, authCheck.scope.orgId);
  } catch (error) {
    logger.error("Error listing organization groups", error);
    return res.status(500).json({ error: "Internal server error" });
  }
}
