import { type ReactNode } from "react";
import { DeleteMonitorDialogController } from "./DeleteMonitorDialogController";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api } from "@/src/utils/api";

export function ConnectedDeleteMonitorDialogController({
  itemId,
  monitorName,
  projectId,
  children,
}: {
  itemId: string;
  monitorName: string;
  projectId: string;
  children: (control: {
    openDialog: () => void;
    disabledReason?: string;
  }) => ReactNode;
}) {
  const utils = api.useUtils();
  const capture = usePostHogClientCapture();
  const hasAccess = useHasProjectAccess({ projectId, scope: "alerts:CUD" });
  const disabledReason = hasAccess
    ? undefined
    : "You don't have permission to delete this alert.";
  const monitorMutation = api.monitors.delete.useMutation({
    onSuccess: () => {
      showSuccessToast({
        operation: "monitor.delete",
        title: "Alert deleted",
        description: "The alert has been deleted successfully",
      });
      utils.monitors.invalidate();
    },
  });

  return (
    <DeleteMonitorDialogController
      monitorName={monitorName}
      disabled={!hasAccess}
      deleting={monitorMutation.isPending || monitorMutation.isSuccess}
      onDelete={async () => {
        await monitorMutation.mutateAsync({ id: itemId, projectId });
        capture("monitors:delete_monitor_button_click", {
          source: "table-single-row",
        });
      }}
    >
      {({ openDialog }) =>
        children({
          disabledReason,
          openDialog: () => {
            if (!hasAccess) return;
            capture("monitors:delete_form_open", {
              source: "table-single-row",
            });
            openDialog();
          },
        })
      }
    </DeleteMonitorDialogController>
  );
}
