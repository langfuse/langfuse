import {
  isOrgAction,
  OrganizationId,
  ProjectId,
  systemRoleAccessRights,
  type Action,
} from "@langfuse/shared/rbac";
import { type SystemRole } from "@langfuse/shared/src/db";

import { getPoliciesForUser } from "@/src/features/auth/policy/contextResolver";
import { type ServerContext } from "@/src/features/context/server";
import { authorize } from "@/src/features/rbac/authorize";
import { type Policy } from "@/src/features/rbac/types";

/** withEffectiveActions adds to each user key the actions of its role that its owner holds in the org, so the table can show how the owner caps it */
export async function withEffectiveActions<T extends OwnedApiKey>({
  ctx,
  orgId,
  apiKeys,
}: {
  ctx: ServerContext;
  orgId: string;
  apiKeys: T[];
}): Promise<(T & { effectiveActions?: Action[] })[]> {
  const userIds = apiKeys
    .filter((apiKey) => apiKey.scope === "USER")
    .flatMap((apiKey) => apiKey.user?.id ?? []);
  if (userIds.length === 0) return apiKeys;

  const [policiesByUser, projectIds] = await Promise.all([
    getPoliciesForUsers(ctx, userIds),
    getProjectsForOrg(ctx, orgId),
  ]);
  const holder = { orgId, projectIds, policiesByUser };
  return apiKeys.map((apiKey) => ({
    ...apiKey,
    effectiveActions: effectiveActionsOf(apiKey, holder),
  }));
}

/** getPoliciesForUsers loads each distinct user's policies, keyed by user id */
async function getPoliciesForUsers(
  ctx: ServerContext,
  userIds: string[],
): Promise<Map<string, Policy[]>> {
  const entries = await Promise.all(
    [...new Set(userIds)].map(
      async (userId) =>
        [userId, await getPoliciesForUser(ctx.prisma, userId)] as const,
    ),
  );
  return new Map(entries);
}

/** getProjectsForOrg lists the ids of the org's live projects */
async function getProjectsForOrg(
  ctx: ServerContext,
  orgId: string,
): Promise<string[]> {
  const projects = await ctx.prisma.project.findMany({
    where: { orgId, deletedAt: null },
    select: { id: true },
  });
  return projects.map(({ id }) => id);
}

/** effectiveActionsOf is the role's actions the key's owner holds, empty once the owner is gone, and undefined for keys without an owner */
function effectiveActionsOf(
  apiKey: OwnedApiKey,
  holder: OwnerHolder,
): Action[] | undefined {
  if (apiKey.scope !== "USER" || !apiKey.role) return undefined;
  const policies = apiKey.user && holder.policiesByUser.get(apiKey.user.id);
  if (!policies) return [];
  const projectIds = candidateProjectIds(policies, holder.projectIds);
  return roleActions(apiKey.role).filter((action) =>
    holdsAction(policies, holder.orgId, projectIds, action),
  );
}

/** candidateProjectIds keeps the projects the policies name plus one they don't, since every unnamed project gets the same wildcard decision */
function candidateProjectIds(
  policies: Policy[],
  projectIds: string[],
): string[] {
  const named = new Set(policies.flatMap((policy) => policy.resources));
  const isNamed = (id: string) => named.has(ProjectId(id));
  const explicit = projectIds.filter(isNamed);
  const unnamed = projectIds.find((id) => !isNamed(id));
  if (unnamed === undefined) return explicit;
  return [...explicit, unnamed];
}

/** roleActions is every action the role's catalog policies allow */
function roleActions(role: SystemRole): Action[] {
  const actions = systemRoleAccessRights[role].policies
    .filter((policy) => policy.effect === "ALLOW")
    .flatMap((policy): readonly Action[] => policy.actions);
  return [...new Set(actions)];
}

/** holdsAction reports whether the policies allow an org action on the org, or a project action on any of its projects */
function holdsAction(
  policies: Policy[],
  orgId: string,
  projectIds: string[],
  action: Action,
): boolean {
  const tenant = OrganizationId(orgId);
  const ctx = { policies: [policies] };
  if (isOrgAction(action))
    return authorize(ctx, tenant, action, tenant).success;
  return projectIds.some(
    (projectId) => authorize(ctx, tenant, action, ProjectId(projectId)).success,
  );
}

/** OwnedApiKey is the part of a listed key that names its scope, role and owner */
type OwnedApiKey = {
  scope: string;
  role: SystemRole | null;
  user: { id: string } | null;
};

/** OwnerHolder is the org, its projects and the owners' policies an action is checked against */
type OwnerHolder = {
  orgId: string;
  projectIds: string[];
  policiesByUser: Map<string, Policy[]>;
};
