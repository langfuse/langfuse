import { type PlanPickerAction } from "@/src/ee/features/billing/fns/planPickerAction";

export type PlanPickerButtons = {
  /** The button that starts the change; null when the picked plan needs none. */
  primary: {
    label: string;
    /** Set when the change cannot start: the button is disabled and says why on hover. */
    disabledReason: string | null;
  } | null;
  closeLabel: string;
};

const PAYMENT_METHOD_REQUIRED =
  "Payment method required. Update your billing details first.";

/** The picker's two buttons for an action. The close button says what closing means when the other one changes the plan. */
export function planPickerButtons(
  action: PlanPickerAction,
  currentPlanName: string,
  pickedPlanName: string,
): PlanPickerButtons {
  const keep = `Keep ${currentPlanName}`;
  const starts = (label: string): PlanPickerButtons => ({
    primary: { label, disabledReason: null },
    closeLabel: keep,
  });

  switch (action) {
    case "none":
    case "scheduled":
      return { primary: null, closeLabel: "Close" };
    case "checkout":
      return starts("Continue to checkout");
    case "upgrade":
      return starts(`Upgrade to ${pickedPlanName}`);
    case "downgrade":
      return starts(`Downgrade to ${pickedPlanName}`);
    case "switch-now":
      return starts(`Switch to ${pickedPlanName}`);
    case "keep":
    case "reactivate":
      return {
        primary: { label: keep, disabledReason: null },
        closeLabel: "Close",
      };
    case "payment-method-required":
      return {
        primary: {
          label: `Switch to ${pickedPlanName}`,
          disabledReason: PAYMENT_METHOD_REQUIRED,
        },
        closeLabel: "Close",
      };
  }
}
