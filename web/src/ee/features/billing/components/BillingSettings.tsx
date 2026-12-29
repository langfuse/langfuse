/* eslint-disable no-nested-ternary */
// Langfuse Cloud only

import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import Header from "@/src/components/layouts/header";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";
import { useLock } from "@/src/features/plan-locks/hooks";
import { LockedPage } from "@/src/features/plan-locks/components/LockedPage/LockedPage";
import { useRouter } from "next/router";
import { Banner } from "@/src/components/design-system/Banner/Banner";

import { BillingUsageChart } from "./BillingUsageChart";
import { BillingPlanCard } from "./BillingPlanCard";
import { BillingMigrationNotice } from "./BillingMigrationNotice";
import { BillingScheduleNotification } from "./BillingScheduleNotification";
import {
  ChbCheckoutActivationBanner,
  useChbCheckoutActivation,
} from "./ChbCheckoutActivationBanner";
import { ChbPlanChangeBanner, useChbPlanChange } from "./ChbPlanChangeBanner";
import { ConnectedBillingInvoiceTable } from "./ConnectedBillingInvoiceTable";
import { useIngestionLimitsEnabled } from "@/src/features/ingestion-limits/hooks/useIngestionLimitsEnabled";
import { useIsCloudBillingAvailable } from "@/src/ee/features/billing/utils/isCloudBilling";
import { SpendAlertsSection } from "./SpendAlerts/SpendAlertsSection";
import { useBillingInformation } from "./useBillingInformation";
import { useOpenBillingSupport } from "./useOpenBillingSupport";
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
  const spendAlertsLock = useLock("spend-alerts", { hasAccess: true });
  const {
    organization,
    billingProvider,
    hasActiveSubscription,
    planLabel,
    cancellation,
    migration,
    scheduledPlanSwitch,
  } = useBillingInformation();
  const openSupport = useOpenBillingSupport({
    organization,
    billingProvider,
  });
  const chbCheckoutActivation = useChbCheckoutActivation();
  const chbPlanChange = useChbPlanChange();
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
  const ingestionLimitsEnabled = useIngestionLimitsEnabled();
  const ingestionLimits = api.ingestionLimits.listByOrg.useQuery(
    { orgId: organization?.id ?? "" },
    {
      enabled: Boolean(ingestionLimitsEnabled && organization && hasAccess),
      // The limits only annotate the usage card, which works without them.
      meta: { silentAllErrors: true },
    },
  );
  // A promotion code would change the subscription a scheduled move ends.
  const showBillingDiscount = Boolean(
    organization?.cloudConfig?.stripe?.activeSubscriptionId &&
    billingProvider !== "clickhouse" &&
    migration?.status !== "scheduled",
  );

  if (!hasAccess) {
    return (
      <Banner title="Billing is managed by the organization owners">
        Reach out to an owner if you need to view or change the plan.
      </Banner>
    );
  }

  return (
    <div>
      {migration ? (
        <BillingMigrationNotice
          migration={migration}
          planLabel={planLabel}
          onContactSupport={() => openSupport("migration_notice")}
        />
      ) : null}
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
        {chbPlanChange && <ChbPlanChangeBanner change={chbPlanChange} />}
        <BillingPlanCard
          showDiscount={showBillingDiscount}
          isActivating={
            chbCheckoutActivation?.state === "activating" ||
            chbPlanChange?.state === "activating"
          }
        />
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
            ingestionLimits={
              organization && !ingestionLimits.isPending
                ? {
                    settingsHref: `/organization/${organization.id}/settings/ingestion-limits`,
                    orgLimits: ingestionLimits.data?.orgLimits ?? [],
                    hasProjectLimits:
                      (ingestionLimits.data?.projectLimits.length ?? 0) > 0,
                  }
                : undefined
            }
          />
        )}
        {organization && <OrganizationUsageBreakdown orgId={organization.id} />}
        {isCloudBillingAvailable &&
          organization &&
          Boolean(
            organization.cloudConfig?.stripe?.customerId ??
            organization.cloudConfig?.clickhouse?.organizationId,
          ) && <ConnectedBillingInvoiceTable key={organization.id} />}
        {isSpendAlertEntitled && orgId && hasActiveSubscription && (
          <SpendAlertsSection orgId={orgId} />
        )}
        {!isSpendAlertEntitled && (
          <div className="space-y-2 pt-4">
            <h3 className="font-bold">Spend Alerts</h3>
            <LockedPage id="spend-alerts" size="section" {...spendAlertsLock} />
          </div>
        )}
      </div>
    </div>
  );
};
