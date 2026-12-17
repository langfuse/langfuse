import { type Plan } from "@langfuse/shared";
import { useRouter } from "next/router";
import { type ReactNode } from "react";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { type CloudPlan } from "@/src/ee/features/billing/constants/pricingPlans";
import { hasPricingPlan } from "@/src/ee/features/billing/fns/hasPricingPlan";
import { usePlanChange } from "@/src/ee/features/billing/hooks/usePlanChange";
import { type PlanPickerSubscription } from "@/src/ee/features/billing/types/PlanPickerSubscription";
import { formatBillingDay } from "@/src/ee/features/billing/utils/formatBillingDate";
import {
  lockFromQuery,
  planDialogSourceFromQuery,
  planFromQuery,
  type PlanPickerEntry,
  type PlanPickerSource,
  withoutPlanDialogParams,
} from "@/src/ee/features/billing/utils/planDialogLink";
import { type LockId } from "@/src/features/plan-locks/types";
import { stripeProducts } from "@/src/ee/features/billing/utils/stripeCatalogue";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";

import { PlanPickerDialog } from "./PlanPickerDialog";
import { PlanPickerLinkOpener } from "./PlanPickerLinkOpener";
import { useBillingInformation } from "./useBillingInformation";

type PlanPickerDialogControllerProps = {
  /** No plan change can start, so the picker does not open, by click or by link. */
  isDisabled: boolean;
  children: (control: { openDialog: () => void }) => ReactNode;
};

type Billing = ReturnType<typeof useBillingInformation>;

const pendingOf = (
  billing: Pick<Billing, "cancellation" | "scheduledPlanSwitch">,
): PlanPickerSubscription["pending"] => {
  const switchTo = () => {
    const to = stripeProducts.find(
      (product) =>
        product.stripeProductId === billing.scheduledPlanSwitch?.newPlanId,
    )?.mappedPlan;
    return hasPricingPlan(to) ? to : null;
  };
  // A cancellation can sit on top of a Stripe schedule; reactivating releases both, so the picker names the switch too.
  if (billing.cancellation?.isCancelled)
    return billing.scheduledPlanSwitch
      ? { kind: "cancel", switchTo: switchTo() }
      : { kind: "cancel" };
  if (!billing.scheduledPlanSwitch) return null;
  return { kind: "switch", to: switchTo() };
};

/**
 * Opens the plan picker for the organization, from the caller's trigger or
 * from a link (?plans=open), and runs the change it ends in.
 */
export function PlanPickerDialogController({
  isDisabled,
  children,
}: PlanPickerDialogControllerProps) {
  const router = useRouter();
  const capture = usePostHogClientCapture();
  const billing = useBillingInformation();
  const { organization, billingProvider, planLabel, isLoading } = billing;
  const plan = (organization?.plan ?? null) as Plan | null;
  const eventContext = { plan, billingProvider };

  // A trial or a plan outside the Cloud plans has no row of its own: it is compared from the free plan.
  const currentPlan: CloudPlan = hasPricingPlan(plan ?? undefined)
    ? (plan as CloudPlan)
    : "cloud:hobby";

  const isClickHouseBilled = billingProvider === "clickhouse";
  const planChange = usePlanChange(organization?.id, {
    onAfterReactivate: () =>
      capture("billing_cancellation:reactivation_confirmed", eventContext),
    currentPlan,
    isClickHouseBilled,
  });
  const hasSubscription = Boolean(billing.currentProductId);
  const subscription: PlanPickerSubscription = {
    hasSubscription,
    // Only Stripe replaces a legacy subscription at once; a migrated org's leftover flag means nothing on ClickHouse billing.
    isLegacy: !isClickHouseBilled && billing.isLegacySubscription,
    hasValidPaymentMethod: billing.hasValidPaymentMethod,
    trialPlanName: plan !== null && !hasPricingPlan(plan) ? planLabel : null,
    periodEnd:
      hasSubscription && billing.billingPeriod
        ? formatBillingDay(billing.billingPeriod.end)
        : null,
    pending: hasSubscription ? pendingOf(billing) : null,
  };

  // A link opens the picker once billing has loaded, so it opens on the real plan.
  const linkSource =
    router.isReady && !isLoading && !isDisabled
      ? planDialogSourceFromQuery(router.query)
      : null;
  const capturePickerOpened = (
    { source, lockId }: PlanPickerEntry,
    linkedPlan: CloudPlan | null = null,
  ) =>
    capture("project_settings:pricing_dialog_opened", {
      source,
      plan,
      linkedPlan,
      lockId,
    });

  return (
    <DialogController<{
      source: PlanPickerSource;
      linkedPlan: CloudPlan | null;
      lockId: LockId | null;
    }>
      renderDialog={({ state, closeDialog }) => {
        const entry: PlanPickerEntry = {
          source: state.source,
          lockId: state.lockId,
        };
        return (
          <PlanPickerDialog
            onClose={closeDialog}
            currentPlan={currentPlan}
            linkedPlan={state.linkedPlan}
            subscription={subscription}
            isProcessing={planChange.isProcessing}
            onCheckout={(picked) => planChange.startCheckout(picked, entry)}
            onChangePlan={(picked) =>
              planChange.changePlan(picked, closeDialog, entry)
            }
            onKeepPlan={planChange.keepPlan}
            onReactivate={planChange.reactivate}
            onAfterPickPlan={(targetPlan, direction) =>
              capture("billing_plan_picker:plan_selected", {
                ...eventContext,
                ...entry,
                targetPlan,
                direction,
              })
            }
            onAfterOpenConfirm={(targetPlan, direction) =>
              capture("billing_plan_change:confirm_opened", {
                ...eventContext,
                ...entry,
                targetPlan,
                direction,
              })
            }
          />
        );
      }}
    >
      {({ openDialog }) => (
        <PlanPickerLinkOpener
          linkSource={linkSource}
          onOpenFromLink={(source) => {
            const linkedPlan = planFromQuery(router.query);
            const lockId =
              source === "lock" ? lockFromQuery(router.query) : null;
            openDialog({ source, linkedPlan, lockId });
            capturePickerOpened({ source, lockId }, linkedPlan);
            // The link is used up: a reload or a later close must not open the picker again.
            router.replace(
              {
                pathname: router.pathname,
                query: withoutPlanDialogParams(router.query),
                hash: window.location.hash,
              },
              undefined,
              { shallow: true },
            );
          }}
        >
          {children({
            openDialog: () => {
              openDialog({
                source: "billing_page",
                linkedPlan: null,
                lockId: null,
              });
              capturePickerOpened({ source: "billing_page", lockId: null });
            },
          })}
        </PlanPickerLinkOpener>
      )}
    </DialogController>
  );
}
