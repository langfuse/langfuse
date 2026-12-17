import { type ReactNode } from "react";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { useDashboardHaloComposer } from "@/src/features/dashboard/hooks/useDashboardHaloComposer";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useNewDashboardActions } from "@/src/features/dashboard/hooks/useNewDashboardActions";
import { dashboardTemplates } from "@/src/features/dashboard/utils/dashboardTemplates";
import { NewDashboardDialog } from "./NewDashboardDialog";

/** Starts a dashboard without a name step: from a Halo prompt, a Langfuse-maintained dashboard, or blank. */
export function ConnectedNewDashboardDialogController({
  projectId,
  children,
}: {
  projectId: string;
  children: (control: { openDialog: () => void }) => ReactNode;
}) {
  const capture = usePostHogClientCapture();
  const halo = useDashboardHaloComposer();
  const {
    isPending,
    hasCreated,
    error,
    clearError,
    createBlank,
    createFromTemplate,
  } = useNewDashboardActions(projectId);

  return (
    <DialogController
      onBeforeClose={() => !isPending}
      onDismiss={clearError}
      renderDialog={({ closeDialog }) => (
        <NewDashboardDialog
          pending={halo.status === "pending"}
          halo={
            halo.status === "ready"
              ? { openAssistant: halo.openAssistant, submit: halo.submit }
              : undefined
          }
          templates={dashboardTemplates}
          disabled={isPending || hasCreated}
          error={error}
          onHaloSubmitted={() => {
            capture("dashboard:new_dashboard_started", { source: "halo" });
            closeDialog();
          }}
          onSelectTemplate={(dashboardId) =>
            createFromTemplate(dashboardId, closeDialog)
          }
          onCreateBlank={() => createBlank(closeDialog)}
          onCancel={() => {
            clearError();
            closeDialog();
          }}
        />
      )}
    >
      {children}
    </DialogController>
  );
}
