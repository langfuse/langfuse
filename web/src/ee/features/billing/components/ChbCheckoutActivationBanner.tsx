// Langfuse Cloud only
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/router";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { CHB_CHECKOUT_RETURN_QUERY } from "@/src/ee/features/billing/constants";

import {
  useBillingInformation,
  useRefreshChbBillingState,
} from "./useBillingInformation";

const POLL_INTERVAL_MS = 3_000;
// The webhook usually attaches the plan 20-30s after the user is back, so
// 90s of polling covers it with margin before the banner hands over to the
// user.
const MAX_POLLS = 30;

type ActivationPoll = { hasAttachedPlan: boolean; polls: number };

type ChbCheckoutActivation = {
  state: "activating" | "activated" | "unconfirmed";
  planLabel: string;
  isChecking: boolean;
  checkAgain: () => void;
  dismiss: () => void;
};

/**
 * Covers the gap between returning from ClickHouse Billing checkout and the
 * webhook that attaches the plan. Until it lands the session still reads the
 * previous plan, so this re-reads the billing state until the plan arrives.
 * Null when the page was not reached from a CHB checkout.
 *
 * CHB returns to the same URL whether or not the user paid, so "unconfirmed"
 * after the polling window is not a failure: it is also what an abandoned
 * checkout looks like.
 */
export const useChbCheckoutActivation = (): ChbCheckoutActivation | null => {
  const router = useRouter();
  const { organization, planLabel } = useBillingInformation();
  const refreshChbBillingState = useRefreshChbBillingState(organization?.id);

  const chb = organization?.cloudConfig?.clickhouse;
  const returnedFromCheckout =
    router.query[CHB_CHECKOUT_RETURN_QUERY.key] ===
    CHB_CHECKOUT_RETURN_QUERY.value;
  const isActivating =
    returnedFromCheckout &&
    Boolean(chb?.organizationId) &&
    !chb?.attachedPlanId;

  const activation = useQuery({
    queryKey: ["billing", "chbCheckoutActivation", organization?.id],
    queryFn: async ({ client, queryKey }): Promise<ActivationPoll> => {
      const previous = client.getQueryData<ActivationPoll>(queryKey);
      return {
        hasAttachedPlan: await refreshChbBillingState(),
        polls: (previous?.polls ?? 0) + 1,
      };
    },
    enabled: isActivating,
    refetchInterval: (query) =>
      query.state.data?.hasAttachedPlan ||
      (query.state.data?.polls ?? 0) >= MAX_POLLS
        ? false
        : POLL_INTERVAL_MS,
    refetchOnWindowFocus: false,
    retry: false,
    gcTime: 0,
    meta: { toastOperation: "billing_checkout.complete" },
  });

  if (!returnedFromCheckout || !chb?.organizationId) return null;

  let state: ChbCheckoutActivation["state"] = "activating";
  if (chb.attachedPlanId) state = "activated";
  else if ((activation.data?.polls ?? 0) >= MAX_POLLS) state = "unconfirmed";

  return {
    state,
    planLabel,
    isChecking: activation.isFetching,
    checkAgain: () => activation.refetch(),
    dismiss: () => {
      const query = { ...router.query };
      delete query[CHB_CHECKOUT_RETURN_QUERY.key];
      router.replace({ pathname: router.pathname, query }, undefined, {
        shallow: true,
      });
    },
  };
};

export const ChbCheckoutActivationBanner = ({
  activation,
}: {
  activation: ChbCheckoutActivation;
}) => {
  if (activation.state === "activated") {
    return (
      <Banner
        variant="success"
        title="Plan activated"
        onDismiss={activation.dismiss}
      >
        {`Your ${activation.planLabel} plan is active.`}
      </Banner>
    );
  }

  if (activation.state === "unconfirmed") {
    return (
      <Banner
        variant="warning"
        title="Payment not confirmed yet"
        onDismiss={activation.dismiss}
        actions={[
          {
            text: "Check again",
            onClick: activation.checkAgain,
            disabled: activation.isChecking,
          },
        ]}
      >
        If you completed checkout, your plan should be active within a few
        minutes. Check again shortly, or contact support if it does not appear.
      </Banner>
    );
  }

  return (
    <Banner variant="info" title="Activating your plan">
      If you completed checkout, your plan will be active within a minute. This
      page updates automatically.
    </Banner>
  );
};
