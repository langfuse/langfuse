import { Pause, Play } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";

export function HaloAutomationDetailActions({
  isPaused,
  pauseToggle,
  onRunNow,
}: {
  isPaused: boolean;
  pauseToggle: {
    onToggle: () => void;
    isPending: boolean;
  };
  onRunNow: () => void;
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
      <Button icon={Play} text="Run now" onClick={onRunNow} />
    </div>
  );
}
