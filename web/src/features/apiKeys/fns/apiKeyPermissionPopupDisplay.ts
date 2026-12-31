import { type SystemRole } from "@langfuse/shared/src/db";

import { apiKeyRoleGrowthNote } from "@/src/features/apiKeys/constants/apiKeyRoleGrowthNote";
import { apiKeyPermissionSetDisplay } from "@/src/features/apiKeys/fns/apiKeyPermissionSetDisplay";

/** apiKeyPermissionPopupDisplay presents a named role with the growth note, and titles a legacy permission set as plain "Permissions". */
export function apiKeyPermissionPopupDisplay(
  role: SystemRole,
  scope: "project" | "organization",
): { name: string; note?: string } {
  const permissionSet = apiKeyPermissionSetDisplay(role, scope);
  if (!permissionSet) return { name: "Permissions" };
  return { ...permissionSet, note: apiKeyRoleGrowthNote };
}
