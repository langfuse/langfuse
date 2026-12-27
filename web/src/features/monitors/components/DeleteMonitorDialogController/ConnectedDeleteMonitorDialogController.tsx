import { type ReactNode } from "react";
import { DeleteMonitorDialogController } from "./DeleteMonitorDialogController";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";
import { formatInlineActionError } from "@/src/utils/formatInlineActionError";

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
      utils.monitors.invalidate();
    },
    onError: (error) => {
      reportTrpcErrorWithoutToast(error, "monitors");
    },
  });
  const deleteError = monitorMutation.error
    ? formatInlineActionError(
        monitorMutation.error,
        "Couldn't delete the alert. Try again.",
      )
    : undefined;

  return (
    <DeleteMonitorDialogController
      monitorName={monitorName}
      disabled={!hasAccess}
      deleting={monitorMutation.isPending || monitorMutation.isSuccess}
      error={deleteError}
      onAfterDismiss={() => monitorMutation.reset()}
      onDelete={async () => {
        try {
          await monitorMutation.mutateAsync({ id: itemId, projectId });
        } catch (error) {
          reportNonTrpcError(error, "monitors");
          throw error;
        }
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
            monitorMutation.reset();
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
