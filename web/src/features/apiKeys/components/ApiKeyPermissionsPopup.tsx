import { apiKeyPermissionPopupDisplay } from "@/src/features/apiKeys/fns/apiKeyPermissionPopupDisplay";
import { apiKeyResourceKinds } from "@/src/features/apiKeys/fns/apiKeyResourceKinds";
import { type ViewedPermissions } from "@/src/features/apiKeys/components/ApiKeyPermissionsCell";
import { RolePermissionPopup } from "@/src/features/rbac/components/RolePermissionPopup";

/** ApiKeyPermissionsPopup lists the permissions of a table row's key, capped by its limit */
export function ApiKeyPermissionsPopup({
  viewed,
  onClose,
}: {
  viewed: ViewedPermissions | null;
  onClose: () => void;
}) {
  const scope = viewed?.scope ?? "organization";
  return (
    <RolePermissionPopup
      open={viewed !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      role={viewed?.role ?? null}
      display={(role) => apiKeyPermissionPopupDisplay(role, scope)}
      resourceKinds={apiKeyResourceKinds(scope)}
      limit={viewed?.limit}
    />
  );
}
