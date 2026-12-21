import { Play } from "@langfuse/icons";
import { type ComponentProps } from "react";
import { HaloRunTable } from "../HaloRunHistory/components/HaloRunTable/HaloRunTable";
import { describeSchedule } from "../../fns/describeSchedule";
import { formatApprovedToolLabel } from "../../fns/formatApprovedToolLabel";
import { Button } from "@/src/components/design-system/Button/Button";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { type RouterOutputs } from "@/src/utils/api";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";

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

export function HaloAutomationDetail({
  automation,
  canManage,
  onEdit,
  runNow,
  history,
  loadMoreHistory,
}: {
  automation: RouterOutputs["inAppAgent"]["automations"]["detail"];
  canManage: boolean;
  onEdit: () => void;
  runNow: { confirm: () => Promise<void>; error?: string; reset: () => void };
  history: ComponentProps<typeof HaloRunTable>;
  loadMoreHistory?: { onClick: () => Promise<void>; loading: boolean };
}) {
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
              <Button
                variant="outline"
                text="Edit automation"
                onClick={onEdit}
              />
              <ConfirmationDialogController
                title="Run Halo automation now?"
                text="This queues a manual run without changing the schedule. Check run history for the outcome."
                confirmLabel="Run now"
                variant="default"
                error={runNow.error}
                onAfterDismiss={runNow.reset}
                onConfirm={runNow.confirm}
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
          <div className="space-y-1">
            <dt className="text-muted-foreground font-bold">
              Pre-approved write tools
            </dt>
            <dd>
              {automation.approvedTools.length === 0 ? (
                <span className="text-muted-foreground">None (read-only)</span>
              ) : (
                <ul className="flex flex-wrap gap-1.5">
                  {automation.approvedTools.map((toolName) => (
                    <li key={toolName} title={toolName}>
                      <Badge
                        color="filled"
                        text={formatApprovedToolLabel(toolName)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </dd>
          </div>
        </dl>
      </section>
      {automation.isOwner && (
        <section className="space-y-3">
          <h2 className="text-base font-bold">Run history</h2>
          <HaloRunTable {...history} />
          {loadMoreHistory && (
            <Button variant="outline" text="Load more" {...loadMoreHistory} />
          )}
        </section>
      )}
    </div>
  );
}
