import { type NextApiRequest, type NextApiResponse } from "next";
import { hasEntitlementBasedOnPlan } from "@langfuse/shared";
import { logger } from "@langfuse/shared/src/server";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { cors, runMiddleware } from "@/src/features/public-api/server/cors";
import { enforceAuth } from "@/src/features/public-api/server/enforceAuth";
import { writeScimError } from "@/src/features/public-api/server/writeError";
import {
  type ScimActor,
  writeScimErrorResponse,
} from "@/src/features/scim/server/scimGroups";

// Gate for the SCIM 2.0 Users endpoints: authentication and the entitlement check live here,
// the implementation they unlock lives in web/src/ee/features/scim/server.

export type ScimUsersActor = ScimActor & { ctx: AuthorizationContext };

/** Returns null when an error response has already been written. */
export async function authorizeScimUsersRequest(
  req: NextApiRequest,
  res: NextApiResponse,
  { route, methods }: { route: string; methods: readonly string[] },
): Promise<ScimUsersActor | null> {
  await runMiddleware(req, res, cors);

  if (!methods.includes(req.method ?? "")) {
    logger.error(`[SCIM] Method not allowed for ${req.method} on ${route}`);
    writeScimErrorResponse(res, 405, "Method not allowed");
    return null;
  }

  const authCheck = await enforceAuth({
    req,
    action:
      req.method === "GET"
        ? "organizationMembers:read"
        : "organizationMembers:CUD",
  });
  if (!authCheck.success) {
    writeScimError(res, authCheck.error);
    return null;
  }

  // Gate SCIM provisioning behind the `admin-api` entitlement, matching the
  // sibling organization admin endpoints (memberships, projects, apiKeys).
  // Without this, any org-scoped key could mutate memberships and roles on
  // plans that do not include the feature.
  if (
    !hasEntitlementBasedOnPlan({
      plan: authCheck.scope.plan,
      entitlement: "admin-api",
    })
  ) {
    writeScimErrorResponse(
      res,
      403,
      "This feature is not available on your current plan.",
    );
    return null;
  }

  return {
    orgId: authCheck.scope.orgId,
    apiKeyId: authCheck.scope.apiKeyId,
    ctx: authCheck.ctx,
  };
}
