import { useState } from "react";
import { useIngestionLimitsEnabled } from "@/src/features/ingestion-limits/hooks/useIngestionLimitsEnabled";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { Button } from "@/src/components/ui/button";
import { Plus } from "@langfuse/icons";
import { SPEND_ALERTS_SECTION_ID } from "@/src/ee/features/billing/constants";
import { ConnectedSpendAlertsTable } from "./ConnectedSpendAlertsTable";
import { ConnectedSpendAlertDialogController } from "./ConnectedSpendAlertDialogController";

interface SpendAlertsSectionProps {
  orgId: string;
}

export function SpendAlertsSection({ orgId }: SpendAlertsSectionProps) {
  const ingestionLimitsEnabled = useIngestionLimitsEnabled(orgId);
  const [refetchTrigger, setRefetchTrigger] = useState(0);

  return (
    <ConnectedSpendAlertDialogController
      orgId={orgId}
      onSuccess={() => setRefetchTrigger((prev) => prev + 1)}
    >
      {({ openDialog }) => (
        <div className="space-y-2" id={SPEND_ALERTS_SECTION_ID}>
          <div className="flex items-center justify-between pt-4">
            <div>
              <h3 className="font-bold">Spend Alerts</h3>
              <p className="text-muted-foreground max-w-prose text-sm">
                Get notified when your organization&apos;s spending exceeds
                configured thresholds. Alerts may be delayed by up to 90
                minutes.
              </p>
              {ingestionLimitsEnabled && (
                <p className="text-muted-foreground max-w-prose text-sm">
                  Alerts do not stop ingestion. To cap usage,{" "}
                  <InlineButton
                    text="configure ingestion limits"
                    href={`/organization/${orgId}/settings/ingestion-limits`}
                  />
                  .
                </p>
              )}
            </div>

            <Button onClick={() => openDialog({ mode: "create" })}>
              <Plus size="base" __rawClassName="mr-2" />
              Create Alert
            </Button>
          </div>

          <ConnectedSpendAlertsTable orgId={orgId} key={refetchTrigger} />
        </div>
      )}
    </ConnectedSpendAlertDialogController>
  );
}
