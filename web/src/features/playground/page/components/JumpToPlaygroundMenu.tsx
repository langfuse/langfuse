import { Terminal } from "@langfuse/icons";
import { type ComponentProps } from "react";

import {
  DropdownMenu,
  type DropdownMenuItemDefinition,
} from "@/src/components/design-system/DropdownMenu/DropdownMenu";

export type JumpToPlaygroundAction = "fresh" | "existing";

type JumpToPlaygroundMenuProps = {
  onPlaygroundAction: (action: JumpToPlaygroundAction) => void;
} & (
  | {
      source: "prompt";
    }
  | {
      source: "generation";
      includeOutput: boolean;
      onIncludeOutputChange: (includeOutput: boolean) => void;
    }
);

export function getJumpToPlaygroundMenuItems({
  onPlaygroundAction,
  ...props
}: JumpToPlaygroundMenuProps): DropdownMenuItemDefinition[] {
  const items: DropdownMenuItemDefinition[] = [
    {
      type: "item",
      id: "fresh-playground",
      title: "Fresh playground",
      icon: Terminal,
      onClick: () => onPlaygroundAction("fresh"),
    },
    {
      type: "item",
      id: "existing-playground",
      title: "Add to existing",
      icon: Terminal,
      onClick: () => onPlaygroundAction("existing"),
    },
  ];

  if (props.source === "generation") {
    items.push(
      { type: "separator", id: "playground-separator" },
      {
        type: "checkbox",
        id: "include-output",
        title: "Include output",
        checked: props.includeOutput,
        onCheckedChange: props.onIncludeOutputChange,
      },
    );
  }

  return items;
}

export function JumpToPlaygroundMenu({
  children,
  disabled,
  ...props
}: JumpToPlaygroundMenuProps &
  Pick<ComponentProps<typeof DropdownMenu>, "children" | "disabled">) {
  return (
    <DropdownMenu
      ariaLabel="Playground"
      placement="bottom-end"
      disabled={disabled}
      items={getJumpToPlaygroundMenuItems(props)}
    >
      {children}
    </DropdownMenu>
  );
}
