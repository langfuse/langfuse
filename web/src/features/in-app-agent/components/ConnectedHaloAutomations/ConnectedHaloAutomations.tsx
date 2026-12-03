import { ActionButton } from "@/src/components/ActionButton";
import Page from "@/src/components/layouts/Page";
import { useState } from "react";
import { Button } from "@/src/components/design-system/Button/Button";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { api } from "@/src/utils/api";
import { HaloAutomationTable } from "./components/HaloAutomationTable/HaloAutomationTable";
import { useHaloAutomationList } from "./useHaloAutomationList";

export function ConnectedHaloAutomations({
  projectId,
  getDetailHref,
  createHref,
}: {
  projectId: string;
  createHref: string;
  getDetailHref: (automationId: string) => string;
}) {
  const utils = api.useUtils();
  const [view, setView] = useState<"current" | "deleted">("current");
  const list = useHaloAutomationList({ projectId, view });
  const lifecycle = api.inAppAgent.automations.lifecycle.useMutation({
    onSuccess: () => utils.inAppAgent.automations.invalidate(),
  });
  const isCurrentView = view === "current";

  return (
    <Page
      withPadding
      headerProps={{
        title: "Halo Automations",
        actionButtonsRight: isCurrentView ? (
          <ActionButton hasAccess href={createHref} variant="default">
            Create Halo automation
          </ActionButton>
        ) : undefined,
      }}
    >
      <div className="space-y-4">
        <div>
          <Button
            variant="outline"
            text={
              isCurrentView
                ? "Show deleted automations"
                : "Show current automations"
            }
            onClick={() => {
              setView(isCurrentView ? "deleted" : "current");
            }}
          />
        </div>
        <div className="ph-no-capture">
          <FormError announce message={lifecycle.error?.message} />
        </div>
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
              view={view}
              getDetailHref={getDetailHref}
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
      </div>
    </Page>
  );
}
