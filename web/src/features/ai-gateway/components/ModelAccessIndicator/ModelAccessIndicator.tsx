import { Eye, EyeOff } from "@langfuse/icons";

import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";

export type ModelAccessIndicatorProps = {
  available: boolean;
  modelId: string;
};

/** Non-interactive availability indicator driven by the viewer's effective access policies. */
export function ModelAccessIndicator({
  available,
  modelId,
}: ModelAccessIndicatorProps) {
  const label = available ? "Available to you" : "Not available to you";

  return (
    <Tooltip label={label}>
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps()}
          role="img"
          aria-label={`${modelId}: ${label}`}
          className="inline-flex items-center"
        >
          {available ? (
            <Eye size="base" color="foreground" />
          ) : (
            <EyeOff size="base" color="muted" />
          )}
        </span>
      )}
    </Tooltip>
  );
}
