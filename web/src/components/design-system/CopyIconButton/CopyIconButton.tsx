import { Check, Copy } from "@langfuse/icons";
import type { KeyboardEvent, MouseEvent } from "react";

import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard";

export type CopyIconButtonProps = {
  value: string;
  /** Tooltip text shown before copying. Defaults to `"Copy"`. */
  tooltipLabel?: string;
};

/** Compact icon-only clipboard button with hover tooltip and copied checkmark feedback. */
export function CopyIconButton({
  value,
  tooltipLabel = "Copy",
}: CopyIconButtonProps) {
  const { copy, isCopied } = useCopyToClipboard();

  const handleClick = async (event: MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    try {
      await copy(value);
    } catch {
      // Clipboard writes can be rejected when the browser denies permission.
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.stopPropagation();
    }
  };

  return (
    <Tooltip label={isCopied ? "Copied" : tooltipLabel}>
      {({ getTriggerProps }) => (
        <IconButton
          {...getTriggerProps({
            onClick: handleClick,
            onKeyDown: handleKeyDown,
          })}
          icon={isCopied ? Check : Copy}
          label={isCopied ? `Copied ${value}` : `Copy ${value}`}
          variant="toolbar"
          size="xs"
        />
      )}
    </Tooltip>
  );
}
