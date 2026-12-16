import { useMemo, type ComponentProps } from "react";
import { type Plan } from "@langfuse/shared";
import { api } from "@/src/utils/api";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { SpendAlertsTable } from "./SpendAlertsTable";
import { ConnectedSpendAlertDialogController } from "./ConnectedSpendAlertDialogController";
import { ConnectedDeleteSpendAlertDialogController } from "./ConnectedDeleteSpendAlertDialogController";

export function ConnectedSpendAlertsTable({
  orgId,
  alertType = "SPEND",
  plan,
}: {
  orgId: string;
  alertType?: "SPEND" | "UNITS";
  plan?: Plan;
}) {
  const hasAccess = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "langfuseCloudBilling:CRUD",
  });
  const {
    data: spendAlerts,
    isLoading,
    isError,
    error,
    refetch,
  } = api.spendAlerts.getSpendAlerts.useQuery(
    { orgId },
    { enabled: hasAccess },
  );

  const data = useMemo<ComponentProps<typeof SpendAlertsTable>["data"]>(() => {
    if (isLoading) return { status: "loading" };
    if (isError) return { status: "error", error: error.message };
    return {
      status: "success",
      data: (spendAlerts ?? []).map((alert) => ({
        id: alert.id,
        title: alert.title,
        type: alert.type,
        threshold:
          alert.type === "UNITS"
            ? (alert.thresholdUnits ?? 0)
            : parseFloat(alert.threshold.toString()),
        triggeredAt: alert.triggeredAt,
      })),
    };
  }, [isLoading, isError, error, spendAlerts]);

  return (
    <ConnectedDeleteSpendAlertDialogController
      orgId={orgId}
      onSuccess={() => {
        refetch();
      }}
    >
      {({ openDialog: openDeleteDialog }) => (
        <ConnectedSpendAlertDialogController
          orgId={orgId}
          alertType={alertType}
          plan={plan}
          onSuccess={() => {
            refetch();
          }}
        >
          {({ openDialog }) => (
            <SpendAlertsTable
              data={data}
              alertType={alertType}
              onEdit={(id) => {
                const alert = spendAlerts?.find((alert) => alert.id === id);
                if (!alert) return;
                openDialog({ mode: "edit", alert });
              }}
              onDelete={openDeleteDialog}
            />
          )}
        </ConnectedSpendAlertDialogController>
      )}
    </ConnectedDeleteSpendAlertDialogController>
  );
}
