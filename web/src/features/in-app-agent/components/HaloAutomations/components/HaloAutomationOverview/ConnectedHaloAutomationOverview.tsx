import { useRouter } from "next/router";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api } from "@/src/utils/api";
import { useHaloAutomationList } from "../../hooks/useHaloAutomationList";
import { HaloAutomationTable } from "../HaloAutomationTable/HaloAutomationTable";
import { HaloAutomationTemplateDialog } from "../HaloAutomationTemplateDialog/HaloAutomationTemplateDialog";
import { HaloAutomationsEmptyState } from "../HaloAutomationsEmptyState/HaloAutomationsEmptyState";

export function ConnectedHaloAutomationOverview({
  projectId,
  overviewHref,
}: {
  projectId: string;
  overviewHref: string;
}) {
  const router = useRouter();
  const utils = api.useUtils();
  const canManage = useHasProjectAccess({
    projectId,
    scope: "haloAutomations:CUD",
  });
  const list = useHaloAutomationList({ projectId });
  const lifecycle = api.inAppAgent.automations.lifecycle.useMutation({
    onSuccess: () => utils.inAppAgent.automations.invalidate(),
  });

  const isEmpty = list.status === "success" && list.data.length === 0;

  return (
    <div className="flex flex-1 flex-col gap-4">
      <div className="ph-no-capture">
        <FormError announce message={lifecycle.error?.message} />
      </div>
      <DialogController
        renderDialog={({ closeDialog }) => (
          <HaloAutomationTemplateDialog
            onCreateFromScratch={() => {
              closeDialog();
              router.push(`${overviewHref}/new`);
            }}
            onSelectTemplate={(template) => {
              closeDialog();
              router.push(
                `${overviewHref}/new?template=${encodeURIComponent(template.id)}`,
              );
            }}
          />
        )}
      >
        {({ openDialog: openTemplateDialog }) =>
          isEmpty ? (
            <HaloAutomationsEmptyState
              canManage={canManage}
              onCreateAutomation={() => {
                openTemplateDialog();
              }}
            />
          ) : (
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
              {({ openDialog: openDeleteDialog }) => (
                <HaloAutomationTable
                  data={list}
                  toolbarActions={[
                    {
                      id: "create",
                      label: "Create automation",
                      hasAccess: canManage,
                      variant: "default",
                      onClick: () => {
                        openTemplateDialog();
                      },
                    },
                  ]}
                  getDetailHref={(id) =>
                    `${overviewHref}/${encodeURIComponent(id)}`
                  }
                  isActionPending={lifecycle.isPending}
                  canManage={canManage}
                  onDelete={(id) => {
                    lifecycle.reset();
                    openDeleteDialog(id);
                  }}
                  onAction={(automationId, action) => {
                    lifecycle.mutate({ projectId, automationId, action });
                  }}
                />
              )}
            </ConfirmationDialogController>
          )
        }
      </DialogController>
    </div>
  );
}
