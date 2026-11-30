import { Play } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";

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

  return disabledReason ? (
    <Tooltip label={disabledReason}>
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps()}
          className="inline-flex cursor-not-allowed [&_button]:pointer-events-none"
          tabIndex={0}
        >
          {button}
        </span>
      )}
    </Tooltip>
  ) : (
    button
  );
}
