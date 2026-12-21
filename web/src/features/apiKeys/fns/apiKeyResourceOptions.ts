import { type ApiKeyResource } from "@/src/features/apiKeys/fns/apiKeyRoleDisabledReason";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { hasAccess } from "@/src/features/rbac/utils/checkAccess";

/** apiKeyResourceOptions lists the org and its projects a service key can be issued on, disabling those the caller can't create keys for. */
export function apiKeyResourceOptions({
  ctx,
  org,
}: {
  ctx: AuthorizationContext | undefined;
  org: ResourceOrganization;
}): ApiKeyResourceOptions {
  return {
    organization: organizationOption(ctx, org),
    projects: org.projects
      .filter((project) => !project.deletedAt)
      .map((project) => projectOption(ctx, project)),
  };
}

/** organizationOption requires organization:CRUD_apiKeys to issue org keys. */
function organizationOption(
  ctx: AuthorizationContext | undefined,
  org: ResourceOrganization,
): ApiKeyResourceOption {
  const allowed = hasAccess({
    ctx,
    action: "organization:CRUD_apiKeys",
    orgId: org.id,
  });
  return {
    resource: { orgId: org.id },
    label: `${org.name} (all projects)`,
    disabledReason: allowed ? undefined : "Requires org owner",
  };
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
