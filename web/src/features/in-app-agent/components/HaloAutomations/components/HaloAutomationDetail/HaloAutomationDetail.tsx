import { Pause, Play } from "@langfuse/icons";
import { type ComponentProps } from "react";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { type RouterOutputs } from "@/src/utils/api";
import { describeSchedule } from "../../fns/describeSchedule";
import {
  HaloAutomationForm,
  type HaloAutomationConfig,
} from "../HaloAutomationForm/HaloAutomationForm";
import { HaloRunTable } from "../HaloRunHistory/components/HaloRunTable/HaloRunTable";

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
  save,
  pauseToggle,
  runNow,
  history,
  loadMoreHistory,
}: {
  automation: RouterOutputs["inAppAgent"]["automations"]["detail"];
  canManage: boolean;
  save: {
    onSubmit: (config: HaloAutomationConfig) => void;
    isSaving: boolean;
    error?: string;
  };
  pauseToggle: {
    onToggle: () => void;
    isPending: boolean;
    error?: string;
  };
  runNow: { confirm: () => Promise<void>; error?: string; reset: () => void };
  history: ComponentProps<typeof HaloRunTable>;
  loadMoreHistory?: { onClick: () => Promise<void>; loading: boolean };
}) {
  const isDeleted = Boolean(automation.deletedAt);
  const isPaused = Boolean(automation.pausedAt);
  const canEdit = canManage && automation.isOwner && !isDeleted;
  const status = getStatus(isDeleted, isPaused);
  const scheduleSummary = automation.triggers
    .map((cron) => describeSchedule(cron) ?? cron)
    .join(" · ");
  const formRevisionKey = JSON.stringify([
    automation.id,
    automation.name,
    automation.triggers,
    automation.timeZone,
    automation.instruction,
  ]);

  return (
    <div className="min-w-0 space-y-6">
      <section className="space-y-3 rounded-lg border p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className="ph-no-capture text-lg font-bold break-words">
                {automation.name}
              </h2>
              <Badge {...status} />
            </div>
            <p className="text-muted-foreground ph-no-capture text-sm">
              {scheduleSummary} · {automation.timeZone}
            </p>
          </div>
          {canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                icon={isPaused ? Play : Pause}
                text={isPaused ? "Resume" : "Pause"}
                loading={pauseToggle.isPending}
                disabled={pauseToggle.isPending}
                onClick={pauseToggle.onToggle}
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
        <FormError announce message={pauseToggle.error} />
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-bold">Configuration</h2>
        <HaloAutomationForm
          key={formRevisionKey}
          mode="edit"
          readOnly={!canEdit}
          initialValues={{
            name: automation.name,
            triggers: automation.triggers,
            timeZone: automation.timeZone,
            instruction: automation.instruction,
          }}
          error={save.error}
          isSaving={save.isSaving}
          onSubmit={save.onSubmit}
        />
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
