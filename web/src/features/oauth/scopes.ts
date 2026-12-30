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
  "metrics:read": {
    description: "Query usage, cost and score metrics",
    actions: ["metrics:read"],
  },
  "llm_connections:read": {
    description: "Read LLM connections, without their secret keys",
    actions: ["llmApiKeys:read"],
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

export const API_SCOPE_NAMES = Object.keys(API_SCOPES).filter(isApiScope);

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

/** PermissionLevel is what the user grants a section at consent; "write" includes "read". */
export type PermissionLevel = "none" | "read" | "write";

/** Access is what a scope allows on its resource: a level, or "use" for a scope without levels, like the gateway's. */
type Access = Exclude<PermissionLevel, "none"> | "use";

export const ACCESS_LABELS: Record<PermissionLevel | Access, string> = {
  none: "None",
  read: "Read",
  write: "Write",
  use: "Use",
};

type ResourceOf<S> = S extends `${infer Resource}:${string}` ? Resource : never;

/** SECTIONS describe the sections scopes are shown in. */
const SECTIONS = {
  Observability: "Traces and what is recorded with them",
  "Prompt management": "Prompts, skills and the models they run on",
  Evaluation: "Datasets, experiments, scores and evaluators",
  "Dashboards and alerts": "Dashboards and alerts on your data",
  "AI gateway": "Use models through the AI gateway",
};

/**
 * RESOURCES name what the scopes are about, as they read within a sentence, and
 * place each in a section; grouped by section, their order is the display order.
 */
const RESOURCES: Record<
  ResourceOf<ApiScope>,
  { label: string; section: keyof typeof SECTIONS }
> = {
  project: { label: "project", section: "Observability" },
  traces: { label: "traces and sessions", section: "Observability" },
  media: { label: "media", section: "Observability" },
  metrics: { label: "metrics", section: "Observability" },
  topics: { label: "topics", section: "Observability" },
  comments: { label: "comments", section: "Observability" },
  prompts: { label: "prompts", section: "Prompt management" },
  skills: { label: "skills", section: "Prompt management" },
  models: { label: "models", section: "Prompt management" },
  llm_connections: { label: "LLM connections", section: "Prompt management" },
  datasets: { label: "datasets", section: "Evaluation" },
  experiments: { label: "experiments", section: "Evaluation" },
  scores: { label: "scores", section: "Evaluation" },
  evaluators: { label: "evaluators", section: "Evaluation" },
  annotation_queues: { label: "annotation queues", section: "Evaluation" },
  dashboards: { label: "dashboards", section: "Dashboards and alerts" },
  alerts: { label: "alerts", section: "Dashboards and alerts" },
  gateway: { label: "AI gateway", section: "AI gateway" },
};

/** ScopeSection is a section of requested or granted scopes, by resource and by what they allow. */
export type ScopeSection = {
  name: string;
  description: string;
  resources: { label: string; access: Access[] }[];
  scopes: Record<Access, ApiScope[]>;
};

function accessOf(scope: ApiScope): Access {
  if (scope.endsWith(":read")) return "read";
  if (scope.endsWith(":write")) return "write";
  return "use";
}

/** groupSections lays API scopes out in sections, in display order, and leaves out any other scope. */
export function groupSections(scopes: readonly string[]): ScopeSection[] {
  const sections = new Map<string, ScopeSection>();
  for (const [resource, { label, section: name }] of Object.entries(
    RESOURCES,
  )) {
    const own = API_SCOPE_NAMES.filter(
      (scope) => scope.startsWith(`${resource}:`) && scopes.includes(scope),
    );
    if (own.length === 0) continue;
    const section = sections.get(name) ?? {
      name,
      description: SECTIONS[name],
      resources: [],
      scopes: { read: [], write: [], use: [] },
    };
    section.resources.push({ label, access: own.map(accessOf) });
    for (const scope of own) section.scopes[accessOf(scope)].push(scope);
    sections.set(name, section);
  }
  return [...sections.values()];
}

/** Levels are the levels the user picked at consent, by section name. */
export type Levels = Partial<Record<string, PermissionLevel>>;

/** levelOf is a section's picked level, else Read where it has read scopes: writes are opt-in. */
export function levelOf(
  levels: Levels,
  section: ScopeSection,
): PermissionLevel {
  return (
    levels[section.name] ?? (section.scopes.read.length > 0 ? "read" : "none")
  );
}

/** Preset is the level the access picker sets every section to at once. */
export type Preset = Exclude<PermissionLevel, "none">;

/** presetLevel is the highest level up to preset that section offers. */
function presetLevel(section: ScopeSection, preset: Preset): PermissionLevel {
  if (preset === "write" && section.scopes.write.length > 0) return "write";
  return section.scopes.read.length > 0 ? "read" : "none";
}

/** presetLevels sets every section to preset. */
export function presetLevels(sections: ScopeSection[], preset: Preset): Levels {
  return Object.fromEntries(
    sections.map((section) => [section.name, presetLevel(section, preset)]),
  );
}

/** matchingPreset is the preset every section is at, or null once the user sets a section apart. */
export function matchingPreset(
  sections: ScopeSection[],
  levels: Levels,
): Preset | null {
  return (
    (["read", "write"] as const).find((preset) =>
      sections.every(
        (section) => levelOf(levels, section) === presetLevel(section, preset),
      ),
    ) ?? null
  );
}

/** grantedScopes are a section's scopes granted at a level; a scope without levels is granted at any. */
export function grantedScopes(
  section: ScopeSection,
  level: PermissionLevel,
): ApiScope[] {
  const { read, write, use } = section.scopes;
  if (level === "none") return use;
  return level === "read" ? [...use, ...read] : [...use, ...read, ...write];
}
