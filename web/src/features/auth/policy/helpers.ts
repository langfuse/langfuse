import {
  type AuthorizationContext,
  type PrincipalOrganization,
} from "@/src/features/auth/policy/types";

/** getOrganization returns the principal's membership in orgId. */
export function getOrganization(
  auth: AuthorizationContext,
  orgId: string,
): PrincipalOrganization | undefined {
  if (!("organizations" in auth.principal)) return undefined;
  return auth.principal.organizations.find((org) => org.orgId === orgId);
}

/** actingUserId is the user a caller acts for, such as an OAuth token's user; an API key acts for itself. */
export function actingUserId(auth: AuthorizationContext): string | undefined {
  return auth.principal.kind === "ephemeral"
    ? auth.principal.userId
    : undefined;
}
