import { type Ref } from "react";
import { AlertCircle, SlidersHorizontal } from "@langfuse/icons";
import Link from "next/link";
import { cva, type VariantProps } from "class-variance-authority";
import { Button } from "@/src/components/ui/button";
import { cn } from "@/src/utils/tailwind";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";

const ingestionLimitBannerVariants = cva(
  "flex w-full flex-col gap-1 px-4 py-1.5 sm:flex-row sm:items-center sm:gap-3 sm:py-1",
  {
    variants: {
      severity: {
        warning:
          "bg-amber-500 text-amber-950 dark:bg-amber-600 dark:text-amber-50",
        critical: "bg-destructive text-destructive-foreground",
      },
    },
    defaultVariants: {
      severity: "warning",
    },
  },
);

export type MonthlyIngestionLimitBannerViewProps = VariantProps<
  typeof ingestionLimitBannerVariants
> & {
  organizationName: string;
  currentUsage: number;
  monthlyLimit: number;
  billingSettingsHref?: string;
  ref?: Ref<HTMLDivElement>;
};

export function MonthlyIngestionLimitBannerView({
  organizationName,
  currentUsage,
  monthlyLimit,
  billingSettingsHref,
  severity,
  ref,
}: MonthlyIngestionLimitBannerViewProps) {
  const formattedUsage = formatNumber(currentUsage, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  const formattedLimit = formatNumber(monthlyLimit, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  const percent = Math.round((currentUsage / monthlyLimit) * 100);
  const isBlocked = severity === "critical";

  return (
    <div
      ref={ref}
      className={cn(ingestionLimitBannerVariants({ severity }))}
      role="alert"
      aria-live="polite"
    >
      <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
        <AlertCircle size="base" __rawClassName="mt-0.5 sm:mt-0" />
        <p className="min-w-0 text-sm wrap-break-word">
          {isBlocked ? (
            <>
              <span className="font-bold">Ingestion suspended:</span>{" "}
              {`Organization '${organizationName}' reached its monthly ingestion limit of ${formattedLimit} events (${formattedUsage} used). `}
              {billingSettingsHref
                ? "Raise or remove the limit in Usage & Billing to resume ingestion."
                : "Ask an organization owner to raise or remove the limit to resume ingestion."}
            </>
          ) : (
            <>
              <span className="font-bold">
                Monthly ingestion limit warning:
              </span>{" "}
              {`Organization '${organizationName}' has used ${formattedUsage} of ${formattedLimit} events (${percent}%). `}
              {billingSettingsHref
                ? "Manage your limit in Usage & Billing to avoid ingestion suspension."
                : "Ask an organization owner to review the limit in Usage & Billing."}
            </>
          )}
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
            Manage limit
          </Link>
        </Button>
      )}
    </div>
  );
}
