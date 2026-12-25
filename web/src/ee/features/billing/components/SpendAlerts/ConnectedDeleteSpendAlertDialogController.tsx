import { type ComponentProps } from "react";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";
import { formatActionError } from "@/src/features/rbac/fns/formatActionError";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";

export function ConnectedDeleteSpendAlertDialogController({
  orgId,
  onSuccess,
  children,
}: {
  orgId: string;
  onSuccess: () => void;
  children: ComponentProps<
    typeof ConfirmationDialogController<string>
  >["children"];
}) {
  const capture = usePostHogClientCapture();

  const deleteMutation = api.spendAlerts.deleteSpendAlert.useMutation({
    onError: (error) => reportTrpcErrorWithoutToast(error, "billing"),
  });

  const handleDelete = async (alertId: string) => {
    try {
      await deleteMutation.mutateAsync({
        orgId,
        id: alertId,
      });
      capture("spend_alert:deleted", {
        orgId,
        alertId,
      });
      onSuccess();
    } catch (error) {
      reportNonTrpcError(error, "billing");
      throw error;
    }
  };

  return (
    <ConfirmationDialogController<string>
      title="Delete Spend Alert"
      text="Are you sure you want to delete this spend alert? This action cannot be undone and you will no longer receive notifications for this threshold."
      confirmLabel="Delete Alert"
      variant="destructive"
      loading={deleteMutation.isPending}
      error={
        deleteMutation.error
          ? formatActionError(
              deleteMutation.error,
              "Couldn't delete spend alert. Try again.",
            )
          : undefined
      }
      onAfterDismiss={deleteMutation.reset}
      onConfirm={handleDelete}
    >
      {children}
    </ConfirmationDialogController>
  );
}
