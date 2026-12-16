import { type ResourceKind } from "@/src/features/rbac/components/RolePermissionList";

/** apiKeyResourceKinds lists the permission kinds a key of a scope holds; project keys hold only project permissions. */
export function apiKeyResourceKinds(
  scope: "project" | "organization",
): ResourceKind[] {
  if (scope === "project") return ["project"];
  return ["organization", "project"];
}
