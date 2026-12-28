/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { type IconComponent } from "@langfuse/icons";

import { type SystemRole } from "@langfuse/shared/src/db";

import { BadgeShell } from "@/src/components/design-system/Badge/Badge";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import {
  limitedPermissionCount,
  RolePermissionList,
  rolePermissionCount,
  rolePermissionNoun,
  toRoles,
  type PermissionLimit,
  type ResourceKind,
  type RoleOrRoles,
} from "@/src/features/rbac/components/RolePermissionList";
import {
  roleDisplay,
  type RoleDisplay,
} from "@/src/features/rbac/components/roleDisplay";

/** RolePermissionPopup must remain outside the Select content. */
export function RolePermissionPopup({
  open,
  onOpenChange,
  role,
  display = roleDisplay,
  resourceKinds,
  emptyStateComment,
  limit,
  onCloseAutoFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  role: RoleOrRoles | null;
  /** display overrides how the role is presented. */
  display?: (role: SystemRole) => RolePermissionPopupDisplay;
  /** resourceKinds limits the popup to the permission kinds that apply. */
  resourceKinds?: ResourceKind[];
  emptyStateComment?: string;
  /** limit shows the role's permissions as "N of M", marking the withheld ones missing. */
  limit?: PermissionLimit;
  /** Where the focus goes on close; opened without a trigger, it would otherwise fall to the page. */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const shownRoles = role ? toRoles(role).map(display) : [];
  const shown = shownRoles[0] && {
    Icon: shownRoles[0].Icon,
    name: shownRoles.map((r) => r.name).join(" + "),
    note: shownRoles[0].note,
  };
  const Icon = shown?.Icon;
  const showEmptyStateComment =
    role !== null &&
    emptyStateComment !== undefined &&
    rolePermissionCount(role, resourceKinds) === 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        closeOnInteractionOutside
        className="min-h-[25.5rem] sm:min-w-[32rem]"
      >
        {role && shown && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                {Icon && <Icon size="base" />}
                <span>{shown?.name}</span>
                <PermissionCountBadge
                  role={role}
                  resourceKinds={resourceKinds}
                  limit={limit}
                />
              </DialogTitle>
            </DialogHeader>
            <DialogBody className={showEmptyStateComment ? undefined : "p-0"}>
              {showEmptyStateComment ? (
                <p className="text-muted-foreground text-sm">
                  {emptyStateComment}
                </p>
              ) : (
                <RolePermissionList
                  role={role}
                  resourceKinds={resourceKinds}
                  limit={limit}
                />
              )}
            </DialogBody>
            {shown.note && (
              <DialogFooter className="px-4 py-3 sm:justify-start">
                <p className="text-muted-foreground text-xs">* {shown.note}</p>
              </DialogFooter>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** PermissionCountBadge counts the role's permissions, as "N of M" with the limit's tooltip when it withholds any. */
function PermissionCountBadge({
  role,
  resourceKinds,
  limit,
}: {
  role: RoleOrRoles;
  resourceKinds?: ResourceKind[];
  limit?: PermissionLimit;
}) {
  const total = rolePermissionCount(role, resourceKinds);
  const held = limitedPermissionCount(role, resourceKinds, limit);

  if (!limit || held === total)
    return (
      <span className="ml-1 shrink-0 tabular-nums">
        <BadgeShell color="filled" size="sm">
          <span className="font-bold">{total}</span>{" "}
          {rolePermissionNoun(role, resourceKinds)}
        </BadgeShell>
      </span>
    );

  return (
    <Tooltip label={limit.label}>
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps()}
          tabIndex={0}
          className="ml-1 shrink-0 tabular-nums outline-none"
        >
          <BadgeShell color="filled" size="sm">
            <span className="font-bold">{held}</span> of {total} permissions
          </BadgeShell>
        </span>
      )}
    </Tooltip>
  );
}

/** RolePermissionPopupDisplay is a role's popup title, with an optional icon and fine-print note. */
type RolePermissionPopupDisplay = Pick<RoleDisplay, "name"> & {
  Icon?: IconComponent;
  note?: string;
};
