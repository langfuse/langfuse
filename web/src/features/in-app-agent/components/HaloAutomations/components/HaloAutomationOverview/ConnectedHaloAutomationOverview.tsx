import { ConnectedHaloAutomationDialog } from "../HaloAutomationDialog/ConnectedHaloAutomationDialog";
import Header from "@/src/components/layouts/header";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { api } from "@/src/utils/api";
import { HaloAutomationTable } from "../HaloAutomationTable/HaloAutomationTable";
import { useHaloAutomationList } from "../../hooks/useHaloAutomationList";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";

export function ConnectedHaloAutomationOverview({
  projectId,
  overviewHref,
}: {
  projectId: string;
  overviewHref: string;
}) {
  const utils = api.useUtils();
  const canManage = useHasProjectAccess({
    projectId,
    scope: "haloAutomations:CUD",
  });
  const list = useHaloAutomationList({ projectId });
  const lifecycle = api.inAppAgent.automations.lifecycle.useMutation({
    onSuccess: () => utils.inAppAgent.automations.invalidate(),
  });

  return (
    <div className="space-y-4">
      <Header title="Halo automations" />
      <div className="ph-no-capture">
        <FormError announce message={lifecycle.error?.message} />
      </div>
      <ConnectedHaloAutomationDialog projectId={projectId}>
        {(openCreateDialog) => (
          <ConfirmationDialogController<string>
            title="Delete Halo automation?"
            text="This stops the schedule and cancels any active run. Run history is retained."
            confirmLabel="Delete automation"
            variant="destructive"
            error={lifecycle.error?.message}
            onAfterDismiss={lifecycle.reset}
            onConfirm={async (automationId) => {
              await lifecycle.mutateAsync({
                projectId,
                automationId,
                action: "delete",
              });
            }}
          >
            {({ openDialog }) => (
              <HaloAutomationTable
                data={list}
                toolbarActions={[
                  {
                    id: "create",
                    label: "Create Halo automation",
                    hasAccess: canManage,
                    variant: "default",
                    onClick: openCreateDialog,
                  },
                ]}
                getDetailHref={(id) =>
                  `${overviewHref}?automationId=${encodeURIComponent(id)}`
                }
                isActionPending={lifecycle.isPending}
                canManage={canManage}
                onDelete={(id) => {
                  lifecycle.reset();
                  openDialog(id);
                }}
                onAction={(automationId, action) => {
                  lifecycle.mutate({ projectId, automationId, action });
                }}
              />
            )}
          </ConfirmationDialogController>
        )}
      </ConnectedHaloAutomationDialog>
    </div>
  );
}
