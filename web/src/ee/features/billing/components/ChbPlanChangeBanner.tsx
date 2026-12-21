// Langfuse Cloud only
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/router";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { CHB_PLAN_CHANGE_QUERY_KEY } from "@/src/ee/features/billing/constants";
import {
  type ChbPlanChangeState,
  chbPlanChangeState,
} from "@/src/ee/features/billing/fns/chbPlanChangeState";
import {
  CHB_ACTIVATION_MAX_POLLS,
  CHB_ACTIVATION_POLL_INTERVAL_MS,
} from "@/src/ee/features/billing/utils/chbCheckoutActivation";

import {
  useBillingInformation,
  useRefreshChbBillingState,
} from "./useBillingInformation";

type ChbPlanChange = {
  state: ChbPlanChangeState;
  planLabel: string;
  isChecking: boolean;
  checkAgain: () => void;
  dismiss: () => void;
};

/**
 * Covers the gap between an immediate ClickHouse Billing plan change and the
 * webhook that moves the organization to the new plan: re-reads the billing
 * state until the session shows the plan the change asked for. Null when the
 * page was not reached from such a change.
 */
export const useChbPlanChange = (): ChbPlanChange | null => {
  const router = useRouter();
  const { organization, planLabel } = useBillingInformation();
  const refreshChbBillingState = useRefreshChbBillingState(organization?.id);

  const rawTarget = router.query[CHB_PLAN_CHANGE_QUERY_KEY];
  const targetPlan = typeof rawTarget === "string" ? rawTarget : null;
  const isTargetReached =
    targetPlan !== null && organization?.plan === targetPlan;

  const poll = useQuery({
    queryKey: ["billing", "chbPlanChange", organization?.id, targetPlan],
    queryFn: async ({ client, queryKey }) => {
      // A failed refresh still counts as a try, so the wait always ends after the polling window.
      await refreshChbBillingState().catch(() => undefined);
      return (client.getQueryData<number>(queryKey) ?? 0) + 1;
    },
    enabled: targetPlan !== null && Boolean(organization) && !isTargetReached,
    refetchInterval: (query) =>
      (query.state.data ?? 0) >= CHB_ACTIVATION_MAX_POLLS
        ? false
        : CHB_ACTIVATION_POLL_INTERVAL_MS,
    refetchOnWindowFocus: false,
    retry: false,
    gcTime: 0,
  });

  if (targetPlan === null || !organization) return null;
  const state = chbPlanChangeState({
    isTargetReached,
    polls: poll.data ?? 0,
    isPolling: poll.isFetching,
  });
  if (!state) return null;

  return {
    state,
    planLabel,
    isChecking: poll.isFetching,
    checkAgain: () => poll.refetch(),
    dismiss: () => {
      const query = { ...router.query };
      delete query[CHB_PLAN_CHANGE_QUERY_KEY];
      router.replace({ pathname: router.pathname, query }, undefined, {
        shallow: true,
      });
    },
  };
};

export const ChbPlanChangeBanner = ({ change }: { change: ChbPlanChange }) => {
  if (change.state === "activated") {
    return (
      <Banner variant="success" title="Plan changed" onDismiss={change.dismiss}>
        {`Your ${change.planLabel} plan is active.`}
      </Banner>
    );
  }

  if (change.state === "unconfirmed") {
    return (
      <Banner
        variant="warning"
        title="Plan change not confirmed yet"
        onDismiss={change.dismiss}
        actions={[
          {
            text: "Check again",
            onClick: change.checkAgain,
            disabled: change.isChecking,
          },
        ]}
      >
        Your new plan should be active within a few minutes. Check again
        shortly, or contact support if it is still not active.
      </Banner>
    );
  }

  return (
    <Banner variant="info" title="Changing your plan">
      Your new plan will be active within a minute. This page updates
      automatically.
    </Banner>
  );
};
