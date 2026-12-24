/* eslint-disable @typescript-eslint/no-use-before-define */
import { Fragment, useEffect, useRef, useState } from "react";

import {
  systemRoleAccessRights,
  type Action,
  type SystemRolePolicy,
} from "@langfuse/shared/rbac";
import { type SystemRole } from "@langfuse/shared/src/db";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { cn } from "@/src/utils/tailwind";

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
}: {
  role: RoleOrRoles;
  /** resourceKinds limits the list to the permission kinds that apply. */
  resourceKinds?: ResourceKind[];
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
    .map((kind) => ({
      label: resourceKindLabels[kind],
      rows: groupByEntity(
        policies
          .filter((policy) => policy.resourceKind === kind)
          .flatMap((policy) => policy.actions),
      ),
    }))
    .filter((section) => section.rows.length > 0);

  return <PermissionSections sections={sections} />;
};

/** PermissionSection is a titled group of resources, each with the actions allowed on it. */
export type PermissionSection = {
  label: string;
  rows: { title: string; actions: string[] }[];
};

/** PermissionSections lists permissions by section, one row of action badges per resource. */
export const PermissionSections = ({
  sections,
}: {
  sections: PermissionSection[];
}) => (
  <div className="grid grid-cols-1 items-center gap-x-6 gap-y-1 pb-5 sm:grid-cols-[max-content_1fr] sm:gap-y-2">
    {sections.map((section) => (
      <Fragment key={section.label}>
        <SectionHeader label={section.label} />
        {section.rows.map((row) => (
          <div key={row.title} className="contents">
            <span className="pl-4 text-xs leading-tight font-bold whitespace-nowrap">
              {row.title}
            </span>
            <div className="flex flex-wrap gap-1 px-4 pb-2 sm:pb-0 sm:pl-0">
              {row.actions.map((action) => (
                <Badge key={action} color="outline" size="sm" text={action} />
              ))}
            </div>
          </div>
        ))}
      </Fragment>
    ))}
  </div>
);

/** SectionHeader adds a shadow while pinned. */
const SectionHeader = ({ label }: { label: string }) => {
  const ref = useRef<HTMLSpanElement>(null);
  const [stuck, setStuck] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let root: HTMLElement | null = el.parentElement;
    while (root && getComputedStyle(root).overflowY === "visible")
      root = root.parentElement;
    const observer = new IntersectionObserver(
      // Pinned headers clip by one pixel.
      ([entry]) => setStuck(entry.intersectionRatio < 1),
      { root, threshold: [1] },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <span
      ref={ref}
      className={cn(
        "bg-modal text-muted-foreground sticky -top-px z-10 col-span-full block px-4 pt-4 pb-2 text-[0.65rem] font-bold tracking-wider uppercase",
        stuck && "shadow-[0_8px_8px_-4px_hsl(var(--modal))]",
      )}
    >
      {label}
    </span>
  );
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

/** PermissionEntity is the entity prefix of every action in the vocabulary. */
type PermissionEntity = Action extends `${infer Entity}:${string}`
  ? Entity
  : never;

type EntityGroup = {
  entity: string;
  title: string;
  actions: string[];
};
