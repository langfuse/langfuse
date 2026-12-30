import { clsx } from "clsx";
import {
  GripVerticalIcon,
  MoreVerticalIcon,
  type IconComponent,
} from "@langfuse/icons";
import {
  DropdownMenu,
  type DropdownMenuItemDefinition,
} from "../DropdownMenu/DropdownMenu.pure";
import { IconButton } from "../IconButton/IconButton.pure";
import { Tooltip } from "../Tooltip/Tooltip.pure";

/** Actions for a containing `group` card, revealed by hover or keyboard focus. */
export function DataCardActionBar({
  actions,
  noCapture = false,
}: {
  actions: {
    draggable?: boolean;
    buttons?: {
      id: string;
      label: string;
      icon: IconComponent;
      onClick: () => void;
      disabled?: boolean;
    }[];
    menu?: DropdownMenuItemDefinition[];
  };
  noCapture?: boolean;
}) {
  return (
    <div
      className={clsx(
        "text-muted-foreground flex shrink-0 items-center opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 has-aria-expanded:opacity-100 pointer-coarse:opacity-100 [@media(hover:none)]:opacity-100",
        noCapture && "ph-no-capture",
      )}
    >
      {actions.draggable && (
        <GripVerticalIcon
          size="base"
          __rawClassName="drag-handle mr-1 hidden cursor-grab active:cursor-grabbing lg:block"
        />
      )}
      {actions.buttons?.map(({ id, label, icon, onClick, disabled }) => (
        <Tooltip key={id} label={label}>
          {({ getTriggerProps }) => (
            <IconButton
              label={label}
              icon={icon}
              size="sm"
              disabled={disabled}
              {...getTriggerProps({ onClick })}
            />
          )}
        </Tooltip>
      ))}
      {actions.menu && actions.menu.length > 0 && (
        <DropdownMenu
          noCapture={noCapture}
          placement="bottom-end"
          items={actions.menu}
        >
          {({ getTriggerProps }) => (
            <IconButton
              label="Card actions"
              icon={MoreVerticalIcon}
              size="sm"
              {...getTriggerProps()}
            />
          )}
        </DropdownMenu>
      )}
    </div>
  );
}
