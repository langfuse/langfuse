import { entitlementAccess, type Plan } from "@langfuse/shared";
import {
  type CloudPlan,
  cloudPlans,
} from "@/src/ee/features/billing/constants/pricingPlans";
import { planLimit } from "@/src/features/plan-locks/fns/planLimit";
import { type LockRule } from "@/src/features/plan-locks/types";

/** The limit a lifting plan must reach: the range asked for, or room for one more than the plan allows and than is used. */
const neededLimit = (rule: LockRule, plan: Plan, used?: number) => {
  if (rule.kind !== "limit") return 0;
  if (rule.blocks === "range" && used !== undefined) return used;
  return Math.max(planLimit(plan, rule), used ?? 0) + 1;
};

/** Whether the plan has the rule's feature, or a limit that admits what is needed. */
const lifts = (rule: LockRule, plan: Plan, needed: number) => {
  if (rule.kind === "feature")
    return entitlementAccess[plan].entitlements.includes(rule.entitlement);
  return planLimit(plan, rule) >= needed;
};

/**
 * The cheapest Cloud plan above the given one that lifts the rule, or null
 * when none does. For a "range" limit, `used` is the range asked for and the
 * plan must keep all of it; for a count, the plan must fit one more than
 * `used`, so an org over its limit after a downgrade is sent far enough.
 */
export function lowestPlanWith(
  rule: LockRule,
  plan: Plan,
  used?: number,
): CloudPlan | null {
  const needed = neededLimit(rule, plan, used);
  const above = cloudPlans.slice(cloudPlans.indexOf(plan as CloudPlan) + 1);
  return above.find((cloudPlan) => lifts(rule, cloudPlan, needed)) ?? null;
}
