import { type IncomingHttpHeaders } from "http";
import { env } from "@/src/env.mjs";
import { ForbiddenError } from "@langfuse/shared";

/**
 * Added by the Langfuse Cloud WAF to every request from a country where
 * ClickHouse business policy does not allow new Langfuse Cloud customers.
 * The country list lives in the WAF rule, not here.
 */
const BUSINESS_POLICY_RESTRICTED_HEADER =
  "x-amzn-waf-business-policy-restricted";

export const BUSINESS_POLICY_RESTRICTED_MESSAGE =
  "Creating organizations and projects on Langfuse Cloud is not available in your region.";

/**
 * Whether a Langfuse Cloud request comes from a business-policy-restricted
 * country, where new organizations and projects may not be created. Logins and
 * existing organizations keep working there. A client cannot remove the
 * header the WAF adds, and sending it itself only restricts its own request,
 * so the header's presence alone decides. Self-hosted requests are never
 * restricted.
 */
export function isBusinessPolicyRestricted(
  headers: IncomingHttpHeaders,
): boolean {
  if (!env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION) return false;
  return headers[BUSINESS_POLICY_RESTRICTED_HEADER] !== undefined;
}

export function throwIfBusinessPolicyRestricted(
  headers: IncomingHttpHeaders,
): void {
  if (isBusinessPolicyRestricted(headers)) {
    throw new ForbiddenError(BUSINESS_POLICY_RESTRICTED_MESSAGE);
  }
}
