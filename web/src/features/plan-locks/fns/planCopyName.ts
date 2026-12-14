import { type Plan, planLabels } from "@langfuse/shared";
import { hasPricingPlan } from "@/src/ee/features/billing/fns/hasPricingPlan";
import { pricingPlans } from "@/src/ee/features/billing/constants/pricingPlans";

/** The plan's name as the plan picker shows it, without "Add-on", for lock copy. */
export function planCopyName(plan: Plan): string {
  return hasPricingPlan(plan)
    ? pricingPlans[plan].name.replace(/ Add-on$/, "")
    : planLabels[plan];
}
