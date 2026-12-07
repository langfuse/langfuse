import { Play } from "@langfuse/icons";
import { ConnectedHaloAutomationDialog } from "../HaloAutomationDialog/ConnectedHaloAutomationDialog";
import { describeSchedule } from "../../fns/describeSchedule";
import { Button } from "@/src/components/design-system/Button/Button";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { ErrorPage } from "@/src/components/ErrorPage";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { api } from "@/src/utils/api";
import { ConnectedHaloRunHistory } from "../HaloRunHistory/ConnectedHaloRunHistory";
import { useHaloAutomationDetail } from "../../hooks/useHaloAutomationDetail";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";

function getStatus(
  deleted: boolean,
  paused: boolean,
): React.ComponentProps<typeof Badge> {
  if (deleted) {
    return { text: "Deleted", color: "filled" };
  }
  if (paused) {
    return { text: "Paused", color: "warning" };
  }
  return { text: "Active", color: "success" };
}

export function ConnectedHaloAutomationDetail({
  projectId,
  automationId,
}: {
  projectId: string;
  automationId: string;
}) {
  const utils = api.useUtils();
  const canManage = useHasProjectAccess({
    projectId,
    scope: "haloAutomations:CUD",
  });
  const runNow = api.inAppAgent.automations.lifecycle.useMutation({
    onSuccess: () => utils.inAppAgent.automations.invalidate(),
  });
  const detail = useHaloAutomationDetail({
    projectId,
    automationId,
  });

  if (detail.isPending) {
    return <p role="status">Loading automation…</p>;
  }
  if (detail.isError) {
    return (
      <ErrorPage
        title="Automation unavailable"
        message="This automation could not be loaded."
      />
    );
  }

  const automation = detail.data;
  const status = getStatus(!!automation.deletedAt, !!automation.pausedAt);
  return (
    <div className="min-w-0 space-y-6">
      <section className="space-y-4 rounded-lg border p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="ph-no-capture text-lg font-bold break-words">
              {automation.name}
            </h2>
            <Badge {...status} />
          </div>
          {canManage && automation.isOwner && !automation.deletedAt && (
            <div className="flex flex-wrap items-center gap-2">
              <ConnectedHaloAutomationDialog
                projectId={projectId}
                automation={automation}
              >
                {(openDialog) => (
                  <Button
                    variant="outline"
                    text="Edit automation"
                    onClick={openDialog}
                  />
                )}
              </ConnectedHaloAutomationDialog>
              <ConfirmationDialogController
                title="Run Halo automation now?"
                text="This starts a manual run without changing the schedule."
                confirmLabel="Run now"
                variant="default"
                error={runNow.error?.message}
                onAfterDismiss={runNow.reset}
                onConfirm={async () => {
                  await runNow.mutateAsync({
                    projectId,
                    automationId,
                    action: "runNow",
                  });
                }}
              >
                {({ openDialog }) => (
                  <Button
                    icon={Play}
                    text="Run now"
                    onClick={() => {
                      openDialog();
                    }}
                  />
                )}
              </ConfirmationDialogController>
            </div>
          )}
        </div>
        <dl className="space-y-4 border-t pt-4 text-sm">
          <div className="min-w-0 space-y-1">
            <dt className="text-muted-foreground font-bold">Schedule</dt>
            <dd className="ph-no-capture">
              <ul>
                {automation.triggers.map((cron, index) => {
                  const schedule = `${describeSchedule(cron) ?? cron} · ${automation.timeZone}`;
                  return (
                    <li
                      key={`${index}-${cron}`}
                      className="truncate"
                      title={schedule}
                    >
                      {schedule}
                    </li>
                  );
                })}
              </ul>
            </dd>
          </div>
          <div className="space-y-1">
            <dt className="text-muted-foreground font-bold">Instruction</dt>
            <dd className="ph-no-capture break-words whitespace-pre-wrap">
              {automation.instruction}
            </dd>
          </div>
        </dl>
      </section>
      {automation.isOwner && (
        <ConnectedHaloRunHistory
          projectId={projectId}
          automationId={automationId}
        />
      )}
    </div>
  );
}
