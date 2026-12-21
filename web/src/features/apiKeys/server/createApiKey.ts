import * as z from "zod";

import {
  ForbiddenError,
  InvalidRequestError,
  LangfuseNotFoundError,
  StringNoHTML,
} from "@langfuse/shared";
import { type Prisma, type SystemRole } from "@langfuse/shared/src/db";
import * as apiKeyRepository from "@langfuse/shared/src/server/auth/apiKeys";
import {
  ApiKeyId,
  getSystemRoles,
  OrganizationId,
  ProjectId,
  systemRoleAccessRights,
  SystemRoleId,
  UserId,
  type Action,
} from "@langfuse/shared/rbac";

import { apiKeyRolesOfferedForScope } from "@/src/features/apiKey/fns/apiKeyRolesOfferedForScope";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { type Principal } from "@/src/features/auth/policy/types";
import { type ServerContext } from "@/src/features/context/server";
import { withTransaction } from "@/src/features/context/withTransaction";
import { assertAccess } from "@/src/features/rbac/utils/checkAccess";

const userKeyOwnerOnly = "User API keys can only be created for yourself";

const settings = {
  name: StringNoHTML,
  expiresAt: z
    .date()
    .nullable()
    .refine((date) => date === null || date.getTime() > Date.now(), {
      message: "Expiration date must be in the future",
    }),
};

const projectRole = z.enum(apiKeyRolesOfferedForScope("project"));
const organizationRole = z.enum(apiKeyRolesOfferedForScope("organization"));

/** CreateApiKeySchema names the project, organization, or user a new api key belongs to, its role, and its settings */
export const CreateApiKeySchema = z.discriminatedUnion("scope", [
  z.object({
    scope: z.literal("PROJECT"),
    projectId: z.string(),
    role: projectRole,
    ...settings,
  }),
  z.object({
    scope: z.literal("ORGANIZATION"),
    orgId: z.string(),
    role: organizationRole,
    ...settings,
  }),
  z.object({
    scope: z.literal("USER"),
    orgId: z.string(),
    userId: z.string(),
    role: organizationRole,
    ...settings,
  }),
]);

/** createApiKey creates one api key of the project, organization, or user it claims, once the caller may, and audits it as the caller */
export async function createApiKey({
  ctx,
  input,
}: {
  ctx: ServerContext;
  input: CreateApiKeyInput;
}) {
  assertRoleOfferedForScope(input);
  return withTransaction(ctx, async (txCtx, tx) => {
    const orgId = await authorizeCreate(txCtx, tx, input);
    const created = await apiKeyRepository.createApiKey(tx, {
      tenant: OrganizationId(orgId),
      scope: toScopeId(input),
      role: SystemRoleId(input.role),
      createdBy: toCreatorId(txCtx.principal),
      name: input.name,
      expiresAt: input.expiresAt,
      predefinedKeys: input.predefinedKeys,
    });
    await auditLog({
      ctx: txCtx,
      input: {
        resourceType: "apiKey",
        resourceId: created.id,
        action: "create",
        after: { role: input.role, expiresAt: input.expiresAt ?? null },
        orgId,
        projectId: projectIdOf(input),
      },
    });
    return created;
  });
}

/** assertRoleOfferedForScope throws a 400 for a role an api key of the input's scope cannot hold */
function assertRoleOfferedForScope(input: CreateApiKeyInput) {
  if (rolesForScope(input.scope).includes(input.role)) return;
  throw new InvalidRequestError(
    `Role ${input.role} cannot be assigned to a ${input.scope.toLowerCase()} API key`,
  );
}

/** rolesForScope lists the roles an api key of a scope can be created with */
function rolesForScope(scope: CreateApiKeyInput["scope"]): SystemRole[] {
  switch (scope) {
    case "PROJECT":
      return getSystemRoles({ owner: "project", principal: "apiKey" });
    case "ORGANIZATION":
      return getSystemRoles({ owner: "organization", principal: "apiKey" });
    case "USER":
      return getSystemRoles({
        owner: "organization",
        principal: "apiKey",
        legacy: false,
      });
  }
}

/** authorizeCreate throws a 401, 403, or 404 unless the caller may create the key, and returns the key's organization */
async function authorizeCreate(
  ctx: ServerContext,
  tx: Prisma.TransactionClient,
  input: CreateApiKeyInput,
): Promise<string> {
  switch (input.scope) {
    case "PROJECT":
      assertCanCreateProjectKey(ctx, input);
      return findProjectOrgId(tx, input.projectId);
    case "ORGANIZATION":
      assertAccess({
        ctx,
        action: "organization:CRUD_apiKeys",
        orgId: input.orgId,
      });
      assertCanGrantOrgOwnership(ctx, input);
      return input.orgId;
    case "USER":
      assertOwnUserKey(ctx, input);
      assertCanGrantOrgOwnership(ctx, input);
      return input.orgId;
  }
}

/** assertCanCreateProjectKey requires project key management, plus project ownership for a role that grants it */
function assertCanCreateProjectKey(
  ctx: ServerContext,
  { projectId, role }: Extract<CreateApiKeyInput, { scope: "PROJECT" }>,
) {
  assertAccess({ ctx, action: "apiKeys:CUD", projectId });
  if (!grantsAction(role, "projectMembers:manageOwnership")) return;
  assertAccess({ ctx, action: "projectMembers:manageOwnership", projectId });
}

/** assertOwnUserKey lets an organization member create a key bound to themselves only */
function assertOwnUserKey(
  ctx: ServerContext,
  input: Extract<CreateApiKeyInput, { scope: "USER" }>,
) {
  assertAccess({
    ctx,
    action: "organizationSettings:read",
    orgId: input.orgId,
  });
  if (principalUserId(ctx.principal) === input.userId) return;
  throw new ForbiddenError(userKeyOwnerOnly);
}

/** assertCanGrantOrgOwnership requires organization ownership for a role that grants it */
function assertCanGrantOrgOwnership(
  ctx: ServerContext,
  { orgId, role }: Exclude<CreateApiKeyInput, { scope: "PROJECT" }>,
) {
  if (!grantsAction(role, "organization:manageOwnership")) return;
  assertAccess({ ctx, action: "organization:manageOwnership", orgId });
}

/** grantsAction reports whether a role's catalog policies allow an action */
function grantsAction(role: SystemRole, action: Action): boolean {
  return systemRoleAccessRights[role].policies.some(
    (policy) =>
      policy.effect === "ALLOW" &&
      (policy.actions as Action[]).includes(action),
  );
}

/** principalUserId is the user a signed-in or ephemeral principal acts as */
function principalUserId(principal: Principal): string | undefined {
  if (principal.kind === "user") return principal.user.id;
  if (principal.kind === "ephemeral") return principal.userId;
  return undefined;
}

/** findProjectOrgId loads the organization of a live project, throwing a 404 for a missing one */
async function findProjectOrgId(
  tx: Prisma.TransactionClient,
  projectId: string,
): Promise<string> {
  const project = await tx.project.findFirst({
    where: { id: projectId, deletedAt: null },
    select: { orgId: true },
  });
  if (!project) throw new LangfuseNotFoundError("Project not found");
  return project.orgId;
}

/** toScopeId maps the input's scope to the repository's scope id */
function toScopeId(input: CreateApiKeyInput) {
  switch (input.scope) {
    case "PROJECT":
      return ProjectId(input.projectId);
    case "ORGANIZATION":
      return OrganizationId(input.orgId);
    case "USER":
      return UserId(input.userId);
  }
}

/** toCreatorId records the calling principal as the key's creator */
function toCreatorId(principal: Principal) {
  if (principal.kind === "user") return UserId(principal.user.id);
  if (principal.kind === "ephemeral") return UserId(principal.userId);
  if (principal.kind === "apiKey") return ApiKeyId(principal.apiKeyId);
  return "system";
}

/** projectIdOf is the project a project key belongs to */
function projectIdOf(input: CreateApiKeyInput): string | undefined {
  if (input.scope === "PROJECT") return input.projectId;
  return undefined;
}

/** CreateApiKeyInput names the resource a new api key belongs to and its settings, as tRPC and the public REST routes send them */
export type CreateApiKeyInput = (
  | { scope: "PROJECT"; projectId: string }
  | { scope: "ORGANIZATION"; orgId: string }
  | { scope: "USER"; orgId: string; userId: string }
) & {
  name?: string;
  expiresAt?: Date | null;
  role: SystemRole;
  predefinedKeys?: { publicKey: string; secretKey: string };
};
