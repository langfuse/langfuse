import { useState } from "react";

import { type SystemRole } from "@langfuse/shared";

import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import {
  rolePermissionCountLabel,
  type RoleOrRoles,
} from "@/src/features/rbac/components/RolePermissionList";
import { RolePermissionPopup } from "@/src/features/rbac/components/RolePermissionPopup";
import { type RoleDisplay } from "@/src/features/rbac/components/roleDisplay";

export function RolePermissionsLink({
  role,
  display,
}: {
  role: RoleOrRoles;
  /** display overrides how the role is presented in the popup. */
  display?: (role: SystemRole) => RoleDisplay;
}) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <span className="inline-flex text-xs">
        <InlineButton
          text={`View ${rolePermissionCountLabel(role)}`}
          onClick={() => setIsOpen(true)}
        />
      </span>
      <RolePermissionPopup
        open={isOpen}
        onOpenChange={setIsOpen}
        role={role}
        display={display}
      />
    </>
  );
}
