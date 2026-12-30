import {
  type CloudPlan,
  cloudPlans,
  pricingPlans,
} from "@/src/ee/features/billing/constants/pricingPlans";
import { formatPlanPrice } from "@/src/ee/features/billing/fns/formatPlanPrice";
import { type PlanPickerAction } from "@/src/ee/features/billing/fns/planPickerAction";
import { type PlanPickerSubscription } from "@/src/ee/features/billing/types/PlanPickerSubscription";

export type PlanDueCell = { label: string; value: string };

const priceWithUsage = (plan: CloudPlan): string =>
  pricingPlans[plan].monthlyPrice === 0
    ? "Free"
    : `${formatPlanPrice(plan)} plus usage`;

const planAfterPeriod = (
  currentPlan: CloudPlan,
  pending: PlanPickerSubscription["pending"],
): CloudPlan | null => {
  if (pending === null) return currentPlan;
  switch (pending.kind) {
    case "cancel":
      return "cloud:hobby";
    case "switch":
      return pending.to;
  }
};

// A change blocked by a missing payment method, as it goes through once one is added.
const changeOnceUnblocked = (
  currentPlan: CloudPlan,
  pickedPlan: CloudPlan,
  isLegacy: boolean,
): PlanPickerAction => {
  if (isLegacy) return "switch-now";
  return cloudPlans.indexOf(pickedPlan) > cloudPlans.indexOf(currentPlan)
    ? "upgrade"
    : "downgrade";
};

/** The two cells above the picker's buttons: what is due today and what the plan costs from when. */
export function planChangeDue(
  action: PlanPickerAction,
  currentPlan: CloudPlan,
  pickedPlan: CloudPlan,
  subscription: Pick<
    PlanPickerSubscription,
    "pending" | "periodEnd" | "isLegacy"
  >,
): ReadonlyArray<PlanDueCell> {
  const { pending, periodEnd } = subscription;
  const fromPeriodEnd = periodEnd
    ? `From ${periodEnd}`
    : "From the next period";
  const picked = pricingPlans[pickedPlan];
  const current = pricingPlans[currentPlan];
  const after = planAfterPeriod(currentPlan, pending);

  switch (action) {
    case "checkout":
      return [
        {
          label: "Due today",
          value: `$${picked.monthlyPrice.toLocaleString("en-US")}, at checkout`,
        },
        { label: "Then", value: priceWithUsage(pickedPlan) },
      ];
    case "payment-method-required":
      return planChangeDue(
        changeOnceUnblocked(currentPlan, pickedPlan, subscription.isLegacy),
        currentPlan,
        pickedPlan,
        subscription,
      );
    case "upgrade": {
      const difference = picked.monthlyPrice - current.monthlyPrice;
      return [
        {
          label: "Due today",
          value:
            difference > 0
              ? `$${difference.toLocaleString("en-US")} or less, for the days left`
              : "Nothing",
        },
        { label: fromPeriodEnd, value: priceWithUsage(pickedPlan) },
      ];
    }
    case "downgrade":
    case "scheduled":
      return [
        { label: "Due today", value: "Nothing" },
        { label: fromPeriodEnd, value: priceWithUsage(pickedPlan) },
      ];
    case "switch-now":
      return [
        { label: "Due today", value: "A new invoice, starting a fresh period" },
        { label: "Then", value: priceWithUsage(pickedPlan) },
      ];
    case "keep":
    case "reactivate":
      return [
        {
          label: periodEnd ? `Until ${periodEnd}` : "This period",
          value: priceWithUsage(currentPlan),
        },
        // What is scheduled now, which the button removes; not the button's result.
        {
          label: periodEnd
            ? `Scheduled from ${periodEnd}`
            : "Scheduled for the next period",
          value: after
            ? `${pricingPlans[after].name}, ${priceWithUsage(after)}`
            : "Another plan",
        },
      ];
    case "none":
      return [
        { label: "Price", value: priceWithUsage(currentPlan) },
        ...(periodEnd && current.monthlyPrice > 0
          ? [{ label: "Renews", value: periodEnd }]
          : []),
      ];
  }
}
