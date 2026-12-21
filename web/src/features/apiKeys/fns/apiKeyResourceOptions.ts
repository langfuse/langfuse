import { type ApiKeyResource } from "@/src/features/apiKeys/fns/apiKeyRoleDisabledReason";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { hasAccess } from "@/src/features/rbac/utils/checkAccess";

/** apiKeyResourceOptions lists the org and its projects a service key can be issued on, disabling those the caller can't create keys for. */
export function apiKeyResourceOptions({
  ctx,
  org,
  hasAdminApi,
}: {
  ctx: AuthorizationContext | undefined;
  org: ResourceOrganization;
  /** hasAdminApi reports the org's plan includes org keys. */
  hasAdminApi: boolean;
}): ApiKeyResourceOptions {
  return {
    organization: organizationOption(ctx, org, hasAdminApi),
    projects: org.projects
      .filter((project) => !project.deletedAt)
      .map((project) => projectOption(ctx, project)),
  };
}

/** organizationOption requires organization:CRUD_apiKeys and the admin API plan to issue org keys. */
function organizationOption(
  ctx: AuthorizationContext | undefined,
  org: ResourceOrganization,
  hasAdminApi: boolean,
): ApiKeyResourceOption {
  return {
    resource: { orgId: org.id },
    label: `${org.name} (all projects)`,
    disabledReason: organizationDisabledReason(ctx, org.id, hasAdminApi),
  };
}

/** organizationDisabledReason explains why the caller can't issue org keys. */
function organizationDisabledReason(
  ctx: AuthorizationContext | undefined,
  orgId: string,
  hasAdminApi: boolean,
): string | undefined {
  if (!hasAccess({ ctx, action: "organization:CRUD_apiKeys", orgId }))
    return "Requires org owner";
  if (!hasAdminApi) return "Not included in your plan";
  return undefined;
}

/** projectOption requires apiKeys:CUD on the project to issue project keys. */
function projectOption(
  ctx: AuthorizationContext | undefined,
  project: ResourceProject,
): ApiKeyResourceOption {
  const allowed = hasAccess({
    ctx,
    action: "apiKeys:CUD",
    projectId: project.id,
  });
  return {
    resource: { projectId: project.id },
    label: project.name,
    disabledReason: allowed ? undefined : "Requires project admin",
  };
}

/** ApiKeyResourceOption is a resource the picker offers, with why it's disabled if it is. */
export type ApiKeyResourceOption = {
  resource: ApiKeyResource;
  label: string;
  disabledReason?: string;
};

/** ApiKeyResourceOptions groups the picker's org option and project options. */
export type ApiKeyResourceOptions = {
  organization: ApiKeyResourceOption;
  projects: ApiKeyResourceOption[];
};

/** ResourceOrganization is the org and projects the session lists. */
type ResourceOrganization = {
  id: string;
  name: string;
  projects: ResourceProject[];
};

/** ResourceProject is a project the session lists. */
type ResourceProject = {
  id: string;
  name: string;
  deletedAt?: Date | string | null;
};
