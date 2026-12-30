import { ForbiddenError, type Plan } from "@langfuse/shared";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { authorizeProject } from "@/src/features/rbac/authorize";

/** In addition to the route's mutation or trace access, every operation returns Topics data. */
export function topicsActor({
  auth,
  ctx,
}: {
  auth: {
    scope: {
      projectId: string;
      orgId: string;
      apiKeyId?: string | null;
      plan: Plan | null;
    };
  };
  ctx?: AuthorizationContext;
}) {
  const { projectId, orgId, apiKeyId, plan } = auth.scope;
  if (!ctx || !apiKeyId) throw new ForbiddenError();
  const access = authorizeProject(ctx, "topics:read", projectId);
  if (!access.success) throw access.error;
  return {
    projectId,
    orgId,
    apiKeyId,
    plan,
    auth: ctx,
    userId: actingUserId(ctx),
  };
}

/** actingUserId is the user a caller acts for, such as an OAuth token's user; an API key acts for itself. */
export function actingUserId(ctx: AuthorizationContext): string | undefined {
  return ctx.principal.kind === "ephemeral" ? ctx.principal.userId : undefined;
}
