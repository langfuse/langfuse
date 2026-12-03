import { ConnectedHaloAutomationDialog } from "../HaloAutomationDialog/ConnectedHaloAutomationDialog";
import Header from "@/src/components/layouts/header";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { api } from "@/src/utils/api";
import { HaloAutomationTable } from "../HaloAutomationTable/HaloAutomationTable";
import { useHaloAutomationList } from "../../hooks/useHaloAutomationList";

export function ConnectedHaloAutomationOverview({
  projectId,
  overviewHref,
}: {
  projectId: string;
  overviewHref: string;
}) {
  const utils = api.useUtils();
  const list = useHaloAutomationList({ projectId });
  const lifecycle = api.inAppAgent.automations.lifecycle.useMutation({
    onSuccess: () => utils.inAppAgent.automations.invalidate(),
  });

  return (
    <div className="space-y-4">
      <Header title="Halo Automations" />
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
                    hasAccess: true,
                    variant: "default",
                    onClick: openCreateDialog,
                  },
                ]}
                getDetailHref={(id) =>
                  `${overviewHref}?automationId=${encodeURIComponent(id)}`
                }
                isActionPending={lifecycle.isPending}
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
