import { SquareArrowOutUpRight } from "@langfuse/icons";

import { type SystemRole } from "@langfuse/shared/src/db";

import { apiKeyPermissionSetDisplay } from "@/src/features/apiKeys/fns/apiKeyPermissionSetDisplay";
import { apiKeyResourceKinds } from "@/src/features/apiKeys/fns/apiKeyResourceKinds";
import { ApiKeyPermissionCount } from "@/src/features/apiKeys/components/ApiKeyPermissionCount";
import {
  rolePermissionCountLabel,
  type PermissionLimit,
} from "@/src/features/rbac/components/RolePermissionList";

/** ApiKeyPermissionsCell shows a key's permission set, capped by limit, and opens its permissions on click */
export function ApiKeyPermissionsCell({
  role,
  scope,
  limit,
  onViewPermissions,
}: {
  role: SystemRole;
  scope: ApiKeyPermissionScope;
  limit?: PermissionLimit;
  onViewPermissions: (permissions: ViewedPermissions) => void;
}) {
  const permissionSet = apiKeyPermissionSetDisplay(role, scope);
  const resourceKinds = apiKeyResourceKinds(scope);
  const countLabel = rolePermissionCountLabel(role, resourceKinds);

  return (
    <button
      type="button"
      onClick={() => onViewPermissions({ role, scope, limit })}
      aria-label={`View ${permissionSet?.name ?? countLabel}`}
      className="group/permissions focus-visible:ring-ring flex min-w-0 items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-2"
    >
      <span className="flex min-w-0 flex-col items-start gap-0.5 leading-tight">
        {permissionSet && (
          <span className="max-w-full truncate" title={permissionSet.name}>
            {permissionSet.name}
          </span>
        )}
        <span
          className="text-muted-foreground max-w-full truncate text-[0.625rem] leading-tight"
          title={countLabel}
        >
          <ApiKeyPermissionCount
            role={role}
            resourceKinds={resourceKinds}
            limit={limit}
          />
        </span>
      </span>
      <SquareArrowOutUpRight
        size="sm"
        color="muted"
        __rawClassName="shrink-0 opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-visible/permissions:opacity-100"
      />
    </button>
  );
}

/** ViewedPermissions is the role whose permissions the popup shows, for a key of the scope, capped by limit */
export type ViewedPermissions = {
  role: SystemRole;
  scope: ApiKeyPermissionScope;
  limit?: PermissionLimit;
};

/** ApiKeyPermissionScope is the scope whose permission kinds a key holds */
type ApiKeyPermissionScope = "organization" | "project";
