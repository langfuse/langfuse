import { type Ref, useMemo } from "react";
import { AlertCircle, SlidersHorizontal } from "@langfuse/icons";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { Button } from "@/src/components/ui/button";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";
import { useIsCloudBillingAvailable } from "@/src/ee/features/billing/utils/isCloudBilling";
import { env } from "@/src/env.mjs";
import { hasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { api } from "@/src/utils/api";

export function useMonthlyIngestionLimitBanner() {
  const session = useSession();
  const { organization } = useQueryProjectOrOrganization();
  const isCloudBilling = useIsCloudBillingAvailable();

  const canManageBilling = useMemo(
    () =>
      organization
        ? hasOrganizationAccess({
            session: session.data,
            organizationId: organization.id,
            scope: "langfuseCloudBilling:CRUD",
          })
        : false,
    [organization, session.data],
  );

  const isBlocked = Boolean(
    isCloudBilling &&
    session.status === "authenticated" &&
    session.data?.environment.cloudIngestionLimitEnforcementEnabled === true &&
    organization &&
    organization.cloudMonthlyIngestionLimitState === "BLOCKED",
  );

  const liveLimit = api.cloudBilling.getMonthlyIngestionLimit.useQuery(
    { orgId: organization?.id ?? "" },
    {
      enabled: isBlocked && canManageBilling && Boolean(organization?.id),
    },
  );

  if (!isBlocked || !organization) {
    return null;
  }

  // Usage and limit are only present for roles with billing usage access.
  return {
    organizationName: organization.name,
    currentUsage:
      liveLimit.data?.currentCycleUsage ??
      organization.cloudCurrentCycleUsage ??
      undefined,
    monthlyLimit:
      liveLimit.data?.monthlyIngestionLimit ??
      organization.cloudMonthlyIngestionLimit ??
      undefined,
    billingSettingsHref: canManageBilling
      ? `${env.NEXT_PUBLIC_BASE_PATH ?? ""}/organization/${organization.id}/settings/billing`
      : undefined,
  };
}

export function MonthlyIngestionLimitBanner({
  organizationName,
  currentUsage,
  monthlyLimit,
  billingSettingsHref,
  ref,
}: {
  organizationName: string;
  currentUsage?: number;
  monthlyLimit?: number;
  billingSettingsHref?: string;
  ref?: Ref<HTMLDivElement>;
}) {
  const hasNumbers = currentUsage !== undefined && monthlyLimit !== undefined;
  const usage = hasNumbers
    ? formatNumber(currentUsage, {
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
      })
    : "";
  const limit = hasNumbers
    ? formatNumber(monthlyLimit, {
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
      })
    : "";

  return (
    <div
      ref={ref}
      className="bg-destructive text-destructive-foreground flex w-full flex-col gap-1 px-4 py-1.5 sm:flex-row sm:items-center sm:gap-3 sm:py-1"
      role="alert"
      aria-live="polite"
    >
      <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
        <AlertCircle size="base" __rawClassName="mt-0.5 sm:mt-0" />
        <p className="min-w-0 text-sm wrap-break-word">
          <span className="font-bold">Ingestion suspended:</span>{" "}
          {hasNumbers
            ? `Organization '${organizationName}' reached its monthly ingestion cap of ${limit} units (${usage} used). `
            : `Organization '${organizationName}' reached its monthly ingestion cap. `}
          {billingSettingsHref
            ? "Raise or remove the cap in Usage & Billing to resume ingestion. "
            : "Ask an organization owner to raise or remove the cap to resume ingestion. "}
          <a
            href="https://langfuse.com/faq/all/unwanted-http-database-spans#reduce-billable-units"
            target="_blank"
            rel="noopener"
            className="underline"
          >
            Find and drop non-LLM spans
          </a>
        </p>
      </div>
      {billingSettingsHref && (
        <Button
          size="sm"
          variant="ghost"
          asChild
          className="shrink-0 self-end sm:self-auto"
        >
          <Link href={billingSettingsHref}>
            <SlidersHorizontal
              size="base"
              color="default"
              __rawClassName="mr-2"
            />
            Manage cap
          </Link>
        </Button>
      )}
    </div>
  );
}
