import { type PlanPickerEntry } from "@/src/ee/features/billing/utils/planDialogLink";
import { nanoid } from "nanoid";
import { useRouter } from "next/router";
import { useRef, useState } from "react";

import { useRefreshChbBillingState } from "@/src/ee/features/billing/components/useBillingInformation";
import { CHB_PLAN_CHANGE_QUERY_KEY } from "@/src/ee/features/billing/constants";
import {
  type CloudPlan,
  cloudPlans,
} from "@/src/ee/features/billing/constants/pricingPlans";
import { stripeProducts } from "@/src/ee/features/billing/utils/stripeCatalogue";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { showToast } from "@/src/features/notifications/showToast";
import { api } from "@/src/utils/api";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";

const RELOAD_DELAY_MS = 500;

const productIdOf = (plan: CloudPlan) =>
  stripeProducts.find((product) => product.mappedPlan === plan)
    ?.stripeProductId;

/**
 * The four writes of the plan picker: start checkout, change plan, remove a
 * scheduled switch, remove a scheduled cancellation. Each reloads the page on
 * success, as the billing page reads the plan at load; a ClickHouse Billing
 * upgrade instead marks the page to wait for the gateway's webhook.
 */
export function usePlanChange(
  orgId: string | undefined,
  {
    onAfterReactivate,
    currentPlan,
    isClickHouseBilled,
  }: {
    onAfterReactivate: () => void;
    currentPlan: CloudPlan;
    isClickHouseBilled: boolean;
  },
) {
  const router = useRouter();
  const refreshBillingState = useRefreshChbBillingState(orgId);
  // One idempotency key per attempt at the billing provider: kept across retries, reset when it settles.
  const opId = useRef<string | null>(null);
  const nextOpId = () => {
    if (opId.current === null) opId.current = nanoid();
    return opId.current;
  };
  const settle = () => {
    opId.current = null;
  };
  // From a write's success until the reload the confirm stays open; it stays busy, so a second click sends nothing.
  const [isReloading, setIsReloading] = useState(false);
  // Drops an earlier upgrade's wait marker first, so the reload does not wait for it again.
  const reloadSoon = () => {
    setIsReloading(true);
    setTimeout(async () => {
      if (CHB_PLAN_CHANGE_QUERY_KEY in router.query) {
        const query = { ...router.query };
        delete query[CHB_PLAN_CHANGE_QUERY_KEY];
        await router.replace({ pathname: router.pathname, query }, undefined, {
          shallow: true,
        });
      }
      window.location.reload();
    }, RELOAD_DELAY_MS);
  };
  // An immediate ClickHouse Billing upgrade while it is being sent: the plan it moves to, and who closes the picker.
  const upgradeTarget = useRef<{
    plan: CloudPlan;
    onWaiting: () => void;
  } | null>(null);
  const waitForUpgrade = (plan: CloudPlan) =>
    router.replace(
      {
        pathname: router.pathname,
        query: { ...router.query, [CHB_PLAN_CHANGE_QUERY_KEY]: plan },
      },
      undefined,
      { shallow: true },
    );

  const checkout = api.cloudBilling.createStripeCheckoutSession.useMutation({
    onSuccess: (url) => {
      settle();
      router.push(url);
    },
    onError: (error) => {
      settle();
      if (error.data?.code === "CONFLICT") {
        // Checkout was offered from a stale session: the plan is already attached. Re-read the
        // billing state so the picker shows what the organization can do now.
        refreshBillingState();
        showToast({
          type: "INFO",
          title: error.message,
          analytics: { operation: "billing_checkout.start" },
        });
        return;
      }
      showToast({
        type: "ERROR",
        title: "Failed to start checkout session",
        analytics: classifyTrpcToastError(error, "billing_checkout.start"),
      });
    },
  });

  const change = api.cloudBilling.changeStripeSubscriptionProduct.useMutation({
    onSuccess: () => {
      settle();
      const target = upgradeTarget.current;
      upgradeTarget.current = null;
      // A ClickHouse Billing upgrade is confirmed by the page's banner once the gateway answers, not by a toast now.
      if (target) {
        target.onWaiting();
        waitForUpgrade(target.plan);
        return;
      }
      // oxlint-disable-next-line typescript/no-deprecated -- Plan change triggers a full page reload.
      showSuccessToast({
        operation: "billing_plan.change",
        title: "Plan changed successfully",
        description: "",
      });
      reloadSoon();
    },
    onError: (error) => {
      settle();
      upgradeTarget.current = null;
      showToast({
        type: "ERROR",
        title: "Failed to change plan",
        analytics: classifyTrpcToastError(error, "billing_plan.change"),
      });
    },
  });

  const keep = api.cloudBilling.clearPlanSwitchSchedule.useMutation({
    onSuccess: () => {
      settle();
      // oxlint-disable-next-line typescript/no-deprecated -- Clearing scheduled plan switch triggers a full page reload.
      showSuccessToast({
        operation: "billing_plan.keep",
        title: "Kept current plan",
        description: "",
      });
      reloadSoon();
    },
    onError: (error) => {
      settle();
      showToast({
        type: "ERROR",
        title: "Failed to keep current plan",
        analytics: classifyTrpcToastError(error, "billing_plan.keep"),
      });
    },
  });

  const reactivate = api.cloudBilling.reactivateStripeSubscription.useMutation({
    onSuccess: () => {
      settle();
      // oxlint-disable-next-line typescript/no-deprecated -- Subscription reactivation triggers a full page reload.
      showSuccessToast({
        operation: "subscription.reactivate",
        title: "Subscription reactivated",
        description: "",
      });
      reloadSoon();
      // Last, so tracking can never get in the way of the reactivation.
      onAfterReactivate();
    },
    onError: (error) => {
      settle();
      showToast({
        type: "ERROR",
        title: "Failed to reactivate subscription",
        analytics: classifyTrpcToastError(error, "subscription.reactivate"),
      });
    },
  });

  return {
    isProcessing:
      isReloading ||
      checkout.isPending ||
      change.isPending ||
      keep.isPending ||
      reactivate.isPending,
    startCheckout: (plan: CloudPlan, entry?: PlanPickerEntry) => {
      const stripeProductId = productIdOf(plan);
      if (!orgId || !stripeProductId) return;
      checkout.mutate({ orgId, stripeProductId, opId: nextOpId(), entry });
    },
    /** `onWaiting` runs when a ClickHouse Billing upgrade went through and the page starts waiting for it. */
    changePlan: (
      plan: CloudPlan,
      onWaiting: () => void,
      entry?: PlanPickerEntry,
    ) => {
      const stripeProductId = productIdOf(plan);
      if (!orgId || !stripeProductId) return;
      const isUpgrade =
        cloudPlans.indexOf(plan) > cloudPlans.indexOf(currentPlan);
      upgradeTarget.current =
        isClickHouseBilled && isUpgrade ? { plan, onWaiting } : null;
      change.mutate({ orgId, stripeProductId, opId: nextOpId(), entry });
    },
    keepPlan: () => {
      if (!orgId) return;
      keep.mutate({ orgId, opId: nextOpId() });
    },
    reactivate: () => {
      if (!orgId) return;
      reactivate.mutate({ orgId, opId: nextOpId() });
    },
  };
}
