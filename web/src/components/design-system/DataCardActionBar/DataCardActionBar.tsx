import {
  GripVerticalIcon,
  MoreVerticalIcon,
  type IconComponent,
} from "@langfuse/icons";
import {
  DropdownMenu,
  type DropdownMenuItemDefinition,
} from "../DropdownMenu/DropdownMenu";
import { IconButton } from "../IconButton/IconButton";
import { Tooltip } from "../Tooltip/Tooltip";
import { cn } from "@/src/utils/tailwind";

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
      className={cn(
        "text-muted-foreground flex h-5 shrink-0 items-center gap-2 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 has-aria-expanded:opacity-100 pointer-coarse:opacity-100 [@media(hover:none)]:opacity-100",
        noCapture && "ph-no-capture",
      )}
    >
      {actions.draggable && (
        <GripVerticalIcon
          size="base"
          __rawClassName="drag-handle hidden cursor-grab active:cursor-grabbing lg:block"
        />
      )}
      {actions.buttons?.map(({ id, label, icon, onClick, disabled }) => (
        <Tooltip key={id} label={label}>
          {({ getTriggerProps }) => (
            <IconButton
              label={label}
              icon={icon}
              size="smTight"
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
              size="smTight"
              {...getTriggerProps()}
            />
          )}
        </DropdownMenu>
      )}
    </div>
  );
}
