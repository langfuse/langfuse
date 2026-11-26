/* eslint-disable no-nested-ternary, @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
/* eslint-disable @repo/no-abstracted-overlay-trigger */
import { useState } from "react";
import { Button } from "@/src/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/src/components/ui/dialog";
import { ActionButton } from "@/src/components/ActionButton";
import { planLabels } from "@langfuse/shared";
import { api } from "@/src/utils/api";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { showToast } from "@/src/features/notifications/showToast";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import { nanoid } from "nanoid";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";

import { formatBillingDate } from "@/src/ee/features/billing/utils/formatBillingDate";
import { hasPricingPlan } from "@/src/ee/features/billing/fns/hasPricingPlan";
import { planLimitChanges } from "@/src/ee/features/billing/fns/planLimitChanges";
import { planLineChanges } from "@/src/ee/features/billing/fns/planLineChanges";
import { stripeProducts } from "@/src/ee/features/billing/utils/stripeCatalogue";

import { PlanLossSummary } from "./PlanLossSummary";
import { useBillingInformation } from "./useBillingInformation";

export const StripeSwitchPlanButton = ({
  orgId,
  currentPlan,
  newPlanTitle,
  isLegacySubscription,
  isUpgrade,
  stripeProductId,
  onProcessing,
  processing,
}: {
  orgId: string;
  currentPlan: keyof typeof planLabels | undefined;
  newPlanTitle: string | undefined;
  isLegacySubscription: boolean;
  isUpgrade: boolean;
  stripeProductId: string;
  onProcessing: (id: string | null) => void;
  processing: boolean;
}) => {
  const [_opId, setOpId] = useState<string | null>(null);
  const capture = usePostHogClientCapture();
  const { billingPeriod, billingProvider } = useBillingInformation();
  const targetPlan = stripeProducts.find(
    (product) => product.stripeProductId === stripeProductId,
  )?.mappedPlan;
  const targetLabel =
    newPlanTitle ?? (targetPlan ? planLabels[targetPlan] : "the new plan");

  const mutChangePlan =
    api.cloudBilling.changeStripeSubscriptionProduct.useMutation({
      onSuccess: () => {
        showSuccessToast({
          operation: "billing_plan.change",
          title: "Plan changed successfully",
          description: "",
        });
        onProcessing(null);
        setOpId(null);
        setTimeout(() => window.location.reload(), 500);
      },
      onError: (error) => {
        onProcessing(null);
        setOpId(null);
        showToast({
          type: "ERROR",
          title: "Failed to change plan",
          analytics: classifyTrpcToastError(error, "billing_plan.change"),
        });
      },
    });

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) return;
        capture("billing_plan_change:confirm_opened", {
          plan: currentPlan ?? null,
          targetPlan: targetPlan ?? null,
          direction: isUpgrade ? "upgrade" : "downgrade",
          billingProvider,
        });
      }}
    >
      <DialogTrigger asChild>
        <Button className="w-full">Change plan</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="text-lg">
            Confirm Your Change: {planLabels[currentPlan ?? "cloud:hobby"]} →{" "}
            {newPlanTitle}
          </DialogTitle>
        </DialogHeader>
        <DialogBody className="text-sm">
          {isLegacySubscription ? (
            <>
              <p>
                We will end your current subscription now and start a new one
                immediately.
              </p>
              {!isUpgrade &&
              hasPricingPlan(currentPlan) &&
              hasPricingPlan(targetPlan) ? (
                <PlanLossSummary
                  lost={planLineChanges(currentPlan, targetPlan)}
                  limits={planLimitChanges(currentPlan, targetPlan)}
                  markers={{}}
                  targetLabel={targetLabel}
                />
              ) : null}
              <p>
                You will receive an invoice today that includes (1) the base fee
                for the new plan for a fresh billing period starting today and
                (2) your base-fee and usage to date on the previous
                subscription.
              </p>
              <p>
                By confirming, you accept the immediate invoice and plan
                activation starting now.
              </p>
            </>
          ) : isUpgrade ? (
            <>
              <p>
                You will be charged a prorated base fee today for the remainder
                of this billing period. Features update immediately; usage-based
                charges continue for the rest of the billing period.
              </p>
              <p>
                Example: if your plan is $199/month and you upgrade halfway
                through the month to a $499/month plan, the prorated charge is
                roughly $99.5 + $249.5 (plus taxes). Exact amounts depend on
                timing and tax.
              </p>
              <p>
                By confirming, you accept the prorated charge and immediate plan
                change.
              </p>
            </>
          ) : (
            <>
              <p>
                {planLabels[currentPlan ?? "cloud:hobby"]} runs until{" "}
                {billingPeriod
                  ? formatBillingDate(billingPeriod.end)
                  : "the end of this billing period"}
                . After that this organization moves to {newPlanTitle}.
              </p>
              {hasPricingPlan(currentPlan) && hasPricingPlan(targetPlan) ? (
                <PlanLossSummary
                  lost={planLineChanges(currentPlan, targetPlan)}
                  limits={planLimitChanges(currentPlan, targetPlan)}
                  markers={{}}
                  targetLabel={targetLabel}
                />
              ) : null}
              <p>
                No charge is made today. You stay on your current plan until the
                end of this billing period, then we switch you to the new plan.
                You can switch back anytime.
              </p>
              <p>
                Usage continues to be billed under your current plan until the
                switch. By confirming, you schedule the change at period end and
                understand features will adjust at that time.
              </p>
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <ActionButton
            onClick={() => {
              onProcessing(stripeProductId);
              // idempotency key for mutation operations with the stripe api
              let opId = _opId;
              if (!opId) {
                opId = nanoid();
                setOpId(opId);
              }
              mutChangePlan.mutate({ orgId, stripeProductId, opId });
            }}
            loading={processing}
          >
            Confirm
          </ActionButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
