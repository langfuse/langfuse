import { useRouter } from "next/router";
import Link from "next/link";
import { ConnectedHaloAutomationDetail } from "./components/ConnectedHaloAutomationDetail/ConnectedHaloAutomationDetail";
import { ConnectedHaloAutomationDialog } from "./components/ConnectedHaloAutomationDialog/ConnectedHaloAutomationDialog";
import Header from "@/src/components/layouts/header";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { api } from "@/src/utils/api";
import { HaloAutomationTable } from "./components/HaloAutomationTable/HaloAutomationTable";
import { useHaloAutomationList } from "./useHaloAutomationList";

export function ConnectedHaloAutomations({ projectId }: { projectId: string }) {
  const { query } = useRouter();
  const overviewHref = `/project/${projectId}/settings/halo-automations`;
  const automationId = query.automationId;

  if (typeof automationId === "string" && automationId) {
    return (
      <div className="space-y-4">
        <Link href={overviewHref} className="text-sm underline">
          Back to Halo Automations
        </Link>
        <ConnectedHaloAutomationDetail
          key={automationId}
          projectId={projectId}
          automationId={automationId}
        />
      </div>
    );
  }

  return (
    <HaloAutomationOverview projectId={projectId} overviewHref={overviewHref} />
  );
}

function HaloAutomationOverview({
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
