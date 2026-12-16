import { ForbiddenError, InternalServerError } from "@langfuse/shared";
import { type ApiAccessScope } from "@langfuse/shared/src/server";
import { env } from "@/src/env.mjs";

import { type Principal } from "@/src/features/auth/policy/types";

export function ingestionSuspendedError(
  org: { orgId?: string; monthlyIngestionLimit?: number | null },
  fallbackMessage = "Ingestion suspended: Usage threshold exceeded. Please upgrade your plan.",
): ForbiddenError {
  if (org.monthlyIngestionLimit != null && org.orgId) {
    const billingUrl = `${env.NEXTAUTH_URL}/organization/${org.orgId}/settings/billing`;
    return new ForbiddenError(
      `Monthly ingestion cap of ${org.monthlyIngestionLimit.toLocaleString("en-US")} units reached for this organization. Raise or remove the limit in billing settings: ${billingUrl}`,
    );
  }
  return new ForbiddenError(fallbackMessage);
}

/** toApiAccessScope maps an authenticated principal and its resolved target onto the legacy ApiAccessScope. */
// Legacy compatibility; delete once the migration retires ApiAccessScope.
export function toApiAccessScope(
  principal: Principal,
  target: TargetResource,
): ApiAccessScope {
  if (principal.kind === "admin") return adminScope(target);
  if (principal.kind !== "apiKey") {
    throw new InternalServerError(
      `unexpected principal on the public-API seam: ${principal.kind}`,
    );
  }
  return apiKeyScope(principal, target);
}

/** adminScope is the legacy self-host admin scope for a resolved target. */
function adminScope(target: TargetResource): ApiAccessScope {
  return {
    orgId: target.orgId,
    projectId: target.projectId,
    plan: "oss",
    rateLimitOverrides: [],
    apiKeyId: "ADMIN_API_KEY",
    publicKey: "ADMIN_API_KEY",
    isIngestionSuspended: false,
    isInAppAgentKey: false,
    // The admin key carries no org.
    accessAuditLogEnabled: null,
  };
}

/** apiKeyScope maps an api-key principal and its resolved target onto the ApiAccessScope. */
function apiKeyScope(
  principal: ApiKeyPrincipal,
  target: TargetResource,
): ApiAccessScope {
  const [org] = principal.organizations;
  return {
    orgId: target.orgId,
    organizationCreatedAt: org.organizationCreatedAt,
    projectId: target.projectId,
    plan: org.plan,
    rateLimitOverrides: org.rateLimitOverrides,
    apiKeyId: principal.apiKeyId,
    publicKey: principal.publicKey,
    isIngestionSuspended: org.isIngestionSuspended,
    ...(org.monthlyIngestionLimit != null
      ? { monthlyIngestionLimit: org.monthlyIngestionLimit }
      : {}),
    isInAppAgentKey: principal.isInAppAgentKey,
    accessAuditLogEnabled: org.accessAuditLogEnabled ?? false,
  };
}

/** TargetResource is the resolved org and optional project a seam maps the principal onto. */
export type TargetResource = { orgId: string; projectId: string | null };

/** ApiKeyPrincipal is the api-key variant of `Principal` the mapper consumes. */
type ApiKeyPrincipal = Extract<Principal, { kind: "apiKey" }>;
