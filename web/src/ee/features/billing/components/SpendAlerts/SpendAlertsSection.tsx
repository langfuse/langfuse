import { useState } from "react";
import { type Plan } from "@langfuse/shared";
import { Button } from "@/src/components/ui/button";
import { Plus } from "@langfuse/icons";
import { SPEND_ALERTS_SECTION_ID } from "@/src/ee/features/billing/constants";
import { ConnectedSpendAlertsTable } from "./ConnectedSpendAlertsTable";
import { ConnectedSpendAlertDialogController } from "./ConnectedSpendAlertDialogController";

interface SpendAlertsSectionProps {
  orgId: string;
  alertType?: "SPEND" | "UNITS";
  currentPeriod?: { start: Date; end: Date } | null;
  plan?: Plan;
}

const formatUtcShortDate = (date: Date) =>
  new Date(date).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

const formatBillingPeriod = (period: { start: Date; end: Date }) => {
  const inclusiveEnd = new Date(
    new Date(period.end).getTime() - 24 * 60 * 60 * 1000,
  );
  return `${formatUtcShortDate(period.start)} – ${formatUtcShortDate(inclusiveEnd)}, UTC`;
};

export function SpendAlertsSection({
  orgId,
  alertType = "SPEND",
  currentPeriod = null,
  plan,
}: SpendAlertsSectionProps) {
  const [refetchTrigger, setRefetchTrigger] = useState(0);
  const isUnits = alertType === "UNITS";

  return (
    <ConnectedSpendAlertDialogController
      orgId={orgId}
      alertType={alertType}
      plan={plan}
      onSuccess={() => setRefetchTrigger((prev) => prev + 1)}
    >
      {({ openDialog }) => (
        <div className="space-y-2" id={SPEND_ALERTS_SECTION_ID}>
          <div className="flex items-center justify-between pt-4">
            <div>
              <h3 className="font-bold">
                {isUnits ? "Usage alerts" : "Spend Alerts"}
              </h3>
              <p className="text-muted-foreground max-w-prose text-sm">
                {isUnits
                  ? "Get notified by email when your organization's billable units (traces, observations, scores, and facet results) exceed configured thresholds."
                  : "Get notified when your organization's spending exceeds configured thresholds. Alerts may be delayed by up to 90 minutes."}
              </p>
              {isUnits && currentPeriod ? (
                <p className="text-muted-foreground mt-1 text-xs">
                  {`Current period: ${formatBillingPeriod(currentPeriod)}`}
                </p>
              ) : null}
            </div>

            <Button onClick={() => openDialog({ mode: "create" })}>
              <Plus size="base" __rawClassName="mr-2" />
              Create Alert
            </Button>
          </div>

          <ConnectedSpendAlertsTable
            orgId={orgId}
            alertType={alertType}
            plan={plan}
            key={refetchTrigger}
          />
        </div>
      )}
    </ConnectedSpendAlertDialogController>
  );
}
