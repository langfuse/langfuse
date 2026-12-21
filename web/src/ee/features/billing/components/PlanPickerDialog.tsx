import { X } from "@langfuse/icons";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { type ComponentProps, useRef, useState } from "react";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import {
  type CloudPlan,
  cloudPlans,
  pricingPlans,
} from "@/src/ee/features/billing/constants/pricingPlans";
import { defaultPickedPlan } from "@/src/ee/features/billing/fns/defaultPickedPlan";
import { planLimitChanges } from "@/src/ee/features/billing/fns/planLimitChanges";
import { planLineChanges } from "@/src/ee/features/billing/fns/planLineChanges";
import { type PlanPickerAction } from "@/src/ee/features/billing/fns/planPickerAction";
import { useLayerContainer } from "@/src/context/LayerContext/useLayerContainer.pure";
import { PopoverLayerProvider } from "@/src/context/LayerContext/PopoverLayerProvider.pure";
import { type PlanPickerSubscription } from "@/src/ee/features/billing/types/PlanPickerSubscription";

import { KeepPlanConfirmDialog } from "./KeepPlanConfirmDialog";
import { PlanChangeConfirmDialog } from "./PlanChangeConfirmDialog";
import { PlanLossSummary } from "./PlanLossSummary";
import { PlanPicker } from "./PlanPicker/PlanPicker";
import { ReactivateSubscriptionConfirmDialog } from "./ReactivateSubscriptionConfirmDialog";

type PlanChangeDirection = "upgrade" | "downgrade";

type PlanPickerDialogProps = {
  currentPlan: CloudPlan;
  /** The plan a link asked the picker to open on; used when it is above the current plan. */
  linkedPlan: CloudPlan | null;
  subscription: PlanPickerSubscription;
  isProcessing: boolean;
  onClose: () => void;
  onCheckout: (plan: CloudPlan) => void;
  onChangePlan: (plan: CloudPlan) => void;
  onKeepPlan: () => void;
  onReactivate: () => void;
  /** A person picked a plan other than their current one in the list; not called for the plan the picker opens on. */
  onAfterPickPlan: (plan: CloudPlan, direction: PlanChangeDirection) => void;
  onAfterOpenConfirm: (plan: CloudPlan, direction: PlanChangeDirection) => void;
};

type Confirming =
  | {
      kind: "change";
      plan: CloudPlan;
      change: ComponentProps<typeof PlanChangeConfirmDialog>["change"];
    }
  | { kind: "keep" }
  | { kind: "reactivate" };

type OpenConfirm = (confirming: Confirming) => void;

/**
 * The plan picker in a dialog of its own: one fixed height, so switching plans
 * never resizes it (the design system's dialog sizes to its content), with what
 * is due beside the buttons. Its button starts checkout or opens the terms of
 * the change.
 */
export function PlanPickerDialog({
  currentPlan,
  linkedPlan,
  subscription,
  isProcessing,
  onClose,
  onCheckout,
  onChangePlan,
  onKeepPlan,
  onReactivate,
  onAfterPickPlan,
  onAfterOpenConfirm,
}: PlanPickerDialogProps) {
  // Until a person picks, the picker follows the plan it opens on, also when billing details arrive after it opened.
  const [personsPick, setPersonsPick] = useState<CloudPlan | null>(null);
  const pickedPlan =
    personsPick ??
    defaultPickedPlan(currentPlan, subscription.pending, linkedPlan);
  const container = useLayerContainer("modal");
  const contentRef = useRef<HTMLDivElement>(null);
  const [popoverContainer, setPopoverContainer] =
    useState<HTMLDivElement | null>(null);

  // A trial has no row of its own, so its name comes from the subscription.
  const currentName =
    subscription.trialPlanName ?? pricingPlans[currentPlan].name;
  const directionTo = (plan: CloudPlan): PlanChangeDirection =>
    cloudPlans.indexOf(plan) > cloudPlans.indexOf(currentPlan)
      ? "upgrade"
      : "downgrade";

  const openChangeConfirm = (
    openConfirm: OpenConfirm,
    change: Extract<Confirming, { kind: "change" }>["change"],
  ) => {
    openConfirm({ kind: "change", plan: pickedPlan, change });
    onAfterOpenConfirm(pickedPlan, directionTo(pickedPlan));
  };

  const runPrimaryAction = (
    action: PlanPickerAction,
    openConfirm: OpenConfirm,
  ) => {
    switch (action) {
      case "checkout":
        return onCheckout(pickedPlan);
      case "upgrade":
      case "downgrade":
      case "switch-now":
        return openChangeConfirm(openConfirm, action);
      case "keep":
        return openConfirm({ kind: "keep" });
      case "reactivate":
        return openConfirm({ kind: "reactivate" });
      case "none":
      case "scheduled":
      case "payment-method-required":
        return;
    }
  };

  const confirmDialog = (state: Confirming) => {
    switch (state.kind) {
      case "change":
        return (
          <PlanChangeConfirmDialog
            change={state.change}
            currentPlanName={currentName}
            newPlanName={pricingPlans[state.plan].name}
            loss={
              directionTo(state.plan) === "downgrade" ? (
                <PlanLossSummary
                  lost={planLineChanges(currentPlan, state.plan)}
                  limits={planLimitChanges(currentPlan, state.plan)}
                  markers={{}}
                  targetLabel={pricingPlans[state.plan].name}
                />
              ) : null
            }
            isProcessing={isProcessing}
            onConfirm={() => onChangePlan(state.plan)}
          />
        );
      case "keep":
        return (
          <KeepPlanConfirmDialog
            isProcessing={isProcessing}
            onConfirm={onKeepPlan}
          />
        );
      case "reactivate":
        return (
          <ReactivateSubscriptionConfirmDialog
            isProcessing={isProcessing}
            onConfirm={onReactivate}
          />
        );
    }
  };

  return (
    <DialogPrimitive.Portal container={container}>
      <DialogPrimitive.Overlay className="fixed inset-0 bg-black/25 dark:bg-black/45" />
      <DialogPrimitive.Content
        ref={contentRef}
        aria-describedby={undefined}
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => {
          const picked = contentRef.current?.querySelector<HTMLElement>(
            '[role="radio"][data-state="checked"]',
          );
          if (!picked) return;
          event.preventDefault();
          picked.focus();
        }}
        className="bg-modal fixed top-0 left-0 flex h-dvh w-full flex-col shadow-lg sm:top-[50%] sm:left-[50%] sm:h-[46rem] sm:max-h-[90vh] sm:max-w-[60rem] sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-lg"
      >
        <div className="isolate flex min-h-0 flex-1 flex-col overflow-hidden text-sm sm:rounded-lg">
          <header className="flex shrink-0 items-center justify-between gap-4 px-5 pt-4 pb-3">
            <DialogPrimitive.Title className="text-lg leading-none font-bold tracking-tight">
              Change plan
            </DialogPrimitive.Title>
            <div className="flex items-center gap-3">
              <DialogPrimitive.Close className="ring-offset-background focus-visible:ring-ring hover:bg-accent text-muted-foreground hover:text-foreground inline-flex size-7 items-center justify-center rounded-md focus:outline-hidden focus-visible:ring-1">
                <X size="base" aria-hidden />
                <span className="sr-only">Close</span>
              </DialogPrimitive.Close>
            </div>
          </header>
          <PopoverLayerProvider container={popoverContainer}>
            <DialogController<Confirming>
              renderDialog={({ state }) => confirmDialog(state)}
            >
              {({ openDialog }) => (
                <PlanPicker
                  currentPlan={currentPlan}
                  pickedPlan={pickedPlan}
                  subscription={subscription}
                  isPrimaryActionLoading={isProcessing}
                  onPrimaryAction={(action) =>
                    runPrimaryAction(action, openDialog)
                  }
                  onClose={onClose}
                  onPickPlan={(plan) => {
                    if (plan === pickedPlan) return;
                    setPersonsPick(plan);
                    if (plan !== currentPlan)
                      onAfterPickPlan(plan, directionTo(plan));
                  }}
                />
              )}
            </DialogController>
          </PopoverLayerProvider>
        </div>
        <div
          className="isolate"
          data-layer="popover"
          ref={setPopoverContainer}
        />
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
