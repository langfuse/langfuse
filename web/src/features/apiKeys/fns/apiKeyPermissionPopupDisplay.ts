import { type SystemRole } from "@langfuse/shared/src/db";

import { apiKeyRoleGrowthNote } from "@/src/features/apiKey/constants/apiKeyRoleGrowthNote";
import { apiKeyPermissionSetDisplay } from "@/src/features/apiKeys/fns/apiKeyPermissionSetDisplay";
import { type RoleDisplay } from "@/src/features/rbac/components/roleDisplay";

/** apiKeyPermissionPopupDisplay presents a named role with the growth note, and titles a legacy permission set as plain "Permissions". */
export function apiKeyPermissionPopupDisplay(
  role: SystemRole,
  scope: "project" | "organization",
): { name: string; Icon?: RoleDisplay["Icon"]; note?: string } {
  const permissionSet = apiKeyPermissionSetDisplay(role, scope);
  if (!permissionSet) return { name: "Permissions" };
  return { ...permissionSet, note: apiKeyRoleGrowthNote };
}
