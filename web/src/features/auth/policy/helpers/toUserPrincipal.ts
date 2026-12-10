import { type Session } from "next-auth";

import {
  type PrincipalOrganization,
  type UserPrincipal,
} from "@/src/features/auth/policy/types";

/** toUserPrincipal maps a session user to its principal, binding every org project the session lists. */
export function toUserPrincipal(user: SessionUser): UserPrincipal {
  return {
    kind: "user",
    user: { id: user.id, name: user.name ?? null, email: user.email ?? null },
    organizations: user.organizations.map(toPrincipalOrganization),
  };
}

/** toPrincipalOrganization maps a session org to its principal org. */
function toPrincipalOrganization(
  org: SessionOrganization,
): PrincipalOrganization {
  return {
    orgId: org.id,
    organizationCreatedAt: org.createdAt,
    plan: org.plan,
    rateLimitOverrides: org.cloudConfig?.rateLimitOverrides ?? [],
    projectIds: org.projects.map((project) => project.id),
    isIngestionSuspended: org.isIngestionSuspended,
    accessAuditLogEnabled: org.accessAuditLogEnabled,
    supportAccess: org.supportAccess,
  };
}

type SessionUser = NonNullable<Session["user"]>;

type SessionOrganization = SessionUser["organizations"][number];
