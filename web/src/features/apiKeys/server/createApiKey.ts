import * as z from "zod";

import {
  ForbiddenError,
  hasEntitlementBasedOnPlan,
  InvalidRequestError,
  StringNoHTML,
} from "@langfuse/shared";
import { type SystemRole } from "@langfuse/shared/src/db";
import * as apiKeyRepository from "@langfuse/shared/src/server/auth/apiKeys";
import {
  ApiKeyId,
  getSystemRoles,
  OrganizationId,
  ProjectId,
  systemRoleAccessRights,
  SystemRoleId,
  UserId,
  type OrganizationAction,
} from "@langfuse/shared/rbac";

import { apiKeyRolesOfferedForScope } from "@/src/features/apiKeys/fns/apiKeyRolesOfferedForScope";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { type Principal } from "@/src/features/auth/policy/types";
import { type ServerContext } from "@/src/features/context/server";
import { withTransaction } from "@/src/features/context/withTransaction";
import { assertAccess } from "@/src/features/rbac/utils/checkAccess";

const userKeyOwnerOnly = "User API keys can only be created for yourself";
// reads and deletes stay ungated so a downgraded organization can still revoke its keys
const adminApiNotEntitled =
  "Unauthorized, user does not have access to entitlement: admin-api";
const orgOwnershipAction: OrganizationAction = "organization:manageOwnership";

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
const userRole = z.enum(apiKeyRolesOfferedForScope("user"));

const projectOwner = z.object({
  scope: z.literal("PROJECT"),
  orgId: z.string(),
  projectId: z.string(),
});
const organizationOwner = z.object({
  scope: z.literal("ORGANIZATION"),
  orgId: z.string(),
});
const userOwner = z.object({
  scope: z.literal("USER"),
  orgId: z.string(),
  userId: z.string(),
});

/** CreateApiKeySchema names the project, organization, or user a new api key belongs to, its role, and its settings */
export const CreateApiKeySchema = z.discriminatedUnion("scope", [
  projectOwner.extend({ role: projectRole, ...settings }),
  organizationOwner.extend({ role: organizationRole, ...settings }),
  userOwner.extend({ role: userRole, ...settings }),
]);

/** CreateApiKeyInputSchema widens CreateApiKeySchema with the legacy roles, optional settings, and predefined keys the public REST routes send */
const CreateApiKeyInputSchema = z
  .discriminatedUnion("scope", [projectOwner, organizationOwner, userOwner])
  .and(
    z.object({
      name: z.string().optional(),
      expiresAt: z.date().nullish(),
      role: z.enum(getSystemRoles({ principal: "apiKey" })),
      predefinedKeys: z
        .object({ publicKey: z.string(), secretKey: z.string() })
        .optional(),
    }),
  );

/** createApiKey creates one api key of the project, organization, or user it claims, once the caller may, and audits it as the caller */
export async function createApiKey({
  ctx,
  input,
}: {
  ctx: ServerContext;
  input: CreateApiKeyInput;
}) {
  assertRoleOfferedForScope(input);
  assertCreateAccess(ctx, input);
  assertCanGrantOwnership(ctx, input);
  return withTransaction(ctx, async (txCtx, tx) => {
    const created = await apiKeyRepository.createApiKey(tx, {
      tenant: OrganizationId(input.orgId),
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
        orgId: input.orgId,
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
      return getSystemRoles({ owner: "user", principal: "apiKey" });
  }
}

/** assertCreateAccess throws a 401 or 403 unless the caller may create the key */
function assertCreateAccess(ctx: ServerContext, input: CreateApiKeyInput) {
  switch (input.scope) {
    case "PROJECT":
      return assertAccess({
        ctx,
        action: "apiKeys:CUD",
        projectId: input.projectId,
        orgId: input.orgId,
      });
    case "ORGANIZATION":
      assertAccess({
        ctx,
        action: "organization:CRUD_apiKeys",
        orgId: input.orgId,
      });
      return assertAdminApiEntitlement(ctx.principal, input.orgId);
    case "USER":
      return assertOwnUserKey(ctx, input);
  }
}

/** assertCanGrantOwnership requires organization:manageOwnership before granting a role that holds it */
function assertCanGrantOwnership(ctx: ServerContext, input: CreateApiKeyInput) {
  if (!grantsOrgOwnership(input.role)) return;
  assertAccess({ ctx, action: orgOwnershipAction, orgId: input.orgId });
}

/** grantsOrgOwnership reports whether a role's catalog policies allow organization:manageOwnership */
function grantsOrgOwnership(role: SystemRole): boolean {
  return systemRoleAccessRights[role].policies.some(
    (policy) =>
      policy.resourceKind === "organization" &&
      policy.effect === "ALLOW" &&
      (policy.actions as readonly string[]).includes(orgOwnershipAction),
  );
}

/** assertAdminApiEntitlement throws a 403 unless the organization's plan includes organization-scoped keys */
function assertAdminApiEntitlement(principal: Principal, orgId: string) {
  if (principal.kind === "admin") return;
  const plan =
    principal.organizations.find((org) => org.orgId === orgId)?.plan ?? "oss";
  if (hasEntitlementBasedOnPlan({ plan, entitlement: "admin-api" })) return;
  throw new ForbiddenError(adminApiNotEntitled);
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
  if (isUser(ctx, input.userId)) return;
  throw new ForbiddenError(userKeyOwnerOnly);
}

/** isUser reports whether a signed-in or ephemeral principal acts as the user */
function isUser(ctx: ServerContext, userId: string): boolean {
  const { principal } = ctx;
  if (principal.kind === "user") return principal.user.id === userId;
  if (principal.kind === "ephemeral") return principal.userId === userId;
  return false;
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
export type CreateApiKeyInput = z.infer<typeof CreateApiKeyInputSchema>;
