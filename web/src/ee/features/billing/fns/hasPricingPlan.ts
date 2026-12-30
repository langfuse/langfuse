import { type Plan } from "@langfuse/shared";

import {
  type CloudPlan,
  cloudPlans,
} from "@/src/ee/features/billing/constants/pricingPlans";

/** Whether a plan has a row in the pricing table: one of the five plans a customer can pick, so not a trial. */
export function hasPricingPlan(plan: Plan | undefined): plan is CloudPlan {
  return cloudPlans.some((cloudPlan) => cloudPlan === plan);
}
