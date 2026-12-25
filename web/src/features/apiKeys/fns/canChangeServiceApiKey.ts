import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { hasAccess } from "@/src/features/rbac/utils/checkAccess";

/** canChangeServiceApiKey reports the caller may rename and delete a key of the org or of one of its projects */
export function canChangeServiceApiKey({
  ctx,
  orgId,
  projectId,
}: {
  ctx: AuthorizationContext | undefined;
  orgId: string;
  projectId: string | null;
}): boolean {
  if (projectId) return hasAccess({ ctx, action: "apiKeys:CUD", projectId });
  return hasAccess({ ctx, action: "organization:CRUD_apiKeys", orgId });
}
