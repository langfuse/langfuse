import { useState } from "react";
import {
  ControlledOrganizationDropdownMenu,
  type OrganizationMenuOptions,
} from "./ControlledOrganizationDropdownMenu";

/** Organization menu that owns its open state and highlighted item. */
export function OrganizationDropdownMenu(props: OrganizationMenuOptions) {
  const [open, setOpen] = useState(false);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  return (
    <ControlledOrganizationDropdownMenu
      {...props}
      open={open}
      onOpenChange={setOpen}
      activeItemId={activeItemId}
      onActiveItemChange={setActiveItemId}
    />
  );
}
