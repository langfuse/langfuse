import { Pause, Play } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";

export function HaloAutomationDetailActions({
  isPaused,
  pauseToggle,
  runNow,
}: {
  isPaused: boolean;
  pauseToggle: {
    onToggle: () => void;
    isPending: boolean;
  };
  runNow: { confirm: () => Promise<void>; error?: string; reset: () => void };
}) {
  return (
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
  );
}
