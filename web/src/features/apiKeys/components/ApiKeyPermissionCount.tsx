import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import {
  limitedPermissionCount,
  rolePermissionCount,
  rolePermissionCountLabel,
  type PermissionLimit,
  type ResourceKind,
  type RoleOrRoles,
} from "@/src/features/rbac/components/RolePermissionList";

/** ApiKeyPermissionCount counts a key's permissions, as "N of M" with the limit's tooltip when it withholds any. */
export function ApiKeyPermissionCount({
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
    return <span>{rolePermissionCountLabel(role, resourceKinds)}</span>;

  return (
    <Tooltip label={limit.label}>
      {({ getTriggerProps }) => (
        <span {...getTriggerProps()}>
          {held} of {total} permissions
        </span>
      )}
    </Tooltip>
  );
}
