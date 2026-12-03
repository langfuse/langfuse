import { useState } from "react";

import { type SystemRole } from "@langfuse/shared/src/db";

import { Button } from "@/src/components/design-system/Button/Button";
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
      <Button
        variant="text"
        size="sm"
        text={`View ${rolePermissionCountLabel(role)}`}
        onClick={() => setIsOpen(true)}
      />
      <RolePermissionPopup
        open={isOpen}
        onOpenChange={setIsOpen}
        role={role}
        display={display}
      />
    </>
  );
}
