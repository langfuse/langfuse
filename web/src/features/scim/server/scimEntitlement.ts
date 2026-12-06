import { type NextApiResponse } from "next";
import { hasEntitlementBasedOnPlan, type Plan } from "@langfuse/shared";

/**
 * SCIM provisioning is an Enterprise feature, gated by `scim-api` rather than
 * `admin-api` (which Team also has). Writes the SCIM 403 error and returns
 * false when the plan lacks it.
 */
export function enforceScimEntitlement(
  res: NextApiResponse,
  plan: Plan | null,
): boolean {
  if (hasEntitlementBasedOnPlan({ plan, entitlement: "scim-api" })) {
    return true;
  }
  res.status(403).json({
    schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
    detail: "This feature is not available on your current plan.",
    status: 403,
  });
  return false;
}
