import * as React from "react";

import { type KeyboardKey } from "@/src/components/design-system/KeyboardShortcut/KeyboardShortcut";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { ActionButtonCountBadge } from "@/src/components/ui/ActionButtonCountBadge";
import { Button, type ButtonProps } from "@/src/components/ui/button";
import { cn } from "@/src/utils/tailwind";

type HeaderActionButtonProps = Omit<
  ButtonProps,
  "variant" | "size" | "className" | "children" | "title"
> & {
  label: string;
  /** Optional tooltip copy overriding the default `label` tooltip. */
  tooltip?: string;
  icon: React.ReactNode;
  shortcut?: KeyboardKey | readonly [KeyboardKey, ...KeyboardKey[]];
  active?: boolean;
  /** Count shown on the button, the same badge the labelled action uses. */
  count?: number;
  showLabel?: boolean;
};

function shortcutKeyList(
  shortcut: HeaderActionButtonProps["shortcut"],
): readonly [KeyboardKey, ...KeyboardKey[]] | undefined {
  if (shortcut === undefined) return undefined;
  if (typeof shortcut === "string") return [shortcut];
  return shortcut;
}

export const HeaderActionButton = React.forwardRef<
  HTMLButtonElement,
  HeaderActionButtonProps
>(function HeaderActionButton(
  {
    label,
    tooltip,
    icon,
    shortcut,
    active = false,
    count,
    showLabel = false,
    ...props
  },
  ref,
) {
  const button = (
    <Button
      ref={ref}
      variant="ghost"
      size="icon"
      aria-label={label}
      className={cn(
        "text-foreground-secondary hover:text-foreground-secondary relative h-7 w-7 overflow-visible",
        showLabel && "w-auto gap-1.5 px-2.5",
        active && "bg-accent/60 ring-primary/20 ring-2",
      )}
      {...props}
    >
      {icon}
      {showLabel && label}
      {showLabel && count != null && count > 0 ? (
        <ActionButtonCountBadge count={count} />
      ) : null}
      {!showLabel && count != null && count > 0 ? (
        <span
          aria-hidden
          className="pointer-events-none absolute top-0 right-0 origin-top-right scale-75"
        >
          <ActionButtonCountBadge count={count} />
        </span>
      ) : null}
    </Button>
  );
  if (showLabel && !tooltip && shortcut === undefined) return button;
  const shortcutKeys = shortcutKeyList(shortcut);
  return (
    <Tooltip
      label={tooltip ?? label}
      shortcut={shortcutKeys ? { keys: shortcutKeys } : undefined}
    >
      {({ getTriggerProps }) =>
        React.cloneElement(button, getTriggerProps({ ...props, ref }))
      }
    </Tooltip>
  );
});
