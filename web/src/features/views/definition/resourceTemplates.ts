import {
  type ViewBlock,
  type ViewDefinition,
  type ViewPage,
  type ViewRequest,
  type ViewUnit,
} from "./schema";
import { type ResourceId } from "@/src/features/views/data/resources";

export const RESOURCE_TEMPLATE_IDS = ["project_explorer"] as const;
type ResourceTemplateId = (typeof RESOURCE_TEMPLATE_IDS)[number];

export const RESOURCE_TEMPLATES: Record<
  ResourceTemplateId,
  { label: string; description: string }
> = {
  project_explorer: {
    label: "Project explorer",
    description:
      "Live project data · Browse datasets, experiments, prompts, skills, sessions, users, scores and configuration. Open version histories, dataset contents and execution traces.",
  },
};

type Column = [column: string, label: string, unit?: ViewUnit];
type Box = ViewBlock["layout"];
const box = (x: number, y: number, w: number, h: number): Box => ({
  x,
  y,
  w,
  h,
});
const navigate = (page: string, param: string) => ({
  page,
  param,
  open: "navigate" as const,
});
const popup = (page: string, param: string) => ({
  page,
  param,
  open: "popup" as const,
});

function read(
  id: string,
  resource: ResourceId,
  label: string,
  resourceId?: string,
): ViewRequest {
  return {
    id,
    kind: "resource",
    label,
    resource,
    limit: 50,
    ...(resourceId ? { resourceId } : {}),
  };
}

function note(id: string, content: string, y = 0, input?: string): ViewBlock {
  return {
    id,
    kind: "markdown",
    title: "",
    content,
    layout: box(0, y, 12, 1),
    ...(input ? { input } : {}),
  };
}

function table(
  id: string,
  title: string,
  input: string,
  columns: Column[],
  layout: Box,
  link?: Extract<ViewBlock, { kind: "table" }>["link"],
): ViewBlock {
  return {
    id,
    kind: "table",
    title,
    input,
    columns: columns.map(([column, label, unit = "none"]) => ({
      column,
      label,
      unit,
      ...(column === "subjectLevel" ? { display: "scoreLevel" as const } : {}),
    })),
    layout,
    ...(link ? { link } : {}),
  };
}

function contentPage(
  id: string,
  title: string,
  param: string,
  requests: ViewRequest[],
  blocks: ViewBlock[],
): ViewPage {
  return {
    id,
    title,
    slug: id.replaceAll("_", "-"),
    param: { name: param, label: param },
    requests,
    transforms: [],
    tabs: [{ id: "overview", title: "Overview", blocks }],
  };
}

function explorer(): ViewDefinition {
  return {
    version: 3,
    pages: [
      {
        id: "project",
        title: "Project explorer",
        slug: "project",
        requests: [
          read("datasets", "datasets", "Dataset definitions"),
          read("experiments", "experiments", "Recent experiments"),
          read("prompts", "prompts", "Latest prompt versions"),
          read("skills", "skills", "Project skills"),
          read("sessions", "sessions", "Recent sessions"),
          read("users", "users", "Application users"),
          read("scores", "scores", "Recent scores"),
          read("score_configs", "scoreConfigs", "Score configurations"),
          read("models", "models", "Model definitions"),
          read("evaluators", "evaluators", "Evaluators"),
          read("queues", "annotationQueues", "Annotation queues"),
          read("dashboards", "dashboards", "Dashboards"),
        ],
        transforms: [],
        tabs: [
          {
            id: "datasets",
            title: "Datasets",
            blocks: [
              note(
                "datasets_note",
                "**Live project data** · First 50 dataset definitions, across all dates. Open a dataset to inspect its current items, dataset runs and recent experiments.",
              ),
              table(
                "datasets_table",
                "Datasets",
                "datasets",
                [
                  ["name", "Dataset"],
                  ["description", "Description"],
                  ["createdAt", "Created", "datetime"],
                  ["updatedAt", "Updated", "datetime"],
                ],
                box(0, 2, 12, 10),
                navigate("dataset", "id"),
              ),
            ],
          },
          {
            id: "experiments",
            title: "Experiments",
            blocks: [
              note(
                "experiments_note",
                "**Live project data** · First 50 experiments started in the selected time range. Rows with an associated dataset open that dataset's contents and runs.",
              ),
              table(
                "experiments_table",
                "Experiments",
                "experiments",
                [
                  ["name", "Experiment"],
                  ["itemCount", "Items"],
                  ["errorCount", "Errors"],
                  ["prompts", "Prompts"],
                  ["startTime", "Started", "datetime"],
                ],
                box(0, 2, 12, 10),
                navigate("dataset", "datasetId"),
              ),
            ],
          },
          {
            id: "prompts_skills",
            title: "Prompts and skills",
            blocks: [
              note(
                "prompts_note",
                "**Live project data** · First 50 prompts and skills, across all dates. Open a prompt for its content and version history, or a skill for its published versions.",
              ),
              table(
                "prompts_table",
                "Latest prompt versions",
                "prompts",
                [
                  ["name", "Prompt"],
                  ["version", "Version"],
                  ["type", "Type"],
                  ["labels", "Labels"],
                  ["updatedAt", "Updated", "datetime"],
                ],
                box(0, 2, 12, 7),
                navigate("prompt", "id"),
              ),
              table(
                "skills_table",
                "Skills",
                "skills",
                [
                  ["name", "Skill"],
                  ["description", "Description"],
                  ["latestVersion", "Latest version"],
                  ["productionVersion", "Production version"],
                  ["latestVersionLastUpdatedAt", "Updated", "datetime"],
                ],
                box(0, 9, 12, 7),
                navigate("skill_versions", "name"),
              ),
            ],
          },
          {
            id: "activity",
            title: "Sessions and users",
            blocks: [
              note(
                "activity_note",
                "**Live project data** · First 50 sessions and users in the selected time range. Sessions are selected by creation time; user activity uses distinct trace counts. Open a row to inspect its observations.",
              ),
              table(
                "sessions_table",
                "Sessions",
                "sessions",
                [
                  ["id", "Session"],
                  ["countTraces", "Traces"],
                  ["userIds", "Users"],
                  ["environment", "Environment"],
                  ["createdAt", "Created", "datetime"],
                ],
                box(0, 2, 12, 7),
                navigate("session", "id"),
              ),
              table(
                "users_table",
                "Application users",
                "users",
                [
                  ["userId", "User"],
                  ["totalTraces", "Distinct traces"],
                ],
                box(0, 9, 12, 6),
                navigate("user", "userId"),
              ),
            ],
          },
          {
            id: "scores",
            title: "Scores",
            blocks: [
              note(
                "scores_note",
                "**Live project data** · First 50 individual scores in the selected time range, plus the first 50 score configurations across all dates. Scores attached to a trace open its execution.",
              ),
              table(
                "scores_table",
                "Recent scores",
                "scores",
                [
                  ["name", "Score"],
                  ["subjectLevel", "Level"],
                  ["value", "Value"],
                  ["stringValue", "Category or text"],
                  ["source", "Source"],
                  ["comment", "Comment"],
                  ["timestamp", "Recorded", "datetime"],
                ],
                box(0, 2, 12, 9),
                popup("trace", "traceId"),
              ),
              table(
                "score_configs_table",
                "Score configurations",
                "score_configs",
                [
                  ["name", "Name"],
                  ["dataType", "Type"],
                  ["minValue", "Minimum"],
                  ["maxValue", "Maximum"],
                  ["categories", "Categories"],
                  ["isArchived", "Archived"],
                ],
                box(0, 11, 12, 6),
              ),
            ],
          },
          {
            id: "configuration",
            title: "Configuration",
            blocks: [
              note(
                "configuration_note",
                "**Live project data** · First 50 entries from each project collection, across all dates. Configuration tables show definitions and current state; they are not time-series metrics.",
              ),
              table(
                "models_table",
                "Model definitions",
                "models",
                [
                  ["modelName", "Model"],
                  ["scope", "Scope"],
                  ["matchPattern", "Match pattern"],
                  ["tokenizerId", "Tokenizer"],
                  ["updatedAt", "Updated", "datetime"],
                ],
                box(0, 2, 12, 6),
              ),
              table(
                "evaluators_table",
                "Evaluators",
                "evaluators",
                [
                  ["name", "Evaluator"],
                  ["type", "Type"],
                  ["status", "Status"],
                  ["effectiveModel", "Model"],
                  ["hasActiveRules", "Active rules"],
                  ["updatedAt", "Updated", "datetime"],
                ],
                box(0, 8, 12, 6),
              ),
              table(
                "queues_table",
                "Annotation queues",
                "queues",
                [
                  ["name", "Queue"],
                  ["countPendingItems", "Pending"],
                  ["countCompletedItems", "Completed"],
                  ["scoreConfigIds", "Score configurations"],
                  ["createdAt", "Created", "datetime"],
                ],
                box(0, 14, 12, 6),
              ),
              table(
                "dashboards_table",
                "Dashboards",
                "dashboards",
                [
                  ["name", "Dashboard"],
                  ["description", "Description"],
                  ["owner", "Owner"],
                  ["updatedAt", "Updated", "datetime"],
                ],
                box(0, 20, 12, 6),
              ),
            ],
          },
        ],
      },
      contentPage(
        "dataset",
        "Dataset contents",
        "datasetId",
        [
          read(
            "items",
            "datasetItems",
            "Current dataset items",
            "{{datasetId}}",
          ),
          read("runs", "datasetRuns", "Dataset runs", "{{datasetId}}"),
          read(
            "experiments",
            "experiments",
            "Dataset experiments",
            "{{datasetId}}",
          ),
        ],
        [
          note(
            "dataset_note",
            "**Live dataset data** · First 50 items and runs, across all dates. Experiments use the selected time range. Items with a source trace open its execution.",
          ),
          table(
            "items_table",
            "Current items",
            "items",
            [
              ["id", "Item"],
              ["status", "Status"],
              ["input", "Input"],
              ["expectedOutput", "Expected output"],
              ["updatedAt", "Updated", "datetime"],
            ],
            box(0, 2, 12, 9),
            popup("trace", "sourceTraceId"),
          ),
          table(
            "runs_table",
            "Dataset runs",
            "runs",
            [
              ["name", "Run"],
              ["description", "Description"],
              ["metadata", "Metadata"],
              ["createdAt", "Created", "datetime"],
            ],
            box(0, 11, 12, 6),
          ),
          table(
            "dataset_experiments_table",
            "Recent experiments",
            "experiments",
            [
              ["name", "Experiment"],
              ["itemCount", "Items"],
              ["errorCount", "Errors"],
              ["startTime", "Started", "datetime"],
            ],
            box(0, 17, 12, 6),
          ),
        ],
      ),
      contentPage(
        "prompt",
        "Prompt version",
        "promptId",
        [read("prompt", "prompt", "Exact prompt version", "{{promptId}}")],
        [
          note(
            "prompt_content",
            "### {{row.name}}\n\n**Version:** {{row.version}} · **Type:** {{row.type}}\n\n**Labels:** {{row.labels}}\n\n{{row.prompt}}",
            0,
            "prompt",
          ),
          table(
            "prompt_history_link",
            "Open version history",
            "prompt",
            [
              ["name", "Prompt"],
              ["version", "Current version"],
              ["createdAt", "Created", "datetime"],
            ],
            box(0, 3, 12, 4),
            navigate("prompt_versions", "name"),
          ),
        ],
      ),
      contentPage(
        "prompt_versions",
        "{{promptName}}",
        "promptName",
        [
          read(
            "versions",
            "promptVersions",
            "Prompt version history",
            "{{promptName}}",
          ),
        ],
        [
          note(
            "prompt_versions_note",
            "**Live prompt history** · First 50 versions, newest first, across all dates. Open a version to read its exact content.",
          ),
          table(
            "prompt_versions_table",
            "Prompt versions",
            "versions",
            [
              ["name", "Prompt"],
              ["version", "Version"],
              ["type", "Type"],
              ["labels", "Labels"],
              ["createdAt", "Created", "datetime"],
            ],
            box(0, 2, 12, 10),
            navigate("prompt", "id"),
          ),
        ],
      ),
      contentPage(
        "skill_versions",
        "{{skillName}}",
        "skillName",
        [
          read(
            "versions",
            "skillVersions",
            "Skill version history",
            "{{skillName}}",
          ),
        ],
        [
          note(
            "skill_versions_note",
            "**Live skill history** · First 50 version summaries, newest first, across all dates. Labels identify the versions published for each environment.",
          ),
          table(
            "skill_versions_table",
            "Skill versions",
            "versions",
            [
              ["version", "Version"],
              ["labels", "Labels"],
              ["commitMessage", "Version message"],
              ["creator", "Created by"],
              ["createdAt", "Created", "datetime"],
            ],
            box(0, 2, 12, 10),
          ),
        ],
      ),
      activityPage("session", "Session observations", "sessionId"),
      activityPage("user", "{{userId}}", "userId"),
      contentPage(
        "trace",
        "Execution trace",
        "traceId",
        [
          {
            id: "steps",
            kind: "trace",
            label: "Trace observations and I/O",
            traceId: "{{traceId}}",
          },
        ],
        [
          {
            id: "trace_canvas",
            kind: "trace",
            title: "Execution",
            traceId: "{{traceId}}",
            layout: box(0, 0, 12, 16),
          },
          table(
            "trace_steps",
            "Trace observations",
            "steps",
            [
              ["name", "Observation"],
              ["type", "Type"],
              ["level", "Level"],
              ["latency", "Latency", "s"],
              ["startTime", "Started", "datetime"],
            ],
            box(0, 16, 12, 7),
          ),
        ],
      ),
    ],
  };
}

function activityPage(
  id: string,
  title: string,
  parameter: "sessionId" | "userId",
): ViewPage {
  return contentPage(
    id,
    title,
    parameter,
    [
      {
        id: "observations",
        kind: "observations",
        label: "Recent observations",
        filters: [{ column: parameter, value: `{{${parameter}}}` }],
        filterSource: "scope",
        limit: 50,
      },
    ],
    [
      {
        id: "scope",
        kind: "filter",
        title: "Observation filters",
        layout: box(0, 0, 12, 1),
      },
      note(
        "activity_detail_note",
        "**Live observations** · First 50 matching observations, newest first, in the selected time range. Rows open their complete trace. Observation cost is direct cost on that row, not a session or user total.",
        1,
      ),
      table(
        "observations_table",
        "Recent observations",
        "observations",
        [
          ["name", "Observation"],
          ["type", "Type"],
          ["level", "Level"],
          ["totalCost", "Direct cost", "usd"],
          ["latency", "Latency", "s"],
          ["startTime", "Started", "datetime"],
        ],
        box(0, 3, 12, 11),
        popup("trace", "traceId"),
      ),
    ],
  );
}

export function resourceTemplate(id: ResourceTemplateId): ViewDefinition {
  const templates: Record<ResourceTemplateId, () => ViewDefinition> = {
    project_explorer: explorer,
  };
  return templates[id]();
}
