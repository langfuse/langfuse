import {
  type CloudPlan,
  cloudPlans,
} from "@/src/ee/features/billing/constants/pricingPlans";
import { type PlanPickerSubscription } from "@/src/ee/features/billing/types/PlanPickerSubscription";

const isAbove = (plan: CloudPlan, currentPlan: CloudPlan) =>
  cloudPlans.indexOf(plan) > cloudPlans.indexOf(currentPlan);

/**
 * The plan the picker opens on: the current plan with a change pending, else
 * the plan a link asked for when it is above the current one, else the next
 * plan up (the current plan on the top plan).
 */
export function defaultPickedPlan(
  currentPlan: CloudPlan,
  pending: PlanPickerSubscription["pending"],
  linkedPlan: CloudPlan | null = null,
): CloudPlan {
  if (pending) return currentPlan;
  if (linkedPlan && isAbove(linkedPlan, currentPlan)) return linkedPlan;
  return cloudPlans[cloudPlans.indexOf(currentPlan) + 1] ?? currentPlan;
}
