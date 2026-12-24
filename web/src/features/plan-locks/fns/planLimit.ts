import { entitlementAccess, type Plan } from "@langfuse/shared";
import { type LockRule } from "@/src/features/plan-locks/types";

/** The rule's limit on a plan; Infinity when the plan doesn't limit it. */
export function planLimit(
  plan: Plan,
  rule: Extract<LockRule, { kind: "limit" }>,
): number {
  const limit = entitlementAccess[plan].entitlementLimits[rule.limit];
  return limit === false ? Infinity : limit;
}
