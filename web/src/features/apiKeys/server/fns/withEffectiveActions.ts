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
}): Promise<(T & { effectiveActions: Action[] | null })[]> {
  const ownerIds = userKeyOwnerIds(apiKeys);
  if (ownerIds.length === 0)
    return apiKeys.map((apiKey) => ({ ...apiKey, effectiveActions: null }));

  const [policiesByOwner, projectIds] = await Promise.all([
    ownerPolicies(ctx, ownerIds),
    orgProjectIds(ctx, orgId),
  ]);
  const holder = { orgId, projectIds, policiesByOwner };
  return apiKeys.map((apiKey) => ({
    ...apiKey,
    effectiveActions: effectiveActionsOf(apiKey, holder),
  }));
}

/** userKeyOwnerIds are the distinct users that own the listed user keys */
function userKeyOwnerIds(apiKeys: OwnedApiKey[]): string[] {
  const ids = apiKeys
    .filter((apiKey) => apiKey.scope === "USER")
    .map((apiKey) => apiKey.user?.id)
    .filter((id): id is string => id !== undefined);
  return [...new Set(ids)];
}

/** ownerPolicies loads each owner's own and group policies */
async function ownerPolicies(
  ctx: ServerContext,
  ownerIds: string[],
): Promise<Map<string, Policy[]>> {
  const entries = await Promise.all(
    ownerIds.map(
      async (id) => [id, await getPoliciesForUser(ctx.prisma, id)] as const,
    ),
  );
  return new Map(entries);
}

/** orgProjectIds lists the org's live projects */
async function orgProjectIds(
  ctx: ServerContext,
  orgId: string,
): Promise<string[]> {
  const projects = await ctx.prisma.project.findMany({
    where: { orgId, deletedAt: null },
    select: { id: true },
  });
  return projects.map(({ id }) => id);
}

/** effectiveActionsOf is the role's actions the key's owner holds, empty once the owner is gone, and null for keys without an owner */
function effectiveActionsOf(
  apiKey: OwnedApiKey,
  holder: OwnerHolder,
): Action[] | null {
  if (apiKey.scope !== "USER" || !apiKey.role) return null;
  const policies = apiKey.user && holder.policiesByOwner.get(apiKey.user.id);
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
  policiesByOwner: Map<string, Policy[]>;
};
