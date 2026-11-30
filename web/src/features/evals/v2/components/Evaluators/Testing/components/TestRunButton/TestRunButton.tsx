import { Play } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";

const ENABLED_HINT = "Run the evaluator on the selected sample";

/** Starts a test run for the evaluator's currently selected sample. */
export function TestRunButton({
  isPending,
  onRun,
  disabledReason,
  label = "Run test on this sample",
  variant = "outline",
  showIcon = true,
}: {
  isPending: boolean;
  onRun: () => void;
  disabledReason: string | null;
  label?: string;
  variant?: "outline" | "default";
  showIcon?: boolean;
}) {
  const button = (
    <Button
      type="button"
      variant={variant === "default" ? "primary" : "outline"}
      size="sm"
      loading={isPending}
      disabled={Boolean(disabledReason)}
      onClick={onRun}
      text={label}
      icon={showIcon ? Play : undefined}
    />
  );

  if (disabledReason) {
    return (
      <DisabledActionTooltip label={disabledReason}>
        {button}
      </DisabledActionTooltip>
    );
  }

  return (
    <Tooltip label={ENABLED_HINT}>
      {({ getTriggerProps }) => (
        <span {...getTriggerProps()} className="inline-flex">
          {button}
        </span>
      )}
    </Tooltip>
  );
}
