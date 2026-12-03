import { cva } from "class-variance-authority";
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

const actionBarVariants = cva(
  "text-muted-foreground flex shrink-0 items-center opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 has-aria-expanded:opacity-100 pointer-coarse:opacity-100 [@media(hover:none)]:opacity-100",
  {
    variants: {
      placement: {
        inline: "gap-1",
        overlay:
          "bg-card absolute top-2 right-2 z-1 gap-2 rounded-md border p-1.5 shadow-sm",
      },
    },
  },
);

/** Actions for a containing `group` card, revealed by hover or keyboard focus. */
export function DataCardActionBar({
  actions,
  placement = "overlay",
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
  placement?: "inline" | "overlay";
  noCapture?: boolean;
}) {
  return (
    <div
      className={cn(
        actionBarVariants({ placement }),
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
              size={placement === "inline" ? "md" : "xsTouch"}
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
              size={placement === "inline" ? "md" : "xsTouch"}
              {...getTriggerProps()}
            />
          )}
        </DropdownMenu>
      )}
    </div>
  );
}
