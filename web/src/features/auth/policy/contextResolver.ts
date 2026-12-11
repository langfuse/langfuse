import { type Session } from "next-auth";

import {
  type ApiKey,
  type ApiKeyScope,
  type Prisma,
  type PrismaClient,
  prisma as defaultPrisma,
} from "@langfuse/shared/src/db";
import {
  CloudConfigSchema,
  type InternalServerError,
  type ServiceUnavailableError,
} from "@langfuse/shared";
import {
  ApiKeyId,
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
  ephemeralRoleId,
  hasOrganizationKind,
  isOrgAction,
  systemRoleAccessRights,
  untag,
  type Action,
  type ResourceId,
  type TenantId,
} from "@langfuse/shared/rbac";

import {
  getGroupRolesForUser,
  getRolesForPrincipal,
} from "@/src/features/rbac/getRolesForPrincipal";
import { getOrganizationPlanServerSide } from "@langfuse/shared/src/server";
import {
  OrganizationRepository,
  type GetOrganizationResult,
  type OrganizationWithProjects,
} from "./organizationRepository";
import { authorize } from "@/src/features/rbac/authorize";
import { type Policy, type Role } from "@/src/features/rbac/types";
import { infrastructureError } from "./infrastructureError";
import {
  type AuthorizationContext,
  type BoundResource,
  type ErrorResult,
  type Principal,
  type PrincipalOrganization,
  type Success,
} from "./types";

/** ContextResolver materializes an authenticated credential into its `AuthorizationContext`, loading and enriching the org it implies. */
export class ContextResolver {
  constructor(
    private readonly orgs: OrganizationRepository = new OrganizationRepository(),
    private readonly prisma: PrismaClient = defaultPrisma,
  ) {}

  /** resolve turns a verified credential into its context, collapsing a missing org to a 500 invariant break and a failed policy load to a generic infrastructure error. */
  async resolve(params: ResolveContextParams): Promise<Resolved> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- Compatibility until the next major version.
      switch (params.authorization) {
        case "admin":
          return this.resolveAdmin();
        case "ephemeral":
          return await this.resolveEphemeral(params);
        case "session":
          return await this.resolveSession(params);
        case "publicKey":
        case "privateKey":
          return await this.resolveApiKey(params);
        default: {
          const exhaustiveCheck: never = params;
          throw new Error(`unknown credential: ${String(exhaustiveCheck)}`);
        }
      }
    } catch (error) {
      return infrastructureError(
        `failed to resolve authorization context for ${credentialLabel(params)}`,
        error,
      );
    }
  }

  /** resolveAdmin grants the admin key its OWNER context. */
  private resolveAdmin(): Resolved {
    return { success: true, context: adminContext() };
  }

  /** resolveEphemeral narrows a user to an ephemeral credential's actions on its resources, as the intersection of its and the user's policy sets. */
  private async resolveEphemeral({
    userId,
    actions,
    resources,
  }: EphemeralCredential): Promise<Resolved> {
    const [found, userPolicies] = await Promise.all([
      this.orgs.getOrganizationsByUserId(userId),
      getPoliciesForUser(this.prisma, userId),
    ]);
    if (!found.success) return found;
    const organizations = found.organizations.map(toPrincipalOrganization);
    return {
      success: true,
      context: {
        principal: { kind: "ephemeral", userId, organizations },
        policies: [
          ephemeralPolicies(actions, resources, organizations),
          userPolicies,
        ],
      },
    };
  }

  /** resolveSession binds a signed-in user to their session's orgs, keeping only the projects their policies let them read. */
  private async resolveSession({
    session,
  }: SessionCredential): Promise<Resolved> {
    const userPolicies = await getPoliciesForUser(this.prisma, session.user.id);
    const policies = [userPolicies];
    const principal = toUserPrincipal(session.user, policies);
    return { success: true, context: { principal, policies } };
  }

  /** resolveApiKey materializes an api key's context from its org and stored roles. */
  private async resolveApiKey({
    apiKey,
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- Compatibility until the next major version.
    authorization,
  }: ApiKeyCredential): Promise<Resolved> {
    const org = await this.getPrincipalOrganization(apiKey);
    if (!org.success) return org;
    const { organization } = org;
    const principal: Principal = {
      kind: "apiKey",
      apiKeyId: apiKey.id,
      userId: apiKey.createdByUserId,
      isInAppAgentKey: apiKey.isInAppAgentKey,
      publicKey: apiKey.publicKey,
      scope: apiKey.scope,
      presentation: authorization,
      organizations: [organization],
      boundResource: boundResourceFor(apiKey, organization),
    };
    const policies = await getPoliciesForApiKey(this.prisma, {
      apiKeyId: apiKey.id,
      userId: apiKey.userId,
      scope: apiKey.scope,
    });
    if (authorization === "publicKey") {
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- Compatibility until the next major version.
      const narrowed = publicBearerPolicies(
        { principal, policies },
        apiKey,
        organization,
      );
      return { success: true, context: { principal, policies: narrowed } };
    }
    return { success: true, context: { principal, policies } };
  }

  /** getPrincipalOrganization loads and derives the key's `PrincipalOrganization`, collapsing a null miss to a 500 invariant break. */
  private async getPrincipalOrganization(
    apiKey: ApiKey,
  ): Promise<
    | (Success & { organization: PrincipalOrganization })
    | ErrorResult<InternalServerError | ServiceUnavailableError>
  > {
    const found = await this.loadOrganization(apiKey);
    if (!found.success) return found;
    if (!found.organization) {
      return infrastructureError(
        `verified key ${apiKey.id} resolved to no organization`,
      );
    }
    return {
      success: true,
      organization: toPrincipalOrganization(found.organization),
    };
  }

  /** loadOrganization loads the key's org by its scope: an org or user key by orgId, a project key by its bound projectId. */
  private async loadOrganization(
    apiKey: ApiKey,
  ): Promise<GetOrganizationResult> {
    if (apiKey.scope === "ORGANIZATION" || apiKey.scope === "USER") {
      if (apiKey.orgId === null) {
        return infrastructureError(
          `${apiKey.scope.toLowerCase()} key ${apiKey.id} has no orgId`,
        );
      }
      return this.orgs.getOrganizationByOrgId(apiKey.orgId);
    }
    if (apiKey.projectId === null) {
      return infrastructureError(`project key ${apiKey.id} has no projectId`);
    }
    return this.orgs.getOrganizationByProjectId(apiKey.projectId);
  }
}

/** getPoliciesForApiKey loads one policy set per principal an api key acts as: its user's for a user key, then its own. */
export async function getPoliciesForApiKey(
  prisma: Prisma.TransactionClient,
  {
    apiKeyId,
    userId,
    scope,
  }: { apiKeyId: string; userId?: string | null; scope: ApiKeyScope },
): Promise<Policy[][]> {
  const keyRoles = getRolesForPrincipal(prisma, ApiKeyId(apiKeyId));
  if (scope !== "USER") return [toPolicies(await keyRoles)];
  // An empty user set denies a user key whose user is gone.
  if (!userId) return [[], toPolicies(await keyRoles)];
  const [userPolicies, ownRoles] = await Promise.all([
    getPoliciesForUser(prisma, userId),
    keyRoles,
  ]);
  return [userPolicies, toPolicies(ownRoles)];
}

/** getPoliciesForUser loads the policy set a user's own and group roles bind. */
export async function getPoliciesForUser(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<Policy[]> {
  const [ownRoles, groupRoles] = await Promise.all([
    getRolesForPrincipal(tx, UserId(userId)),
    getGroupRolesForUser(tx, userId),
  ]);
  return toPolicies([...ownRoles, ...groupRoles]);
}

/**
 * publicBearerPolicies narrows a public-key bearer to scores:save on its own project, granted only when the key's stored roles allow it there.
 * @deprecated Public bearer authentication will be removed in the next major version.
 */
function publicBearerPolicies(
  roleContext: AuthorizationContext,
  apiKey: ApiKey,
  org: PrincipalOrganization,
): Policy[][] {
  const tenantId = OrganizationId(org.orgId);
  const project = ProjectId(apiKey.projectId!);
  if (!authorize(roleContext, tenantId, "scores:save", project).success) {
    return [];
  }
  const resources = [project];
  const roleId = SystemRoleId("SCORES_INGEST");
  return [
    systemRoleAccessRights.SCORES_INGEST.policies.map((policy) => ({
      id: `${roleId}:${policy.resourceKind}`,
      roleId,
      tenantId,
      effect: policy.effect,
      actions: policy.actions,
      resources,
    })),
  ];
}

/** adminContext grants the admin principal OWNER permissions across all tenants. */
export function adminContext(): AuthorizationContext {
  const principal: Principal = { kind: "admin", userId: null };
  const roleId = SystemRoleId("OWNER");
  const tenantId = OrganizationId("*");
  const policies: Policy[] = systemRoleAccessRights.OWNER.policies.map(
    (policy) => ({
      id: `${roleId}:${policy.resourceKind}`,
      roleId,
      tenantId,
      effect: policy.effect,
      actions: policy.actions,
      resources: [
        policy.resourceKind === "organization"
          ? OrganizationId("*")
          : ProjectId("*"),
      ],
    }),
  );
  return { principal, policies: [policies] };
}

/** ephemeralPolicies binds an ephemeral credential's actions to each of its resources, dropping resources outside the user's orgs and actions of the other resource kind. */
function ephemeralPolicies(
  actions: Action[],
  resources: ResourceId[],
  organizations: PrincipalOrganization[],
): Policy[] {
  return resources.flatMap((resource) => {
    const tenantId = tenantOf(resource, organizations);
    const scoped = actions.filter(
      (action) => isOrgAction(action) === hasOrganizationKind(resource),
    );
    if (!tenantId || scoped.length === 0) return [];
    return [
      {
        id: `${ephemeralRoleId}:${resource}`,
        roleId: ephemeralRoleId,
        tenantId,
        effect: "ALLOW",
        actions: scoped,
        resources: [resource],
      },
    ];
  });
}

/** tenantOf is the tenant of the user org owning resource, or undefined for a wildcard or a resource outside them. */
function tenantOf(
  resource: ResourceId,
  organizations: PrincipalOrganization[],
): TenantId | undefined {
  const id = untag(resource);
  const owner = organizations.find((org) => {
    if (hasOrganizationKind(resource)) return org.orgId === id;
    return org.projectIds.includes(id);
  });
  if (!owner) return undefined;
  return OrganizationId(owner.orgId);
}

/** credentialLabel names a credential in diagnostics by its id, never its secret. */
function credentialLabel(params: ResolveContextParams): string {
  if ("apiKey" in params) return `api key ${params.apiKey.id}`;
  if ("session" in params) return `session of user ${params.session.user.id}`;
  if ("userId" in params)
    return `ephemeral credential of user ${params.userId}`;
  return "the admin key";
}

/** toPolicies flattens a principal's roles into its one policy set. */
function toPolicies(roles: Role[]): Policy[] {
  return roles.flatMap((role) => role.policies);
}

/** boundResourceFor is the target a request resolves against with no header: the key's org, narrowed to its project when the key is project-scoped. */
function boundResourceFor(
  apiKey: ApiKey,
  org: PrincipalOrganization,
): BoundResource {
  if (apiKey.scope !== "PROJECT") return { orgId: org.orgId };
  return { orgId: org.orgId, projectId: apiKey.projectId! };
}

/** toPrincipalOrganization derives an org's `PrincipalOrganization` caps and liveness from its raw row. */
function toPrincipalOrganization(
  org: OrganizationWithProjects,
): PrincipalOrganization {
  const cloudConfig = getCloudConfig(org);
  return {
    orgId: org.id,
    organizationCreatedAt: org.createdAt.toISOString(),
    plan: getOrganizationPlanServerSide(cloudConfig),
    rateLimitOverrides: cloudConfig?.rateLimitOverrides ?? [],
    projectIds: org.projects.map((p) => p.id),
    isIngestionSuspended: org.cloudFreeTierUsageThresholdState === "BLOCKED",
    accessAuditLogEnabled: org.accessAuditLogEnabled,
  };
}

/** toUserPrincipal maps a session user to its principal, binding only the org projects the policies let the user read. */
function toUserPrincipal(user: SessionUser, policies: Policy[][]): Principal {
  return {
    kind: "user",
    user: { id: user.id, name: user.name ?? null, email: user.email ?? null },
    organizations: user.organizations.map((org) =>
      toSessionOrganization(org, policies),
    ),
  };
}

/** toSessionOrganization maps a session org to its principal org, keeping its readable projects. */
function toSessionOrganization(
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

/** getCloudConfig parses an org's raw cloud-config json, or undefined when unset. */
function getCloudConfig(
  org: OrganizationWithProjects,
): CloudConfigSchema | undefined {
  return org.cloudConfig ? CloudConfigSchema.parse(org.cloudConfig) : undefined;
}

/** ResolveContextParams is a verified credential: an api key with how it was presented, an ephemeral credential, a signed-in session, or the admin key. */
export type ResolveContextParams =
  | ApiKeyCredential
  | EphemeralCredential
  | SessionCredential
  | AdminCredential;

/** ApiKeyCredential is a verified api key with how it was presented. */
export type ApiKeyCredential = {
  /** @deprecated Remove in the next major version when all API-key authentication is private. */
  authorization: "publicKey" | "privateKey";
  apiKey: ApiKey;
};

/** EphemeralCredential is a verified short-lived grant of actions on resources, on behalf of a user. */
export type EphemeralCredential = {
  authorization: "ephemeral";
  userId: string;
  actions: Action[];
  resources: ResourceId[];
};

/** SessionCredential is a signed-in session, built before its principal and policies are resolved. */
export type SessionCredential = {
  authorization: "session";
  session: Omit<Session, "principal" | "policies"> & { user: SessionUser };
};

/** AdminCredential is the verified self-host admin key. */
type AdminCredential = { authorization: "admin" };

/** Resolved is the materialized context, or a generic 500/503 when the key's org or policies cannot be loaded. */
export type Resolved =
  | (Success & { context: AuthorizationContext })
  | ErrorResult<InternalServerError | ServiceUnavailableError>;

type SessionUser = NonNullable<Session["user"]>;

type SessionOrganization = SessionUser["organizations"][number];
