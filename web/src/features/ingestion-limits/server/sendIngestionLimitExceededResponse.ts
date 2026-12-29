import { type NextApiResponse } from "next";
import {
  type IngestionLimitCheckResult,
  notifyIngestionLimitsReached,
} from "@langfuse/shared/src/server";

type BreachedIngestionLimit = Extract<
  IngestionLimitCheckResult,
  { allowed: false }
>;

/** Rejects the request, then emails admins if it is the first one rejected. */
export async function sendIngestionLimitExceededResponse(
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
      metric: breached.breachedLimit.metric,
      limit: breached.breachedLimit.limitValue,
      current: breached.currentUnits,
      retryAfterSeconds: breached.retryAfterSeconds,
      resetAt: breached.resetsAtIso,
      settingsPath,
    },
  };

  res.setHeader("Retry-After", String(breached.retryAfterSeconds));
  res.status(429).json(body);
  await notifyIngestionLimitsReached(breached.breachedLimits);
  return body;
}
