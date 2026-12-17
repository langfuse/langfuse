import { type ProjectScope } from "@langfuse/shared";

type ApiScopeDefinition = {
  description: string;
  /** actions are the project actions the scope allows, still capped by the user's role. */
  actions: readonly ProjectScope[];
};

/**
 * GATEWAY_SCOPE lets a client call models through the AI gateway as the user.
 * It is only granted for the gateway resource.
 */
export const GATEWAY_SCOPE = "gateway:invoke";

/** API_SCOPES apply to the projects of the organization the user picks at consent. A `:write` scope includes its `:read` actions. */
const API_SCOPES = {
  "project:read": {
    description: "Read the project's name and settings",
    actions: ["project:read"],
  },
  "traces:read": {
    description: "Read traces, observations and sessions",
    actions: ["traces:read", "sessions:read"],
  },
  "traces:write": {
    description: "Send and delete traces and observations",
    actions: ["traces:read", "sessions:read", "traces:create", "traces:delete"],
  },
  "scores:read": {
    description: "Read scores and score configs",
    actions: ["scores:read", "scoreConfigs:read"],
  },
  "scores:write": {
    description: "Create and delete scores and score configs",
    actions: [
      "scores:read",
      "scoreConfigs:read",
      "scores:save",
      "scores:delete",
      "scoreConfigs:CUD",
    ],
  },
  "prompts:read": {
    description: "Read prompts",
    actions: ["prompts:read"],
  },
  "prompts:write": {
    description: "Create and update prompts",
    actions: ["prompts:read", "prompts:CUD"],
  },
  "datasets:read": {
    description: "Read datasets, dataset items and runs",
    actions: ["datasets:read"],
  },
  "datasets:write": {
    description: "Create and update datasets, dataset items and runs",
    actions: ["datasets:read", "datasets:CUD"],
  },
  "comments:read": {
    description: "Read comments",
    actions: ["comments:read"],
  },
  "comments:write": {
    description: "Create comments",
    actions: ["comments:read", "comments:CUD"],
  },
  "annotation_queues:read": {
    description: "Read annotation queues and their items",
    actions: ["annotationQueues:read", "annotationQueueAssignments:read"],
  },
  "annotation_queues:write": {
    description: "Manage annotation queues, items and assignments",
    actions: [
      "annotationQueues:read",
      "annotationQueueAssignments:read",
      "annotationQueues:CUD",
      "annotationQueueAssignments:CUD",
    ],
  },
  "models:read": {
    description: "Read model definitions and prices",
    actions: ["models:read"],
  },
  "models:write": {
    description: "Create and delete model definitions",
    actions: ["models:read", "models:CUD"],
  },
  "media:read": {
    description: "Read media attached to traces",
    actions: ["media:read"],
  },
  "media:write": {
    description: "Upload media",
    actions: ["media:read", "media:create"],
  },
  "metrics:read": {
    description: "Query usage, cost and score metrics",
    actions: ["metrics:read"],
  },
  "llm_connections:read": {
    description: "Read LLM connections, without their secret keys",
    actions: ["llmApiKeys:read"],
  },
  "llm_connections:write": {
    description: "Create, update and delete LLM connections",
    actions: [
      "llmApiKeys:read",
      "llmApiKeys:create",
      "llmApiKeys:update",
      "llmApiKeys:delete",
    ],
  },
  "dashboards:read": {
    description: "Read dashboards and their widgets",
    actions: ["dashboards:read"],
  },
  "dashboards:write": {
    description: "Create, update and delete dashboards",
    actions: ["dashboards:read", "dashboards:CUD"],
  },
  "evaluators:read": {
    description: "Read evaluators, evaluation rules and their runs",
    actions: [
      "evaluator:read",
      "evaluationRule:read",
      "evalJobExecution:read",
      "evalDefaultModel:read",
    ],
  },
  "evaluators:write": {
    description: "Create, update and delete evaluators and evaluation rules",
    actions: [
      "evaluator:read",
      "evaluationRule:read",
      "evalJobExecution:read",
      "evalDefaultModel:read",
      "evaluator:CUD",
      "evaluationRule:CUD",
      "evalDefaultModel:CUD",
    ],
  },
  "experiments:read": {
    description: "Read experiments and their items",
    actions: ["experiments:read"],
  },
  "skills:read": {
    description: "Read skills and their files",
    actions: ["skills:read"],
  },
  "skills:write": {
    description: "Create, update and delete skills",
    actions: ["skills:read", "skills:CUD"],
  },
  "topics:read": {
    description: "Read topic maps and summaries",
    actions: ["topics:read"],
  },
  "alerts:read": {
    description: "Read alerts",
    actions: ["alerts:read"],
  },
  "alerts:write": {
    description: "Create, update and delete alerts",
    actions: ["alerts:read", "alerts:CUD"],
  },
  // No project actions: the gateway checks the user's organization role itself.
  [GATEWAY_SCOPE]: {
    description:
      "Call models through the AI gateway as you, within your budget and model access",
    actions: [],
  },
} as const satisfies Record<string, ApiScopeDefinition>;

export type ApiScope = keyof typeof API_SCOPES;

export const API_SCOPE_NAMES = Object.keys(API_SCOPES) as ApiScope[];

const MCP_TOOL_SCOPES = [
  "project:read",
  "traces:read",
  "scores:write",
  "prompts:write",
  "datasets:write",
  "comments:write",
  "annotation_queues:write",
  "models:write",
  "media:read",
  "metrics:read",
  "dashboards:write",
  "evaluators:write",
  "experiments:read",
  "skills:write",
  "topics:read",
  "alerts:write",
  "llm_connections:read",
] as const satisfies readonly ApiScope[];

/**
 * MCP_SCOPES are what the MCP tools need, with the read scope of each write
 * scope so that a user can grant read-only access. MCP clients are told to ask
 * for them, and a client identified by its metadata document gets no more.
 */
export const MCP_SCOPES: ApiScope[] = [
  ...new Set(
    MCP_TOOL_SCOPES.flatMap((scope) => [
      scope.replace(/:write$/, ":read"),
      scope,
    ]),
  ),
].filter(isApiScope);

export function apiScopeActions(scopes: Iterable<string>): ProjectScope[] {
  const actions = new Set<ProjectScope>();
  for (const scope of scopes) {
    if (isApiScope(scope)) {
      for (const action of API_SCOPES[scope].actions) actions.add(action);
    }
  }
  return [...actions];
}

export function isApiScope(scope: string): scope is ApiScope {
  return Object.hasOwn(API_SCOPES, scope);
}

export function describeScope(scope: string): string {
  return isApiScope(scope) ? API_SCOPES[scope].description : scope;
}

/** AccessLevel is what the user picks at consent: read only keeps the read scopes of what the client asked for. */
type AccessLevel = "read" | "write";

const isWriteScope = (scope: string) => scope.endsWith(":write");

export function offersWriteAccess(scopes: string[]): boolean {
  return scopes.some(isWriteScope);
}

export function scopesForAccessLevel(
  scopes: string[],
  level: AccessLevel,
): string[] {
  return level === "write" ? scopes : scopes.filter((s) => !isWriteScope(s));
}

/** PermissionLevel is what the user picks for one group of scopes at consent. "allow" is for a scope without read and write variants, like the gateway's. */
export type PermissionLevel = "none" | "read" | "write" | "allow";

/** PermissionGroup is one resource the client asked for, with the levels the user can pick from. */
export type PermissionGroup = {
  key: string;
  label: string;
  section: string;
  /** The requested scope each level grants. "write" also keeps the read scope. */
  scopes: Partial<Record<Exclude<PermissionLevel, "none">, string>>;
};

/** RESOURCES names each resource and its section; their order is the display order. */
const RESOURCES: Record<string, { label: string; section: string }> = {
  project: { label: "Project", section: "Observability" },
  traces: { label: "Traces and sessions", section: "Observability" },
  media: { label: "Media", section: "Observability" },
  metrics: { label: "Metrics", section: "Observability" },
  topics: { label: "Topics", section: "Observability" },
  comments: { label: "Comments", section: "Observability" },
  prompts: { label: "Prompts", section: "Prompt management" },
  skills: { label: "Skills", section: "Prompt management" },
  models: { label: "Models", section: "Prompt management" },
  llm_connections: { label: "LLM connections", section: "Prompt management" },
  datasets: { label: "Datasets", section: "Evaluation" },
  experiments: { label: "Experiments", section: "Evaluation" },
  scores: { label: "Scores", section: "Evaluation" },
  evaluators: { label: "Evaluators", section: "Evaluation" },
  annotation_queues: { label: "Annotation queues", section: "Evaluation" },
  dashboards: { label: "Dashboards", section: "Dashboards and alerts" },
  alerts: { label: "Alerts", section: "Dashboards and alerts" },
  gateway: { label: "AI gateway", section: "AI gateway" },
};

/** groupScopes folds the requested scopes into one group per resource, in display order. */
export function groupScopes(scopes: string[]): PermissionGroup[] {
  const groups = new Map<string, PermissionGroup>();
  for (const scope of scopes) {
    const [key = scope, action] = scope.split(":");
    const group = groups.get(key) ?? {
      key,
      ...(RESOURCES[key] ?? { label: key, section: "Other" }),
      scopes: {},
    };
    const level = action === "read" || action === "write" ? action : "allow";
    group.scopes[level] = scope;
    groups.set(key, group);
  }
  const order = Object.keys(RESOURCES);
  const rank = (g: PermissionGroup) => {
    const index = order.indexOf(g.key);
    return index < 0 ? order.length : index;
  };
  return [...groups.values()].sort((a, b) => rank(a) - rank(b));
}

/** levelsOf lists the levels a group offers, from least to most access. */
export function levelsOf(group: PermissionGroup): PermissionLevel[] {
  return [
    "none",
    ...(["read", "write", "allow"] as const).filter((l) => group.scopes[l]),
  ];
}

/** presetLevel picks a group's level for a "set all" choice: the closest one the group offers, never more than asked. */
export function presetLevel(
  group: PermissionGroup,
  preset: "none" | "read" | "write",
): PermissionLevel {
  if (preset === "none") return "none";
  if (group.scopes.allow) return "allow";
  if (preset === "write" && group.scopes.write) return "write";
  return group.scopes.read ? "read" : "none";
}

/** scopesForLevels turns the user's picks into the scopes to grant. */
export function scopesForLevels(
  groups: PermissionGroup[],
  levels: Record<string, PermissionLevel>,
): string[] {
  return groups.flatMap((group) => {
    const level = levels[group.key] ?? "none";
    if (level === "none") return [];
    if (level === "write") {
      return [group.scopes.read, group.scopes.write].filter((s): s is string =>
        Boolean(s),
      );
    }
    const scope = group.scopes[level];
    return scope ? [scope] : [];
  });
}
