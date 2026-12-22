import { entitlementAccess, isCloudPlan, type Plan } from "@langfuse/shared";
import { lowestPlanWith } from "@/src/features/plan-locks/fns/lowestPlanWith";
import { planLimit } from "@/src/features/plan-locks/fns/planLimit";
import { type CloudPlan } from "@/src/ee/features/billing/constants/pricingPlans";
import { type LockRule, type LockState } from "@/src/features/plan-locks/types";

type ResolveLockInput = {
  rule: LockRule;
  plan: Plan;
  /** The user's role may do the gated action. */
  canAct: boolean;
  /** The user's role may change the organization's plan. */
  canBill: boolean;
  /** The Langfuse team set the plan by hand, so the plan picker can't change it. */
  hasManualPlan?: boolean;
  /** For a "count" limit, how many exist; for a "range" limit, how many days are asked for. Undefined while loading. */
  used?: number;
};

const isLimitReached = (
  rule: Extract<LockRule, { kind: "limit" }>,
  used: number,
  max: number,
) => (rule.blocks === "count" ? used >= max : used > max);

/** Enterprise and hand-set plans change by talking to us; other plans by their Owners in the plan picker. */
const upgradePath = (
  liftingPlan: CloudPlan,
  canBill: boolean,
  hasManualPlan: boolean,
) => {
  if (liftingPlan === "cloud:enterprise" || hasManualPlan) return "talkToUs";
  return canBill ? "upgrade" : "askOwner";
};

type PlanContext = { plan: Plan; canBill: boolean; hasManualPlan: boolean };

const planLock = (
  rule: LockRule,
  { plan, canBill, hasManualPlan }: PlanContext,
  limit?: { used: number; max: number },
): LockState => {
  if (!isCloudPlan(plan)) return { kind: "unavailable" };
  const liftingPlan =
    (rule.kind === "feature" && rule.soldOn) ||
    lowestPlanWith(rule, plan, limit?.used);
  if (!liftingPlan)
    return limit ? { kind: "unavailable", limit } : { kind: "unavailable" };
  return {
    kind: "plan",
    liftingPlan,
    via: upgradePath(liftingPlan, canBill, hasManualPlan),
    limit,
  };
};

const resolveLimit = (
  rule: Extract<LockRule, { kind: "limit" }>,
  context: PlanContext,
  used: number | undefined,
): LockState => {
  const max = planLimit(context.plan, rule);
  if (max === Infinity || used === undefined) return { kind: "open" };
  if (!isLimitReached(rule, used, max)) {
    return rule.blocks === "count"
      ? { kind: "usage", used, max }
      : { kind: "open" };
  }
  return planLock(rule, context, { used, max });
};

/**
 * How a plan-gated action reads for one user: open, its usage, a role lock,
 * or a plan lock naming the plan that lifts it.
 */
export function resolveLock({
  rule,
  plan,
  canAct,
  canBill,
  hasManualPlan = false,
  used,
}: ResolveLockInput): LockState {
  if (!canAct) return { kind: "role" };
  const context = { plan, canBill, hasManualPlan };
  if (rule.kind === "limit") return resolveLimit(rule, context, used);
  if (entitlementAccess[plan].entitlements.includes(rule.entitlement))
    return { kind: "open" };
  return planLock(rule, context);
}
