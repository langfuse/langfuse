// Langfuse Cloud only

import { Card } from "@/src/components/ui/card";
import { formatBillingPeriod } from "@/src/ee/features/billing/utils/formatBillingDate";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";

import { type Plan } from "@langfuse/shared";
import type { RouterOutput } from "@/src/utils/types";

export const BillingUsageChart = ({
  usage,
  planLimit,
  plan,
}: {
  usage: Exclude<RouterOutput["cloudBilling"]["getUsage"], null> | undefined;
  /** Usage cap of an unpaid plan, shown as a progress bar. */
  planLimit: number;
  plan: Plan;
}) => {
  const usageType = usage?.usageType
    ? usage.usageType.charAt(0).toUpperCase() + usage.usageType.slice(1)
    : "Events";

  return (
    <div>
      <Card className="p-3">
        {usage !== undefined ? (
          <>
            <p className="text-muted-foreground text-sm">
              {usage.billingPeriod
                ? `Consumed ${usageType} in current billing period (${formatBillingPeriod(
                    new Date(usage.billingPeriod.start),
                    new Date(usage.billingPeriod.end),
                  )})`
                : `Consumed ${usageType} / last 30d`}
            </p>
            <div className="text-3xl font-bold">
              {formatNumber(usage.usageCount, {
                minimumFractionDigits: 0,
                maximumFractionDigits: 0,
              })}
            </div>
            {usage.billingPeriod && (
              <p className="text-muted-foreground mt-1 text-xs">
                Updated about once every 60 minutes. Totals reflect your current
                billing period and may differ from the live UTC breakdown below.
              </p>
            )}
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
