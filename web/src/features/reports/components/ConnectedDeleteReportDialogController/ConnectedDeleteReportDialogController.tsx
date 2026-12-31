import { type ReactNode } from "react";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api } from "@/src/utils/api";

type DeleteReportTarget = {
  id: string;
  title: string;
};

export function ConnectedDeleteReportDialogController({
  projectId,
  surface,
  onAfterDelete,
  children,
}: {
  projectId: string;
  surface: "table" | "cards" | "detail";
  onAfterDelete?: (reportId: string) => void | Promise<void>;
  children: (control: {
    deleteDisabled: { reason: string } | undefined;
    openDeleteDialog: (target: DeleteReportTarget) => void;
  }) => ReactNode;
}) {
  const capture = usePostHogClientCapture();
  const utils = api.useUtils();
  const hasDeleteAccess = useHasProjectAccess({
    projectId,
    scope: "reports:CUD",
  });
  const deleteMutation = api.reports.delete.useMutation({
    meta: { silentAllErrors: true },
  });

  const deleteDisabled = hasDeleteAccess
    ? undefined
    : { reason: "You do not have permission to delete reports." };

  return (
    <ConfirmationDialogController<DeleteReportTarget>
      noCapture
      title={(report) => `Delete "${report.title}"?`}
      text="This action cannot be undone. All revisions and documents in this report will be permanently deleted."
      confirmLabel="Delete report"
      variant="destructive"
      loading={deleteMutation.isPending}
      error={deleteMutation.error?.message}
      onAfterDismiss={() => deleteMutation.reset()}
      onConfirm={async (report) => {
        await deleteMutation.mutateAsync({
          projectId,
          reportId: report.id,
        });
        capture("reports:delete", { surface });
        await utils.reports.list.invalidate({ projectId });
        await onAfterDelete?.(report.id);
      }}
    >
      {({ openDialog }) =>
        children({
          deleteDisabled,
          openDeleteDialog: openDialog,
        })
      }
    </ConfirmationDialogController>
  );
}
