import { Check, Copy } from "@langfuse/icons";
import type { KeyboardEvent, MouseEvent } from "react";

import { IconButton } from "@/src/components/design-system/IconButton/IconButton.pure";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip.pure";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard.pure";

export type CopyIconButtonProps = {
  value: string;
  /** Tooltip text shown before copying. Defaults to `"Copy"`. */
  tooltipLabel?: string;
  /** Called after the value was written to the clipboard. */
  onAfterCopy?: () => void;
};

/** Compact icon-only clipboard button with hover tooltip and copied checkmark feedback. */
export function CopyIconButton({
  value,
  tooltipLabel = "Copy",
  onAfterCopy,
}: CopyIconButtonProps) {
  const { copy, isCopied } = useCopyToClipboard();

  const handleClick = async (event: MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    const button = event.currentTarget;
    try {
      await copy(value);
      onAfterCopy?.();
    } catch {
      // Clipboard writes can be rejected when the browser denies permission.
    } finally {
      button.focus();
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
