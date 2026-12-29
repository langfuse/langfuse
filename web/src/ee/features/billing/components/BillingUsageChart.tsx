// Langfuse Cloud only

import Link from "next/link";

import { Button } from "@/src/components/ui/button";
import { Card } from "@/src/components/ui/card";
import {
  formatUnits,
  INGESTION_LIMIT_INTERVALS,
  INTERVAL_LABELS,
  type IngestionLimitView,
} from "@/src/features/ingestion-limits/components/presentation/ingestionLimitDisplay";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";

import { type Plan } from "@langfuse/shared";
import type { RouterOutput } from "@/src/utils/types";

export const BillingUsageChart = ({
  usage,
  planLimit,
  plan,
  ingestionLimits,
}: {
  usage: Exclude<RouterOutput["cloudBilling"]["getUsage"], null> | undefined;
  /** Usage cap of an unpaid plan, shown as a progress bar. */
  planLimit: number;
  plan: Plan;
  /**
   * Undefined while loading, so the action does not change its label, and
   * while ingestion limits are disabled on the instance.
   */
  ingestionLimits:
    | {
        settingsHref: string;
        orgLimits: Pick<IngestionLimitView, "interval" | "limitValue">[];
        /** Whether single projects have limits, which the card does not list. */
        hasProjectLimits: boolean;
      }
    | undefined;
}) => {
  const usageType = usage?.usageType
    ? usage.usageType.charAt(0).toUpperCase() + usage.usageType.slice(1)
    : "Events";
  const orgLimits = ingestionLimits?.orgLimits ?? [];
  const orgLimitsLabel = INGESTION_LIMIT_INTERVALS.flatMap((interval) =>
    orgLimits
      .filter((limit) => limit.interval === interval)
      .map(
        (limit) =>
          `${formatUnits(limit.limitValue)} ${INTERVAL_LABELS[interval].toLowerCase()}`,
      ),
  ).join(", ");

  return (
    <div>
      <Card className="p-3">
        {usage !== undefined ? (
          <>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-muted-foreground text-sm">
                  {usage.billingPeriod
                    ? `Consumed ${usageType} in current billing period (updated about once every 60 minutes)`
                    : `Consumed ${usageType} / last 30d`}
                </p>
                <div className="text-3xl font-bold">
                  {formatNumber(usage.usageCount, {
                    minimumFractionDigits: 0,
                    maximumFractionDigits: 0,
                  })}
                </div>
                {orgLimitsLabel && (
                  <p className="text-muted-foreground mt-1 text-sm">
                    Ingestion limits: {orgLimitsLabel}
                  </p>
                )}
              </div>
              {ingestionLimits && (
                <Button variant="outline" asChild>
                  <Link href={ingestionLimits.settingsHref}>
                    {orgLimits.length > 0 || ingestionLimits.hasProjectLimits
                      ? "Manage limits"
                      : "Configure ingestion limits"}
                  </Link>
                </Button>
              )}
            </div>
            {(plan === "cloud:hobby" || plan === "cloud:enterprise-trial") && (
              <>
                <div className="mt-4 flex justify-between">
                  <span className="text-sm">{`${formatNumber((usage.usageCount / planLimit) * 100)}%`}</span>
                  <span className="text-sm">
                    Plan limit:{" "}
                    {formatNumber(planLimit, { notation: "compact" })}
                  </span>
                </div>
                <div
                  className="bg-muted mt-3 h-2 w-full overflow-hidden rounded-full"
                  role="progressbar"
                  aria-valuenow={Math.min(
                    (usage.usageCount / planLimit) * 100,
                    100,
                  )}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="bg-primary h-full rounded-full transition-all"
                    style={{
                      width: `${Math.min(
                        (usage.usageCount / planLimit) * 100,
                        100,
                      )}%`,
                    }}
                  />
                </div>
              </>
            )}
          </>
        ) : (
          <span className="text-muted-foreground text-sm">
            Loading (might take a moment) ...
          </span>
        )}
      </Card>
    </div>
  );
};
