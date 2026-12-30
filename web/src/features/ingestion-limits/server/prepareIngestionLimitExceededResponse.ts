import { type NextApiResponse } from "next";
import {
  type IngestionLimitCheckResult,
  notifyIngestionLimitsReached,
} from "@langfuse/shared/src/server";

type BreachedIngestionLimit = Extract<
  IngestionLimitCheckResult,
  { allowed: false }
>;

/**
 * Sets the 429 status and Retry-After header and returns the body for the caller
 * to send. Emails admins in the background if this is the first rejected request.
 */
export function prepareIngestionLimitExceededResponse(
  res: NextApiResponse,
  breached: BreachedIngestionLimit,
) {
  const scope = breached.breachedLimit.projectId ? "project" : "organization";
  const interval = breached.breachedLimit.interval.toLowerCase();
  const settingsPath = breached.breachedLimit.projectId
    ? `/project/${breached.breachedLimit.projectId}/settings`
    : `/organization/${breached.breachedLimit.orgId}/settings/ingestion-limits`;

  const body = {
    error: "IngestionLimitExceeded",
    code: "ingestion_limit_exceeded",
    message: `Ingestion limit exceeded for ${scope} (${interval} limit of ${breached.breachedLimit.limitValue.toLocaleString("en-US")} billable units). Resets at ${breached.resetsAtIso}. Manage limits at ${settingsPath}.`,
    details: {
      scope,
      interval: breached.breachedLimit.interval,
      limit: breached.breachedLimit.limitValue,
      current: breached.currentUnits,
      retryAfterSeconds: breached.retryAfterSeconds,
      resetAt: breached.resetsAtIso,
      settingsPath,
    },
  };

  res.setHeader("Retry-After", String(breached.retryAfterSeconds));
  res.status(429);
  notifyIngestionLimitsReached(breached.breachedLimits);
  return body;
}
