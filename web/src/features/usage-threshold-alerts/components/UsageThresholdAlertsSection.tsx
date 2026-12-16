import { useMemo, type ComponentProps } from "react";
import { Plus } from "@langfuse/icons";
import { Button } from "@/src/components/ui/button";
import {
  UsageThresholdAlertsTable,
  type UsageThresholdAlertRow,
} from "./UsageThresholdAlertsTable";
import {
  UsageThresholdAlertDialogController,
  type UsageThresholdAlertTarget,
} from "./UsageThresholdAlertDialogController";
import { DeleteUsageThresholdAlertDialogController } from "./DeleteUsageThresholdAlertDialogController";

export function UsageThresholdAlertsSection({
  target,
  description,
  showScopeColumn,
  canCreate,
  canManage,
  alerts,
  isLoading,
  isError,
  errorMessage,
  onMutated,
}: {
  target: UsageThresholdAlertTarget;
  description: string;
  showScopeColumn: boolean;
  canCreate: boolean;
  canManage: boolean;
  alerts: UsageThresholdAlertRow[] | undefined;
  isLoading: boolean;
  isError: boolean;
  errorMessage?: string;
  onMutated: () => void;
}) {
  const tableData = useMemo<
    ComponentProps<typeof UsageThresholdAlertsTable>["data"]
  >(() => {
    if (isLoading) return { status: "loading" };
    if (isError)
      return {
        status: "error",
        error: errorMessage ?? "Failed to load usage threshold alerts",
      };
    return {
      status: "success",
      data: alerts ?? [],
    };
  }, [isLoading, isError, errorMessage, alerts]);

  return (
    <DeleteUsageThresholdAlertDialogController
      target={target}
      onSuccess={onMutated}
    >
      {({ openDialog: openDeleteDialog }) => (
        <UsageThresholdAlertDialogController
          target={target}
          onSuccess={onMutated}
        >
          {({ openDialog }) => (
            <div className="flex flex-col gap-2" id="usage-threshold-alerts">
              <div className="flex items-center justify-between pt-4">
                <div>
                  <h3 className="font-bold">Usage threshold alerts</h3>
                  <p className="text-muted-foreground max-w-prose text-sm">
                    {description}
                  </p>
                </div>

                {canCreate && (
                  <Button onClick={() => openDialog({ mode: "create" })}>
                    <Plus size="base" __rawClassName="mr-2" />
                    Create alert
                  </Button>
                )}
              </div>

              <UsageThresholdAlertsTable
                data={tableData}
                showScopeColumn={showScopeColumn}
                canManage={canManage}
                onEdit={(id) => {
                  const alert = alerts?.find((item) => item.id === id);
                  if (!alert) return;
                  openDialog({ mode: "edit", alert });
                }}
                onDelete={openDeleteDialog}
              />
            </div>
          )}
        </UsageThresholdAlertDialogController>
      )}
    </DeleteUsageThresholdAlertDialogController>
  );
}
