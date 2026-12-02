/* eslint-disable no-nested-ternary */
// Langfuse Cloud only

import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import Header from "@/src/components/layouts/header";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";
import { useRouter } from "next/router";
import { Banner } from "@/src/components/design-system/Banner/Banner";

import { BillingUsageChart } from "./BillingUsageChart";
import { BillingActionButtons } from "./BillingActionButtons";
import { BillingScheduleNotification } from "./BillingScheduleNotification";
import {
  ChbCheckoutActivationBanner,
  useChbCheckoutActivation,
} from "./ChbCheckoutActivationBanner";
import { ConnectedBillingInvoiceTable } from "./ConnectedBillingInvoiceTable";
import { BillingDiscountView } from "./BillingDiscountView";
import { BillingPlanPeriodView } from "@/src/ee/features/billing/components/BillingPlanPeriodView";
import { useIsCloudBillingAvailable } from "@/src/ee/features/billing/utils/isCloudBilling";
import { SpendAlertsSection } from "./SpendAlerts/SpendAlertsSection";
import { useBillingInformation } from "./useBillingInformation";
import { api } from "@/src/utils/api";
import { OrganizationUsageBreakdown } from "@/src/features/organization-usage/components/OrganizationUsageBreakdown";
import { MAX_EVENTS_FREE_PLAN } from "@/src/ee/features/billing/constants";
import { ENTERPRISE_TRIAL_UNIT_LIMIT } from "@langfuse/shared";

export const BillingSettings = () => {
  const router = useRouter();
  const orgId = router.query.organizationId as string | undefined;
  const hasAccess = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "langfuseCloudBilling:CRUD",
  });

  const isCloudBillingAvailable = useIsCloudBillingAvailable();
  const isCloudBillingEntitled = useHasEntitlement("cloud-billing");
  const isSpendAlertEntitled = useHasEntitlement("cloud-spend-alerts");
  const {
    organization,
    billingProvider,
    hasActiveSubscription,
    planLabel,
    cancellation,
    scheduledPlanSwitch,
  } = useBillingInformation();
  const chbCheckoutActivation = useChbCheckoutActivation();
  const usage = api.cloudBilling.getUsage.useQuery(
    { orgId: organization?.id ?? "" },
    {
      enabled: Boolean(
        organization &&
        isCloudBillingAvailable &&
        isCloudBillingEntitled &&
        hasAccess,
      ),
      trpc: {
        context: {
          skipBatch: true,
        },
      },
    },
  );
  const showBillingDiscount = Boolean(
    organization?.cloudConfig?.stripe?.activeSubscriptionId &&
    billingProvider !== "clickhouse",
  );

  if (!hasAccess) {
    return (
      <Banner title="Access denied">
        You do not have permission to view the billing settings of this
        organization.
      </Banner>
    );
  }

  return (
    <div>
      {cancellation ? (
        <BillingScheduleNotification
          type="cancellation"
          planLabel={planLabel}
          cancellation={cancellation}
        />
      ) : scheduledPlanSwitch ? (
        <BillingScheduleNotification
          type="scheduled-plan-switch"
          planLabel={planLabel}
          scheduledPlanSwitch={scheduledPlanSwitch}
        />
      ) : null}

      <Header title="Usage & Billing" />
      <div className="space-y-6">
        {chbCheckoutActivation && (
          <ChbCheckoutActivationBanner activation={chbCheckoutActivation} />
        )}
        {organization?.plan === "cloud:enterprise-trial" &&
          organization.cloudConfig?.enterpriseTrial && (
            <Banner variant="info" title="Enterprise trial">
              {`Your enterprise trial ends on ${new Date(
                organization.cloudConfig.enterpriseTrial.endsAt,
              ).toLocaleDateString("en-US", {
                year: "numeric",
                month: "long",
                day: "numeric",
              })}. Upgrade to a paid plan to keep Enterprise features and ingest without the trial limit.`}
            </Banner>
          )}
        {usage.data !== null && (
          <BillingUsageChart
            usage={usage.data}
            planLimit={
              organization?.plan === "cloud:enterprise-trial"
                ? ENTERPRISE_TRIAL_UNIT_LIMIT
                : (organization?.cloudConfig?.monthlyObservationLimit ??
                  MAX_EVENTS_FREE_PLAN)
            }
            plan={organization?.plan ?? "cloud:hobby"}
          />
        )}
        {organization && <OrganizationUsageBreakdown orgId={organization.id} />}
        <BillingPlanPeriodView />
        {showBillingDiscount && organization && (
          <BillingDiscountView
            orgId={organization.id}
            hasStripeCustomer={Boolean(
              organization.cloudConfig?.stripe?.customerId,
            )}
          />
        )}
        <BillingActionButtons />
        {isCloudBillingAvailable &&
          organization &&
          Boolean(
            organization.cloudConfig?.stripe?.customerId ??
            organization.cloudConfig?.clickhouse?.organizationId,
          ) && <ConnectedBillingInvoiceTable key={organization.id} />}
        {isSpendAlertEntitled && orgId && hasActiveSubscription && (
          <SpendAlertsSection orgId={orgId} />
        )}
      </div>
    </div>
  );
};
