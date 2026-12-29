import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { hasAccess } from "@/src/features/rbac/utils/checkAccess";

/** canPublishTraces reports whether the context may make the project's traces public; a missing context may not. */
export function canPublishTraces(params: {
  ctx: AuthorizationContext | undefined;
  projectId: string;
}): boolean {
  return hasAccess({ ...params, action: "objects:publish" });
}
