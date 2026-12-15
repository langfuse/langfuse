import { type Plan } from "@langfuse/shared";
import { clampToDataAccessDays } from "@/src/features/entitlements/server/hasEntitlementLimit";

/**
 * The query with its start moved up to the plan's data history, as the public
 * API reads it. A range that ends before the history begins shows the history
 * up to now, as the page's note says.
 */
export function clampQueryToDataAccess<
  Query extends { fromTimestamp: string; toTimestamp: string },
>(query: Query, plan: Plan | null, now = new Date()): Query {
  const { effectiveFromTimestamp, wasClamped } = clampToDataAccessDays({
    plan,
    fromTimestamp: query.fromTimestamp,
    now,
  });
  if (!wasClamped || !effectiveFromTimestamp) return query;

  const fromTimestamp = effectiveFromTimestamp.toISOString();
  if (effectiveFromTimestamp < new Date(query.toTimestamp))
    return { ...query, fromTimestamp };
  return { ...query, fromTimestamp, toTimestamp: now.toISOString() };
}
