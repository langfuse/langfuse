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
