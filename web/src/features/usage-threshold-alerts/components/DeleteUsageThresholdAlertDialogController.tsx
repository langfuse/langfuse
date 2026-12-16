import { type ComponentProps } from "react";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { api, reportNonTrpcError } from "@/src/utils/api";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { showToast } from "@/src/features/notifications/showToast";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import { type UsageThresholdAlertTarget } from "./UsageThresholdAlertDialogController";

export function DeleteUsageThresholdAlertDialogController({
  target,
  onSuccess,
  children,
}: {
  target: UsageThresholdAlertTarget;
  onSuccess: () => void;
  children: ComponentProps<
    typeof ConfirmationDialogController<string>
  >["children"];
}) {
  const capture = usePostHogClientCapture();
  const deleteForOrg = api.usageThresholdAlerts.deleteForOrg.useMutation();
  const deleteForProject =
    api.usageThresholdAlerts.deleteForProject.useMutation();

  const isPending = deleteForOrg.isPending || deleteForProject.isPending;
  const errorMessage =
    deleteForOrg.error?.message ?? deleteForProject.error?.message;
  const toastOperation =
    target.scope === "organization"
      ? "usageThresholdAlerts.deleteForOrg"
      : "usageThresholdAlerts.deleteForProject";

  const handleDelete = async (alertId: string) => {
    try {
      if (target.scope === "organization") {
        await deleteForOrg.mutateAsync({ orgId: target.orgId, id: alertId });
        capture("usage_threshold_alert:deleted", {
          orgId: target.orgId,
          alertId,
        });
      } else {
        await deleteForProject.mutateAsync({
          projectId: target.projectId,
          id: alertId,
        });
        capture("usage_threshold_alert:deleted", {
          projectId: target.projectId,
          alertId,
        });
      }
      showSuccessToast({
        operation: toastOperation,
        title: "Usage threshold alert deleted",
        description: "",
      });
      onSuccess();
    } catch (error) {
      reportNonTrpcError(error, "usage-threshold-alerts");
      showToast({
        type: "ERROR",
        title: "Failed to delete usage threshold alert. Please try again.",
        analytics: classifyTrpcToastError(error, toastOperation),
      });
      throw error;
    }
  };

  return (
    <ConfirmationDialogController<string>
      title="Delete usage threshold alert"
      text="Are you sure you want to delete this usage threshold alert? You will no longer receive email notifications for this threshold."
      confirmLabel="Delete alert"
      variant="destructive"
      loading={isPending}
      error={errorMessage}
      onAfterDismiss={() => {
        deleteForOrg.reset();
        deleteForProject.reset();
      }}
      onConfirm={handleDelete}
    >
      {children}
    </ConfirmationDialogController>
  );
}
