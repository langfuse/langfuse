import { InternalServerError } from "@langfuse/shared";
import { type ApiKeyScope, type Prisma } from "@langfuse/shared/src/db";

import { type ServerContext } from "@/src/features/context/server";
import { hasAccess } from "@/src/features/rbac/utils/checkAccess";

/** accessApiKeysWhere matches the keys the caller may access in the requested scopes, or is null when there are none */
export async function accessApiKeysWhere(
  ctx: ServerContext,
  {
    scopes,
    orgId,
    projectId,
  }: { scopes: ApiKeyScope[]; orgId: string; projectId?: string },
): Promise<Prisma.ApiKeyWhereInput | null> {
  const clauses: Prisma.ApiKeyWhereInput[] = [];
  for (const scope of new Set(scopes)) {
    switch (scope) {
      case "ORGANIZATION":
        clauses.push(...accessOrgApiKeysWhere(ctx, orgId));
        break;
      case "PROJECT":
        clauses.push(
          ...(await accessProjectApiKeysWhere(ctx, orgId, projectId)),
        );
        break;
      case "USER":
        clauses.push(...accessUserApiKeysWhere(ctx, orgId));
        break;
      default: {
        const unknownScope: never = scope;
        throw new InternalServerError(
          `Unknown api key scope ${String(unknownScope)}`,
        );
      }
    }
  }
  if (clauses.length === 0) return null;
  return { OR: clauses };
}

/** accessOrgApiKeysWhere shows the org's own keys to holders of organization:CRUD_apiKeys */
function accessOrgApiKeysWhere(
  ctx: ServerContext,
  orgId: string,
): Prisma.ApiKeyWhereInput[] {
  if (!hasAccess({ ctx, action: "organization:CRUD_apiKeys", orgId })) {
    return [];
  }
  return [{ scope: "ORGANIZATION", orgId }];
}

/** accessProjectApiKeysWhere shows the keys of each org project, narrowed to projectId, where the caller holds apiKeys:read */
async function accessProjectApiKeysWhere(
  ctx: ServerContext,
  orgId: string,
  projectId: string | undefined,
): Promise<Prisma.ApiKeyWhereInput[]> {
  const projects = await ctx.prisma.project.findMany({
    where: { orgId, id: projectId },
    select: { id: true },
  });
  const projectIds = projects
    .map(({ id }) => id)
    .filter((id) => hasAccess({ ctx, action: "apiKeys:read", projectId: id }));
  if (projectIds.length === 0) return [];
  return [{ scope: "PROJECT", projectId: { in: projectIds } }];
}

/** accessUserApiKeysWhere shows every member's user keys to org key managers, and others only their own */
function accessUserApiKeysWhere(
  ctx: ServerContext,
  orgId: string,
): Prisma.ApiKeyWhereInput[] {
  if (hasAccess({ ctx, action: "organization:CRUD_apiKeys", orgId })) {
    return [{ scope: "USER", orgId }];
  }
  const userId = getUserId(ctx);
  if (!userId) return [];
  return [{ scope: "USER", orgId, userId }];
}

/** getUserId is the user a signed-in or ephemeral caller acts as */
function getUserId({ principal }: ServerContext): string | undefined {
  if (principal.kind === "user") return principal.user.id;
  if (principal.kind === "ephemeral") return principal.userId;
  return undefined;
}
