import { type Session } from "next-auth";

import { OrganizationId, ProjectId } from "@langfuse/shared/rbac";

import {
  type PrincipalOrganization,
  type UserPrincipal,
} from "@/src/features/auth/policy/types";
import { authorize } from "@/src/features/rbac/authorize";
import { type Policy } from "@/src/features/rbac/types";

/** toUserPrincipal maps a session user to its principal, binding only the org projects the policies let the user read. */
export function toUserPrincipal(
  user: SessionUser,
  policies: Policy[][],
): UserPrincipal {
  return {
    kind: "user",
    user: { id: user.id, name: user.name ?? null, email: user.email ?? null },
    organizations: user.organizations.map((org) =>
      toPrincipalOrganization(org, policies),
    ),
  };
}

/** toPrincipalOrganization maps a session org to its principal org, keeping its readable projects. */
function toPrincipalOrganization(
  org: SessionOrganization,
  policies: Policy[][],
): PrincipalOrganization {
  return {
    orgId: org.id,
    organizationCreatedAt: org.createdAt,
    plan: org.plan,
    rateLimitOverrides: org.cloudConfig?.rateLimitOverrides ?? [],
    projectIds: readableProjectIds(org, policies),
    isIngestionSuspended: org.isIngestionSuspended,
    accessAuditLogEnabled: org.accessAuditLogEnabled,
    supportAccess: org.supportAccess,
  };
}

/** readableProjectIds lists the org's projects the policies grant project:read on. */
function readableProjectIds(
  org: SessionOrganization,
  policies: Policy[][],
): string[] {
  const tenant = OrganizationId(org.id);
  return org.projects
    .map((project) => project.id)
    .filter(
      (projectId) =>
        authorize({ policies }, tenant, "project:read", ProjectId(projectId))
          .success,
    );
}

type SessionUser = NonNullable<Session["user"]>;

type SessionOrganization = SessionUser["organizations"][number];
