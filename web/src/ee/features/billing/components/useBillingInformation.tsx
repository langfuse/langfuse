import { useMemo } from "react";
import { useSession } from "next-auth/react";

import { useQueryOrganization } from "@/src/features/organizations/hooks";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { formatLocalIsoDate } from "@/src/fns/formatting/formatLocalIsoDate.pure";
import { type BillingProvider, type Plan, planLabels } from "@langfuse/shared";
import { stripeProducts } from "@/src/ee/features/billing/utils/stripeCatalogue";
import { mapChbPlanCodeToStripeProductId } from "@/src/ee/features/billing/utils/chbCatalogue";
import { api } from "@/src/utils/api";

type BillingCancellationInfo = {
  isCancelled: boolean;
  date: Date | null;
  formatted: string | null;
};

type BillingScheduledSwitchInfo = {
  isScheduled: boolean;
  date: Date | null;
  formatted: string | null;
  newPlanLabel: string | null;
  newPlanId: string | null;
  scheduleId: string | undefined;
  message: string | null | undefined;
};

type BillingMigrationInfo = {
  /**
   * "scheduled": Stripe bills as before until `startDate`, and billing
   * changes are paused. "switched": ClickHouse billing took over at
   * `startDate`.
   */
  status: "scheduled" | "switched";
  startDate: Date;
};

export type UseBillingInformationResult = {
  isLoading: boolean;
  organization: ReturnType<typeof useQueryOrganization>;
  planLabel: string;
  /**
   * A cancellation the organization asked for. A Stripe subscription that
   * ends at the start of a scheduled move to ClickHouse billing is the move,
   * not a cancellation, and is not reported here.
   */
  cancellation: BillingCancellationInfo | null;
  migration: BillingMigrationInfo | null;
  scheduledPlanSwitch: BillingScheduledSwitchInfo | null;
  isLegacySubscription: boolean;
  hasActiveSubscription: boolean;
  /** False while the subscription details load and when loading them failed. */
  hasSubscriptionInfo: boolean;
  hasValidPaymentMethod: boolean;
  billingProvider: BillingProvider;
  /** The current billing period, or null when the organization has none. */
  billingPeriod: { start: Date; end: Date } | null;
  /**
   * Stripe product id of the current paid plan, provider-agnostic: the real
   * product id for Stripe orgs, the mapped equivalent for CHB orgs. The plan
   * dialog keys its cards on Stripe product ids until plan-code-first inputs
   * ship.
   */
  currentProductId: string | null;
};

export const useBillingInformation = (): UseBillingInformationResult => {
  const organization = useQueryOrganization();
  const hasBillingAccess = useHasOrganizationAccess({
    organizationId: organization?.id,
    scope: "langfuseCloudBilling:CRUD",
  });
  const { data: subscriptionInfo, isLoading: isLoadingSubscriptionInfo } =
    api.cloudBilling.getSubscriptionInfo.useQuery(
      { orgId: organization?.id ?? "" },
      { enabled: Boolean(organization?.id) && hasBillingAccess },
    );

  const planLabel = useMemo(() => {
    if (organization?.plan) {
      return planLabels[organization.plan as Plan];
    }
    return planLabels["cloud:hobby"];
  }, [organization]);

  const migrationConfig = organization?.cloudConfig?.migration;
  const migration = useMemo<BillingMigrationInfo | null>(
    () =>
      migrationConfig
        ? {
            status: migrationConfig.status,
            startDate: new Date(migrationConfig.startDate),
          }
        : null,
    [migrationConfig],
  );

  const cancellation = useMemo<BillingCancellationInfo | null>(() => {
    const cancel = subscriptionInfo?.cancellation;
    if (!cancel) return null;
    if (
      migration?.status === "scheduled" &&
      cancel.cancelAt * 1000 === migration.startDate.getTime()
    ) {
      return null;
    }
    try {
      const date =
        typeof cancel.cancelAt === "number" && !Number.isNaN(cancel.cancelAt)
          ? new Date(cancel.cancelAt * 1000)
          : null;
      if (!date || date.getTime() <= Date.now()) return null;
      const formatted = formatLocalIsoDate(date, false, "day");
      return { isCancelled: true, date, formatted };
    } catch {
      return null;
    }
  }, [subscriptionInfo, migration]);

  const scheduledPlanSwitch = useMemo<BillingScheduledSwitchInfo | null>(() => {
    const sc = subscriptionInfo?.scheduledChange;
    if (!sc?.switchAt) return null;
    try {
      const date =
        typeof sc.switchAt === "number" && !Number.isNaN(sc.switchAt)
          ? new Date(sc.switchAt * 1000)
          : null;
      if (!date || date.getTime() <= Date.now()) return null;
      const formatted = formatLocalIsoDate(date, false, "day");
      const newPlanId = sc.newProductId;
      const product = newPlanId
        ? stripeProducts.find((p) => p.stripeProductId === newPlanId)
        : undefined;
      const newPlanLabel = product ? planLabels[product.mappedPlan] : null;
      return {
        isScheduled: true,
        date,
        formatted,
        newPlanLabel,
        newPlanId: newPlanId ?? null,
        scheduleId: sc.scheduleId,
        message: sc.message ?? null,
      };
    } catch {
      return null;
    }
  }, [subscriptionInfo]);

  // Server-resolved provider once loaded; before that, derive from the
  // session org's cloudConfig so gating does not flicker for CHB orgs.
  const billingProvider: BillingProvider =
    subscriptionInfo?.billingProvider ??
    (organization?.cloudConfig?.clickhouse?.organizationId
      ? "clickhouse"
      : "stripe");

  const chbPlanCode = organization?.cloudConfig?.clickhouse?.planCode;
  const currentProductId =
    organization?.cloudConfig?.stripe?.activeProductId ??
    (chbPlanCode ? mapChbPlanCodeToStripeProductId(chbPlanCode) : null);

  return {
    isLoading: isLoadingSubscriptionInfo,
    organization,
    planLabel,
    cancellation,
    migration,
    scheduledPlanSwitch,
    isLegacySubscription: Boolean(
      organization?.cloudConfig?.stripe?.isLegacySubscription,
    ),
    hasActiveSubscription: Boolean(
      organization?.cloudConfig?.stripe?.activeSubscriptionId ??
      organization?.cloudConfig?.clickhouse?.attachedPlanId,
    ),
    hasSubscriptionInfo: Boolean(subscriptionInfo),
    hasValidPaymentMethod: subscriptionInfo?.hasValidPaymentMethod ?? false,
    billingProvider,
    billingPeriod: subscriptionInfo?.billingPeriod
      ? {
          start: new Date(subscriptionInfo.billingPeriod.start),
          end: new Date(subscriptionInfo.billingPeriod.end),
        }
      : null,
    currentProductId,
  };
};

/**
 * Re-reads the organization's billing state after the ClickHouse Billing
 * webhook changed it behind the page. The session carries the plan and the
 * attached-plan id the billing page gates on; the billing queries carry
 * payment and period state and are refetched only once a plan is attached.
 * Resolves to the organization's refreshed ClickHouse Billing block, if any.
 */
export const useRefreshChbBillingState = (orgId: string | undefined) => {
  const { update: updateSession } = useSession();
  const utils = api.useUtils();

  return async () => {
    const session = await updateSession();
    const chb = session?.user?.organizations.find((org) => org.id === orgId)
      ?.cloudConfig?.clickhouse;
    if (chb?.attachedPlanId) await utils.cloudBilling.invalidate();
    return chb;
  };
};
