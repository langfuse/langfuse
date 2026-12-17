import { type ReactNode, useState } from "react";
import { DeleteMonitorDialogController } from "./DeleteMonitorDialogController";
import { formatMonitorActionError } from "@/src/features/monitors/fns/formatMonitorActionError";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";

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
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const hasAccess = useHasProjectAccess({ projectId, scope: "alerts:CUD" });
  const disabledReason = hasAccess
    ? undefined
    : "You don't have permission to delete this alert.";
  const monitorMutation = api.monitors.delete.useMutation({
    onSuccess: () => {
      setDeleteError(null);
      utils.monitors.invalidate();
    },
    onError: (error) => {
      reportTrpcErrorWithoutToast(error, "monitors");
      setDeleteError(
        formatMonitorActionError(
          error,
          "Couldn't delete the alert. Try again.",
        ),
      );
    },
  });

  return (
    <DeleteMonitorDialogController
      monitorName={monitorName}
      disabled={!hasAccess}
      deleting={monitorMutation.isPending || monitorMutation.isSuccess}
      error={deleteError ?? undefined}
      onAfterDismiss={() => setDeleteError(null)}
      onDelete={async () => {
        setDeleteError(null);
        try {
          await monitorMutation.mutateAsync({ id: itemId, projectId });
        } catch (error) {
          reportNonTrpcError(error, "monitors");
          setDeleteError(
            formatMonitorActionError(
              error,
              "Couldn't delete the alert. Try again.",
            ),
          );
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
            setDeleteError(null);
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
