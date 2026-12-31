/* eslint-disable @typescript-eslint/no-use-before-define */
import {
  systemRoleAccessRights,
  type Action,
  type OrganizationAction,
  type ProjectAction,
  type SystemRolePolicy,
} from "@langfuse/shared/rbac";
import { type SystemRole } from "@langfuse/shared/src/db";
import { PermissionSections } from "@/src/features/rbac/components/PermissionSections";

const resourceKindLabels: Record<ResourceKind, string> = {
  organization: "Organization",
  project: "Project",
};

const resourceKindOrder: ResourceKind[] = ["organization", "project"];

const actionOrder = [
  "read",
  "create",
  "update",
  "save",
  "delete",
  "CUD",
  "CRUD",
];

const entityLabels = {
  projects: "Project management",
  organization: "Organization",
  organizationMembers: "Organization members",
  groups: "Groups",
  organizationModels: "Organization models",
  organizationSettings: "Organization settings",
  organizationUsage: "Organization usage",
  organizationLlmApiKeys: "Organization LLM API keys",
  langfuseCloudBilling: "Billing",
  orgAuditLogs: "Organization audit logs",
  orgAuditLogExport: "Organization audit log export",
  projectAuditLogs: "Project audit logs",
  projectMembers: "Project members",
  projectGroups: "Project groups",
  apiKeys: "API keys",
  objects: "Objects",
  traces: "Traces",
  media: "Media",
  scores: "Scores",
  scoreConfigs: "Score configs",
  annotationQueues: "Annotation queues",
  annotationQueueAssignments: "Annotation queue assignments",
  project: "Project",
  integrations: "Integrations",
  datasets: "Datasets",
  prompts: "Prompts",
  skills: "Skills",
  promptProtectedLabels: "Prompt protected labels",
  dashboards: "Dashboards",
  reports: "Reports",
  models: "Models",
  batchExports: "Batch exports",
  evaluator: "Evaluators",
  evaluationRule: "Evaluation rules",
  evalJobExecution: "Eval job execution",
  evalDefaultModel: "Eval default model",
  llmApiKeys: "LLM API keys",
  llmSchemas: "LLM schemas",
  llmTools: "LLM tools",
  playground: "Playground",
  comments: "Comments",
  promptExperiments: "Prompt experiments",
  TableViewPresets: "Table view presets",
  SessionViews: "Session views",
  automations: "Automations",
  haloAutomations: "Halo automations",
  alerts: "Alerts",
  gateway: "AI Gateway",
  experiments: "Experiments",
  sessions: "Sessions",
  metrics: "Metrics",
  feedback: "Feedback",
  topics: "Topics",
} satisfies Record<PermissionEntity, string>;

/** RolePermissionList groups permissions by resource kind and entity. */
export const RolePermissionList = ({
  role,
  resourceKinds = resourceKindOrder,
  limit,
}: {
  role: RoleOrRoles;
  /** resourceKinds limits the list to the permission kinds that apply. */
  resourceKinds?: ResourceKind[];
  /** limit marks the permissions it withholds as missing. */
  limit?: PermissionLimit;
}) => {
  const policies = rolePolicies(role, resourceKinds);

  if (policies.length === 0)
    return (
      <p className="text-muted-foreground text-xs italic">
        No permissions granted.
      </p>
    );

  const sections = resourceKindOrder
    .filter((kind) => resourceKinds.includes(kind))
    .map((kind) => {
      const kindPolicies = policies.filter(
        (policy) => policy.resourceKind === kind,
      );
      const missing = missingScopes(kindPolicies, limit);
      return {
        label: resourceKindLabels[kind],
        rows: groupByEntity(
          kindPolicies.flatMap((policy) => policy.actions),
        ).map((group) => ({
          title: group.title,
          actions: group.actions,
          missingLabels: Object.fromEntries(
            group.actions.map((action) => [
              action,
              missingLabel(missing, toScope(group.entity, action), limit),
            ]),
          ),
        })),
      };
    })
    .filter((section) => section.rows.length > 0);

  return <PermissionSections sections={sections} />;
};

/** groupByEntity groups scope actions by entity and sorts each group. */
const groupByEntity = (scopes: string[]): EntityGroup[] => {
  const byEntity = new Map<string, string[]>();
  for (const scope of scopes) {
    const separator = scope.indexOf(":");
    const entity = separator === -1 ? scope : scope.slice(0, separator);
    const action = separator === -1 ? scope : scope.slice(separator + 1);
    const actions = byEntity.get(entity) ?? [];
    if (!actions.includes(action)) actions.push(action);
    byEntity.set(entity, actions);
  }
  return Array.from(byEntity.entries()).map(([entity, actions]) => ({
    entity,
    title: entityLabel(entity),
    actions: [...actions].sort(compareActions),
  }));
};

/** toScope rejoins an entity and action that groupByEntity split. */
const toScope = (entity: string, action: string): string => {
  if (entity === action) return action;
  return `${entity}:${action}`;
};

/** missingLabel is the limit's label for a missing scope. */
const missingLabel = (
  missing: ReadonlySet<string>,
  scope: string,
  limit: PermissionLimit | undefined,
): string | undefined => {
  if (!missing.has(scope)) return undefined;
  return limit?.label;
};

/** missingScopes lists the actions of the policies that the limit withholds. */
const missingScopes = (
  policies: SystemRolePolicy[],
  limit: PermissionLimit | undefined,
): Set<string> => {
  if (!limit) return new Set();
  return new Set(
    policies
      .flatMap(toPermissions)
      .filter((permission) => !limit.isHeld(permission))
      .map((permission) => permission.action),
  );
};

/** entityLabel is an entity's display name, falling back to its id. */
const entityLabel = (entity: string): string => {
  if (!Object.hasOwn(entityLabels, entity)) return entity;
  return entityLabels[entity as PermissionEntity];
};

/** compareActions puts unranked actions last, alphabetically. */
const compareActions = (a: string, b: string): number => {
  const rankA = actionOrder.indexOf(a);
  const rankB = actionOrder.indexOf(b);
  if (rankA === -1 && rankB === -1) return a.localeCompare(b);
  if (rankA === -1) return 1;
  if (rankB === -1) return -1;
  return rankA - rankB;
};

export const rolePermissionCountLabel = (
  role: RoleOrRoles,
  resourceKinds: ResourceKind[] = resourceKindOrder,
): string =>
  `${rolePermissionCount(role, resourceKinds)} ${rolePermissionNoun(role, resourceKinds)}`;

export const rolePermissionNoun = (
  role: RoleOrRoles,
  resourceKinds: ResourceKind[] = resourceKindOrder,
): string =>
  rolePermissionCount(role, resourceKinds) === 1 ? "permission" : "permissions";

export const rolePermissionCount = (
  role: RoleOrRoles,
  resourceKinds: ResourceKind[] = resourceKindOrder,
): number =>
  new Set(
    rolePolicies(role, resourceKinds).flatMap((policy) =>
      policy.actions.map((action) => `${policy.resourceKind}/${action}`),
    ),
  ).size;

/** limitedPermissionCount counts the role's permissions the limit leaves, or all of them without one. */
export const limitedPermissionCount = (
  role: RoleOrRoles,
  resourceKinds: ResourceKind[] | undefined,
  limit: PermissionLimit | undefined,
): number => {
  if (!limit) return rolePermissionCount(role, resourceKinds);
  return new Set(
    rolePolicies(role, resourceKinds)
      .flatMap(toPermissions)
      .filter((permission) => limit.isHeld(permission))
      .map((permission) => `${permission.resourceKind}/${permission.action}`),
  ).size;
};

/** toPermissions pairs each of a policy's actions with its resource kind. */
const toPermissions = (policy: SystemRolePolicy): Permission[] => {
  if (policy.resourceKind === "organization")
    return policy.actions.map((action) => ({
      resourceKind: "organization",
      action,
    }));
  return policy.actions.map((action) => ({ resourceKind: "project", action }));
};

/** rolePolicies is the policies of one or more roles, limited to the given resource kinds. */
const rolePolicies = (
  role: RoleOrRoles,
  resourceKinds: ResourceKind[] = resourceKindOrder,
): SystemRolePolicy[] =>
  toRoles(role)
    .flatMap((r) => systemRoleAccessRights[r].policies)
    .filter((policy) => resourceKinds.includes(policy.resourceKind));

export const toRoles = (role: RoleOrRoles): readonly SystemRole[] =>
  typeof role === "string" ? [role] : role;

export type RoleOrRoles = SystemRole | readonly SystemRole[];

export type ResourceKind = SystemRolePolicy["resourceKind"];

/** Permission is one action of a resource kind. */
export type Permission =
  | { resourceKind: "organization"; action: OrganizationAction }
  | { resourceKind: "project"; action: ProjectAction };

/** PermissionLimit withholds the permissions isHeld rejects, explained by label. */
export type PermissionLimit = {
  isHeld: (permission: Permission) => boolean;
  label: string;
};

/** PermissionEntity is the entity prefix of every action in the vocabulary. */
type PermissionEntity = Action extends `${infer Entity}:${string}`
  ? Entity
  : never;

type EntityGroup = {
  entity: string;
  title: string;
  actions: string[];
};
