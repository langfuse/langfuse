import { type Role, type SystemRole } from "../../db";
import {
  organizationRoleAccessRights,
  organizationScopes,
  type OrganizationScope,
} from "./organizationAccessRights";
import {
  projectRoleAccessRights,
  projectScopes,
  type ProjectScope,
} from "./projectAccessRights";

/** allProjectActions is the full project action vocabulary. */
export const allProjectActions: ProjectAction[] = [...projectScopes];

/** allOrganizationActions is the full organization action vocabulary. */
export const allOrganizationActions: OrganizationAction[] = [
  ...organizationScopes,
];

/** organizationActionSet is allOrganizationActions indexed for membership tests. */
const organizationActionSet: ReadonlySet<string> = new Set(organizationScopes);

/** isOrgAction reports whether an action belongs to the disjoint org vocabulary. */
export const isOrgAction = (action: Action): action is OrganizationAction =>
  organizationActionSet.has(action);

/** Effect is whether a policy grants or denies its actions. */
export type Effect = "ALLOW" | "DENY";

/** ProjectAction is an action assignable to a project policy. */
export type ProjectAction = ProjectScope;

/** OrganizationAction is an action assignable to an organization policy. */
export type OrganizationAction = OrganizationScope;

/** Action is any checkable action. */
export type Action = ProjectAction | OrganizationAction;

/** SystemRolePolicy is a catalog policy before its resource is bound. */
export type SystemRolePolicy =
  | {
      resourceKind: "organization";
      actions: OrganizationAction[];
      effect: Effect;
    }
  | { resourceKind: "project"; actions: ProjectAction[]; effect: Effect };

/** SystemRoleTag marks a role's principal kind, the api-key owner scopes it can be assigned to, or `"legacy"` for a role still valid on existing keys but no longer offered for new ones. */
export type SystemRoleTag =
  | "principal:apiKey"
  | "principal:user"
  | "owner:organization"
  | "owner:project"
  | "owner:user"
  | "legacy";

/** SystemRoleDefinition is an in-code system role's catalog entry: metadata plus its resource-less policies. */
export type SystemRoleDefinition = {
  id: SystemRole;
  name: string;
  description: string;
  policies: SystemRolePolicy[];
  tags: SystemRoleTag[];
};

/** allow builds a resource-less `SystemRolePolicy`, correlating its action vocabulary to the resource kind. */
const allow = <K extends SystemRolePolicy["resourceKind"]>(
  resourceKind: K,
  actions: Extract<SystemRolePolicy, { resourceKind: K }>["actions"],
  effect: SystemRolePolicy["effect"] = "ALLOW",
): SystemRolePolicy => ({ resourceKind, actions, effect }) as SystemRolePolicy;

/** userRoleAccessRights builds a user role's org- and project-kind policies from the per-role access-right tables. */
const userRoleAccessRights = (role: Role): SystemRolePolicy[] => [
  allow("organization", organizationRoleAccessRights[role]),
  allow("project", projectRoleAccessRights[role]),
];

/** orgKeyProjectActions are the project-kind actions an ORGANIZATION key holds against its own projects. */
const orgKeyProjectActions: ProjectAction[] = [
  "project:read",
  "apiKeys:read",
  "apiKeys:CUD",
  "projectMembers:read",
  "projectMembers:CUD",
  "project:update",
  "project:delete",
];

/** projectKeyActions is the project vocabulary a PROJECT key holds, less the project-administration actions reserved for ORGANIZATION keys and the session user. */
const projectKeyActions: ProjectAction[] = allProjectActions.filter(
  (action) =>
    action === "project:read" || !orgKeyProjectActions.includes(action),
);

/** systemRoleAccessRights maps each `SystemRole` to its rich definition; the resolver binds each policy to concrete org/project resources. */
export const systemRoleAccessRights: Record<SystemRole, SystemRoleDefinition> =
  {
    OWNER: {
      id: "OWNER",
      name: "Owner",
      description: "Full access, plus billing and account deletion.",
      policies: userRoleAccessRights("OWNER"),
      tags: ["principal:user", "principal:apiKey", "owner:organization"],
    },
    ADMIN: {
      id: "ADMIN",
      name: "Admin",
      description: "All read and write privileges.",
      policies: userRoleAccessRights("ADMIN"),
      tags: [
        "principal:user",
        "principal:apiKey",
        "owner:organization",
        "owner:project",
        "owner:user",
      ],
    },
    MEMBER: {
      id: "MEMBER",
      name: "Member",
      description: "Work within the organization and its projects.",
      policies: userRoleAccessRights("MEMBER"),
      tags: [
        "principal:user",
        "principal:apiKey",
        "owner:organization",
        "owner:project",
        "owner:user",
      ],
    },
    VIEWER: {
      id: "VIEWER",
      name: "Viewer",
      description: "Read-only privileges.",
      policies: userRoleAccessRights("VIEWER"),
      tags: [
        "principal:user",
        "principal:apiKey",
        "owner:organization",
        "owner:project",
        "owner:user",
      ],
    },
    NONE: {
      id: "NONE",
      name: "None",
      description: "No organization or project access.",
      policies: userRoleAccessRights("NONE"),
      tags: ["principal:user"],
    },
    LEGACY_PROJECT_API_KEY: {
      id: "LEGACY_PROJECT_API_KEY",
      name: "Project API key",
      description: "Read and write within a single project.",
      policies: [allow("project", projectKeyActions)],
      tags: ["principal:apiKey", "legacy", "owner:project"],
    },
    LEGACY_ORGANIZATION_API_KEY: {
      id: "LEGACY_ORGANIZATION_API_KEY",
      name: "Organization API key",
      description: "Administer the organization and all of its projects.",
      policies: [
        allow("organization", allOrganizationActions),
        allow("project", orgKeyProjectActions),
      ],
      tags: ["principal:apiKey", "legacy", "owner:organization"],
    },
    INGEST: {
      id: "INGEST",
      name: "Ingestion",
      description: "Create scores and traces from application telemetry.",
      policies: [
        allow("project", [
          "traces:create",
          "scores:save",
          "media:create",
          "project:read",
        ]),
      ],
      tags: ["principal:apiKey", "legacy"],
    },
    APPLICATION: {
      id: "APPLICATION",
      name: "Application",
      description:
        "Send traces and fetch prompts and skills for your application.",
      policies: [
        allow("project", [
          "traces:create",
          "scores:save",
          "media:create",
          "project:read",
          "prompts:read",
          "skills:read",
          "objects:publish",
        ]),
      ],
      tags: [
        "principal:apiKey",
        "owner:organization",
        "owner:project",
        "owner:user",
      ],
    },
    SCORES_INGEST: {
      id: "SCORES_INGEST",
      name: "Scores ingestion",
      description: "Submit scores from a web application.",
      policies: [allow("project", ["scores:save"])],
      tags: [
        "principal:apiKey",
        "owner:organization",
        "owner:project",
        "owner:user",
      ],
    },
    AI_GATEWAY: {
      id: "AI_GATEWAY",
      name: "AI Gateway",
      description: "Route model requests through the AI Gateway.",
      policies: [allow("organization", ["gateway:read", "gateway:invoke"])],
      tags: ["principal:user"],
    },
    AI_GATEWAY_INFERENCE: {
      id: "AI_GATEWAY_INFERENCE",
      name: "AI Gateway inference",
      description: "Route model requests through the AI Gateway.",
      policies: [allow("organization", ["gateway:invoke"])],
      tags: ["principal:apiKey", "owner:organization", "owner:user"],
    },
  };

/** getSystemRoles lists, in catalog order, the system roles matching every given filter. */
export function getSystemRoles(filter: SystemRoleFilter = {}): SystemRole[] {
  return (Object.keys(systemRoleAccessRights) as SystemRole[]).filter((role) =>
    matchesFilter(systemRoleAccessRights[role].tags, filter),
  );
}

/** getSystemRolesGranting lists, in catalog order, the system roles whose policies allow the action */
export function getSystemRolesGranting(action: Action): SystemRole[] {
  return (Object.keys(systemRoleAccessRights) as SystemRole[]).filter((role) =>
    grantsAction(systemRoleAccessRights[role].policies, action),
  );
}

/** matchesFilter reports whether a role's tags satisfy every given filter. */
function matchesFilter(
  tags: SystemRoleTag[],
  { owner, principal, legacy }: SystemRoleFilter,
): boolean {
  if (owner && !tags.includes(`owner:${owner}`)) return false;
  if (principal && !tags.includes(`principal:${principal}`)) return false;
  if (legacy === undefined) return true;
  return tags.includes("legacy") === legacy;
}

/** grantsAction reports whether some policy allows the action and none denies it */
function grantsAction(policies: SystemRolePolicy[], action: Action): boolean {
  const effects = policies
    .filter((policy) => (policy.actions as Action[]).includes(action))
    .map((policy) => policy.effect);
  return effects.includes("ALLOW") && !effects.includes("DENY");
}

/** SystemRoleFilter narrows getSystemRoles to roles an api key of an owner scope can hold, roles of a principal kind, or legacy or current roles. */
type SystemRoleFilter = {
  owner?: "project" | "organization" | "user";
  principal?: "user" | "apiKey";
  legacy?: boolean;
};
