import type { FilterState } from "@langfuse/shared";
import type { api, RouterInputs } from "@/src/utils/api";
import { toCell, type Cell } from "@/src/features/views/data/table";

export const RESOURCE_IDS = [
  "datasets",
  "datasetItems",
  "datasetRuns",
  "experiments",
  "prompts",
  "prompt",
  "promptVersions",
  "skills",
  "skillVersions",
  "sessions",
  "scores",
  "users",
  "models",
  "scoreConfigs",
  "annotationQueues",
  "dashboards",
  "widgets",
  "evaluators",
] as const;

export type ResourceId = (typeof RESOURCE_IDS)[number];

type ResourceDefinition = {
  label: string;
  description: string;
  resourceIdLabel?: string;
  resourceIdRequired?: boolean;
  supportsFilters: boolean;
  dateRange: boolean;
  maxLimit: number;
  fields: readonly string[];
};

const MAX_RESOURCE_ROWS = 200;
const PROMPT_FIELDS = [
  "id",
  "name",
  "version",
  "type",
  "prompt",
  "labels",
  "tags",
  "createdAt",
  "updatedAt",
] as const;

function entry(
  label: string,
  description: string,
  fields: readonly string[],
  options: Partial<
    Omit<ResourceDefinition, "label" | "description" | "fields">
  > = {},
): ResourceDefinition {
  return {
    label,
    description,
    fields,
    supportsFilters: false,
    dateRange: false,
    maxLimit: MAX_RESOURCE_ROWS,
    ...options,
  };
}

/** Fixed project reads. Credentials, integration settings, and arbitrary procedures are excluded. */
export const RESOURCE_CATALOG: Record<ResourceId, ResourceDefinition> = {
  datasets: entry("Datasets", "Dataset definitions across all dates.", [
    "id",
    "name",
    "description",
    "metadata",
    "createdAt",
    "updatedAt",
    "row_type",
  ]),
  datasetItems: entry(
    "Dataset items",
    "Current items in a dataset, across all dates.",
    [
      "id",
      "datasetId",
      "status",
      "input",
      "expectedOutput",
      "metadata",
      "sourceTraceId",
      "sourceObservationId",
      "createdAt",
      "updatedAt",
    ],
    {
      resourceIdLabel: "Dataset id",
      resourceIdRequired: true,
      supportsFilters: true,
    },
  ),
  datasetRuns: entry(
    "Dataset runs",
    "Runs in a dataset, newest first, across all dates.",
    [
      "id",
      "name",
      "description",
      "datasetId",
      "metadata",
      "createdAt",
      "updatedAt",
    ],
    { resourceIdLabel: "Dataset id", resourceIdRequired: true },
  ),
  experiments: entry(
    "Experiments",
    "Experiments started in the selected date range. Optionally select one dataset.",
    [
      "id",
      "name",
      "description",
      "datasetId",
      "itemCount",
      "errorCount",
      "prompts",
      "metadata",
      "startTime",
    ],
    {
      supportsFilters: true,
      dateRange: true,
      resourceIdLabel: "Dataset id (optional)",
    },
  ),
  prompts: entry(
    "Prompts",
    "Latest prompt versions and content, across all dates.",
    [...PROMPT_FIELDS, "row_type"],
    { supportsFilters: true },
  ),
  prompt: entry(
    "Prompt by id",
    "One exact prompt version, identified by its internal id.",
    PROMPT_FIELDS,
    {
      resourceIdLabel: "Prompt id",
      resourceIdRequired: true,
    },
  ),
  promptVersions: entry(
    "Prompt versions",
    "Version history and content for a prompt name, newest first.",
    PROMPT_FIELDS,
    {
      resourceIdLabel: "Prompt name",
      resourceIdRequired: true,
    },
  ),
  skills: entry(
    "Skills",
    "Latest skill metadata and production version, across all dates.",
    [
      "name",
      "description",
      "tags",
      "latestVersion",
      "productionVersion",
      "latestVersionCreatedAt",
      "latestVersionLastUpdatedAt",
    ],
    { supportsFilters: true, maxLimit: 100 },
  ),
  skillVersions: entry(
    "Skill versions",
    "Version history for a skill name, newest first.",
    ["version", "labels", "commitMessage", "createdAt", "createdBy", "creator"],
    { resourceIdLabel: "Skill name", resourceIdRequired: true, maxLimit: 100 },
  ),
  sessions: entry(
    "Sessions",
    "Sessions created in the selected date range, newest first.",
    [
      "id",
      "userIds",
      "countTraces",
      "traceTags",
      "createdAt",
      "bookmarked",
      "public",
      "environment",
    ],
    { supportsFilters: true, dateRange: true },
  ),
  scores: entry(
    "Scores",
    "Individual scores in the selected date range, newest first.",
    [
      "id",
      "name",
      "value",
      "stringValue",
      "dataType",
      "source",
      "comment",
      "timestamp",
      "traceId",
      "observationId",
      "sessionId",
      "datasetRunId",
      "subjectLevel",
      "traceName",
      "userId",
      "environment",
      "evaluatorId",
      "ruleId",
    ],
    { supportsFilters: true, dateRange: true },
  ),
  users: entry(
    "Users",
    "Active application users and distinct trace counts in the selected date range.",
    ["userId", "totalTraces"],
    { supportsFilters: true, dateRange: true },
  ),
  models: entry(
    "Models",
    "Available model definitions and pricing tiers, across all dates.",
    [
      "id",
      "modelName",
      "scope",
      "matchPattern",
      "tokenizerId",
      "pricingTiers",
      "isOverridden",
      "createdAt",
      "updatedAt",
    ],
  ),
  scoreConfigs: entry(
    "Score configurations",
    "Score definitions, categories, and valid ranges, across all dates.",
    [
      "id",
      "name",
      "description",
      "dataType",
      "minValue",
      "maxValue",
      "categories",
      "isArchived",
      "createdAt",
      "updatedAt",
    ],
  ),
  annotationQueues: entry(
    "Annotation queues",
    "Queues with pending and completed item counts, across all dates.",
    [
      "id",
      "name",
      "description",
      "scoreConfigIds",
      "countCompletedItems",
      "countPendingItems",
      "isCurrentUserAssigned",
      "createdAt",
    ],
  ),
  dashboards: entry(
    "Dashboards",
    "Dashboard summaries, including built-in dashboards, across all dates.",
    ["id", "name", "description", "owner", "createdAt", "updatedAt"],
  ),
  widgets: entry(
    "Dashboard widgets",
    "Saved chart widget summaries, across all dates.",
    [
      "id",
      "name",
      "description",
      "view",
      "chartType",
      "owner",
      "createdAt",
      "updatedAt",
    ],
  ),
  evaluators: entry(
    "Evaluators",
    "Evaluator summaries, status, model, and active rule assignments, across all dates.",
    [
      "id",
      "name",
      "type",
      "status",
      "effectiveModel",
      "hasActiveRules",
      "assignedRuleIds",
      "createdAt",
      "updatedAt",
    ],
    { supportsFilters: true },
  ),
};

export type ResourceContext = {
  projectId: string;
  resourceId?: string;
  limit: number;
  from: Date;
  to: Date;
  filters: FilterState;
};

type ResourceInputs = {
  "datasets.allDatasets": RouterInputs["datasets"]["allDatasets"];
  "datasets.itemsByDatasetId": RouterInputs["datasets"]["itemsByDatasetId"];
  "datasets.runsByDatasetId": RouterInputs["datasets"]["runsByDatasetId"];
  "experiments.all": RouterInputs["experiments"]["all"];
  "prompts.all": RouterInputs["prompts"]["all"];
  "prompts.byId": RouterInputs["prompts"]["byId"];
  "prompts.allVersions": RouterInputs["prompts"]["allVersions"];
  "skills.all": RouterInputs["skills"]["all"];
  "skills.skillVersions": RouterInputs["skills"]["skillVersions"];
  "sessions.allFromEvents": RouterInputs["sessions"]["allFromEvents"];
  "scores.allFromEvents": RouterInputs["scores"]["allFromEvents"];
  "users.allFromEvents": RouterInputs["users"]["allFromEvents"];
  "models.getAll": RouterInputs["models"]["getAll"];
  "scoreConfigs.all": RouterInputs["scoreConfigs"]["all"];
  "annotationQueues.all": RouterInputs["annotationQueues"]["all"];
  "dashboard.allDashboards": RouterInputs["dashboard"]["allDashboards"];
  "dashboardWidgets.all": RouterInputs["dashboardWidgets"]["all"];
  "evalsV2.list": RouterInputs["evalsV2"]["list"];
};

export type ResourceCall =
  | {
      [Procedure in keyof ResourceInputs]: {
        procedure: Procedure;
        input: ResourceInputs[Procedure];
      };
    }[keyof ResourceInputs]
  | { procedure: "invalid"; input: { projectId: string }; error: string };

function timeFilters(column: string, context: ResourceContext): FilterState {
  return [
    { type: "datetime", column, operator: ">=", value: context.from },
    { type: "datetime", column, operator: "<=", value: context.to },
    ...context.filters,
  ];
}

const EXPERIMENT_FILTER_COLUMNS = new Set([
  "id",
  "name",
  "description",
  "experimentDatasetId",
  "startTime",
  "metadata",
  "scores_avg",
  "score_categories",
  "score_booleans",
  "obs_scores_avg",
  "obs_score_categories",
  "obs_score_booleans",
  "trace_scores_avg",
  "trace_score_categories",
  "trace_score_booleans",
]);

export function resourceCall(
  resource: ResourceId,
  context: ResourceContext,
): ResourceCall {
  const definition = RESOURCE_CATALOG[resource];
  const { projectId, filters } = context;
  const resourceId = context.resourceId?.trim() ?? "";
  const invalid = (error: string): ResourceCall => ({
    procedure: "invalid",
    input: { projectId },
    error,
  });
  if (!Number.isFinite(context.limit) || context.limit < 1)
    return invalid("Resource limit must be a positive number.");
  if (definition.resourceIdRequired && !resourceId)
    return invalid(`${definition.resourceIdLabel} is required.`);
  if (!definition.supportsFilters && filters.length > 0)
    return invalid(
      `${definition.label} does not support connected filters. Disconnect the filter cable to run this request.`,
    );
  if (resource === "experiments") {
    const unsupported = filters.find(
      (filter) => !EXPERIMENT_FILTER_COLUMNS.has(filter.column),
    );
    if (unsupported)
      return invalid(
        `Experiments do not support the connected filter column "${unsupported.column}".`,
      );
  }
  const limit = Math.min(
    MAX_RESOURCE_ROWS,
    definition.maxLimit,
    Math.floor(context.limit),
  );
  const page = { projectId, page: 0, limit };
  const newest = { column: "createdAt", order: "DESC" } as const;
  switch (resource) {
    case "datasets":
      return {
        procedure: "datasets.allDatasets",
        input: { ...page, searchQuery: null },
      };
    case "datasetItems":
      return {
        procedure: "datasets.itemsByDatasetId",
        input: { ...page, datasetId: resourceId, filter: filters },
      };
    case "datasetRuns":
      return {
        procedure: "datasets.runsByDatasetId",
        input: { ...page, datasetId: resourceId, filter: [] },
      };
    case "experiments":
      return {
        procedure: "experiments.all",
        input: {
          ...page,
          orderBy: { column: "startTime", order: "DESC" },
          filter: [
            ...timeFilters("startTime", context),
            ...(resourceId
              ? [
                  {
                    type: "stringOptions" as const,
                    column: "experimentDatasetId",
                    operator: "any of" as const,
                    value: [resourceId],
                  },
                ]
              : []),
          ],
        },
      };
    case "prompts":
      return {
        procedure: "prompts.all",
        input: { ...page, filter: filters, orderBy: newest },
      };
    case "prompt":
      return {
        procedure: "prompts.byId",
        input: { projectId, id: resourceId },
      };
    case "promptVersions":
      return {
        procedure: "prompts.allVersions",
        input: { ...page, name: resourceId },
      };
    case "skills":
      return {
        procedure: "skills.all",
        input: { ...page, page: 1, filter: filters },
      };
    case "skillVersions":
      return {
        procedure: "skills.skillVersions",
        input: { projectId, name: resourceId, limit },
      };
    case "sessions":
      return {
        procedure: "sessions.allFromEvents",
        input: {
          ...page,
          filter: timeFilters("createdAt", context),
          orderBy: newest,
        },
      };
    case "scores":
      return {
        procedure: "scores.allFromEvents",
        input: {
          ...page,
          filter: timeFilters("timestamp", context),
          orderBy: { column: "timestamp", order: "DESC" },
        },
      };
    case "users":
      return {
        procedure: "users.allFromEvents",
        input: { ...page, filter: timeFilters("Timestamp", context) },
      };
    case "models":
      return {
        procedure: "models.getAll",
        input: { ...page, searchString: "" },
      };
    case "scoreConfigs":
      return { procedure: "scoreConfigs.all", input: page };
    case "annotationQueues":
      return {
        procedure: "annotationQueues.all",
        input: { ...page, orderBy: newest },
      };
    case "dashboards":
      return {
        procedure: "dashboard.allDashboards",
        input: { ...page, orderBy: newest },
      };
    case "widgets":
      return {
        procedure: "dashboardWidgets.all",
        input: { ...page, page: 1, orderBy: newest },
      };
    case "evaluators":
      return {
        procedure: "evalsV2.list",
        input: {
          ...page,
          page: 1,
          filter: filters,
          orderBy: { column: "updatedAt", order: "DESC" },
        },
      };
  }
}

/** Inject the existing authorized tRPC utilities; no runtime API module enters this adapter. */
export async function runResourceCall(
  call: ResourceCall,
  utils: ReturnType<typeof api.useUtils>,
): Promise<unknown> {
  switch (call.procedure) {
    case "invalid":
      throw new Error(call.error);
    case "datasets.allDatasets":
      return utils.datasets.allDatasets.fetch(call.input);
    case "datasets.itemsByDatasetId":
      return utils.datasets.itemsByDatasetId.fetch(call.input);
    case "datasets.runsByDatasetId":
      return utils.datasets.runsByDatasetId.fetch(call.input);
    case "experiments.all":
      return utils.experiments.all.fetch(call.input);
    case "prompts.all":
      return utils.prompts.all.fetch(call.input);
    case "prompts.byId":
      return utils.prompts.byId.fetch(call.input);
    case "prompts.allVersions":
      return utils.prompts.allVersions.fetch(call.input);
    case "skills.all":
      return utils.skills.all.fetch(call.input);
    case "skills.skillVersions":
      return utils.skills.skillVersions.fetch(call.input);
    case "sessions.allFromEvents":
      return utils.sessions.allFromEvents.fetch(call.input);
    case "scores.allFromEvents":
      return utils.scores.allFromEvents.fetch(call.input);
    case "users.allFromEvents":
      return utils.users.allFromEvents.fetch(call.input);
    case "models.getAll":
      return utils.models.getAll.fetch(call.input);
    case "scoreConfigs.all":
      return utils.scoreConfigs.all.fetch(call.input);
    case "annotationQueues.all":
      return utils.annotationQueues.all.fetch(call.input);
    case "dashboard.allDashboards":
      return utils.dashboard.allDashboards.fetch(call.input);
    case "dashboardWidgets.all":
      return utils.dashboardWidgets.all.fetch(call.input);
    case "evalsV2.list":
      return utils.evalsV2.list.fetch(call.input);
  }
}

const RESULT_KEYS: Record<ResourceId, string | null> = {
  datasets: "datasets",
  datasetItems: "datasetItems",
  datasetRuns: "runs",
  experiments: "data",
  prompts: "prompts",
  prompt: null,
  promptVersions: "promptVersions",
  skills: "data",
  skillVersions: "items",
  sessions: "sessions",
  scores: "scores",
  users: "users",
  models: "models",
  scoreConfigs: "configs",
  annotationQueues: "queues",
  dashboards: "dashboards",
  widgets: "widgets",
  evaluators: "evaluators",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function subjectLevel(row: Record<string, unknown>): Cell {
  if (row.observationId != null) return "Observation";
  if (row.traceId != null) return "Trace";
  if (row.sessionId != null) return "Session";
  if (row.datasetRunId != null) return "Experiment";
  return null;
}

/** Only entity rows and declared fields reach widgets; nested values become literal JSON cells. */
export function resourceRows(
  resource: ResourceId,
  result: unknown,
): Record<string, Cell>[] {
  const key = RESULT_KEYS[resource];
  let source: unknown;
  if (key === null) source = [result];
  else if (isRecord(result)) source = result[key];
  if (!Array.isArray(source)) return [];
  return source
    .filter(isRecord)
    .filter((row) => row.row_type !== "folder")
    .slice(0, MAX_RESOURCE_ROWS)
    .map((row) =>
      Object.fromEntries(
        RESOURCE_CATALOG[resource].fields.map((field) => [
          field,
          resource === "scores" && field === "subjectLevel"
            ? subjectLevel(row)
            : toCell(row[field]),
        ]),
      ),
    );
}
