import { z } from "zod";
import { ForbiddenError } from "@langfuse/shared";
import { widgetDefinitionSaveSchema } from "@langfuse/shared/dashboards";
import {
  buildDashboardWidgetUrl,
  DashboardService,
} from "@langfuse/shared/src/server";
import { defineTool } from "@/src/features/mcp/core/define-tool";
import { runMcpTool } from "@/src/features/mcp/core/run-mcp-tool";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import type { McpFeatureModule } from "../tools";
import { getDashboardAuthoringUser } from "./authoringAccess";

const definitionInput = z.object({
  schemaVersion: z
    .literal(1)
    .describe(
      "Version of the complete widget definition contract, shared by every kind.",
    ),
  kind: z.enum(["multiQuery", "markdown"]),
  config: z
    .looseObject({})
    .describe(
      "Use getDashboardWidgetGuide for the complete schema and runnable examples. A chart has title, description, queries, display and optional formulas. For Markdown, use an empty title and put headings and text in content. No tabs.",
    ),
});
const saveInput = z.object({
  definition: definitionInput,
  widgetId: z
    .string()
    .optional()
    .describe(
      "Omit to create. To edit, fetch the widget first and provide its revision.",
    ),
  expectedRevision: z.number().int().nonnegative().optional(),
});

const [saveTool, saveHandler] = defineTool({
  name: "saveDashboardWidget",
  action: "dashboards:CUD",
  description:
    "Create or edit a single-chart widget with multiple independently filtered queries and browser formulas, or a Markdown widget. Prefer this over the classic createDashboardWidget when available. First read getDashboardWidgetGuide and discover actual project fields with getMetricsSchema/getObservationFilterValues. This saves one widget; use addDashboardPlacement to place it. Saving requires user approval.",
  baseSchema: saveInput,
  inputSchema: saveInput
    .extend({ definition: widgetDefinitionSaveSchema })
    .superRefine((input, ctx) => {
      if (input.widgetId && input.expectedRevision === undefined)
        ctx.addIssue({
          code: "custom",
          path: ["expectedRevision"],
          message: "Fetch the current widget revision before editing.",
        });
    }),
  annotations: { destructiveHint: true },
  handler: (input, context) =>
    runMcpTool({
      spanName: "mcp.dashboard_widgets.save_definition",
      context,
      fn: async () => {
        const user = await getDashboardAuthoringUser(context);
        if (!user)
          throw new ForbiddenError(
            "New dashboard widget authoring is not enabled for this user.",
          );
        if (
          context.inAppAgent?.permissions !== "tool-allowlist" ||
          !context.inAppAgent.allowedToolNames.includes("saveDashboardWidget")
        )
          throw new ForbiddenError("Widget changes require user approval.");
        const result = await DashboardService.saveWidgetDefinition(
          context.projectId,
          input,
          user.id,
        );
        await auditLog({
          action: input.widgetId ? "update" : "create",
          resourceType: "dashboardWidget",
          resourceId: result.widget.id,
          projectId: context.projectId,
          orgId: context.orgId,
          apiKeyId: context.apiKeyId,
          after: result.widget,
        });
        return {
          ...result,
          url: buildDashboardWidgetUrl({
            projectId: context.projectId,
            widgetId: result.widget.id,
          }),
        };
      },
    }),
});

const count = (id: string, label: string, filters: unknown[] = []) => ({
  id,
  label,
  view: "observations",
  metrics: [{ id: "count", measure: "count", aggregation: "count" }],
  dimensions: [],
  filters,
});
const metadataCount = (id: string, key: string) =>
  count(id, `Has ${key}`, [
    {
      type: "stringObject",
      column: "metadata",
      key,
      operator: "is set",
      value: "",
    },
  ]);

const [guideTool, guideHandler] = defineTool({
  name: "getDashboardWidgetGuide",
  action: "dashboards:read",
  description:
    "Read this before building new dashboards. Returns the supported widget schema, multi-query and formula examples, Markdown examples, and instructions for working within the current data model. Availability means the user's new-dashboard feature flag is enabled.",
  baseSchema: z.object({}),
  inputSchema: z.object({}),
  annotations: { readOnlyHint: true },
  handler: async (_input, context) => {
    if (!(await getDashboardAuthoringUser(context)))
      throw new ForbiddenError(
        "New dashboard widget authoring is not enabled for this user.",
      );
    return {
      model:
        "Each widget contains one visualization. A dashboard contains ordinary saved widget placements. Do not create tabs or new legacy presets.",
      workflow: [
        "Read getMetricsSchema once for each required data view. Inspect getObservationFilterValues or a small bounded listObservations sample for actual metadata keys, model names and categories; never invent these values. Reuse discovered schema within this task unless validation indicates it changed.",
        "For a breakdown the current query engine cannot express, create separately filtered queries for the chosen populations. This compares known populations, not a complete arbitrary metadata GROUP BY. Explain overlap; their sum is not necessarily a distinct total.",
        "Check each query with queryMetrics over the intended time range and filters before saving. Halo cannot render a visual chart preview; distinguish checking query results from visually inspecting a chart. Keep one compatible unit and compatible grouping in each chart. Use separate widgets for dollars and seconds. Never silently turn an unplottable chart into another visualization.",
        "Formulas reference stable queryId.metricId identifiers, e.g. A.count / B.count. Labels are optional (empty string uses the expression). Arithmetic is evaluated in the browser on returned aggregates; not raw rows. Percent format expects a ratio (0.6 renders 60%), not a value already multiplied by 100. Missing buckets or zero denominators must not become fabricated zero values.",
        "Save with saveDashboardWidget, then addDashboardPlacement. Use separate Markdown widgets for section headings and context; separate number widgets for totals. Read back the saved widgets and dashboard to verify their definitions and layout. Confirm only writes whose tool results succeeded; if a write fails, explain what was not saved before offering a next step. Do not add tabs or embedded headline totals.",
        "To make an editable copy of a Langfuse-managed example, read getDashboard, then getDashboardWidget for each unique widgetId. Managed widgets are read-only definitions from the application catalog. Call saveDashboardWidget with each definition, omitting widgetId and expectedRevision, to create independent project widgets. Map each old widgetId to the returned widget.id once, replace every matching placement reference, and call createDashboard with those project IDs and the original placement IDs, coordinates, sizes and dashboard filters. Do not reuse managed widget IDs for the copy, and do not claim the copy is complete if any save failed.",
        "When offering to open a created or edited dashboard, use the navigation tool with destination dashboard and params {dashboardId, timeRange: {from, to}}. Carry the exact UTC ISO time range used to check the data. This sets the opening date range without changing the saved dashboard or relying on the user's previous date selection.",
        "For a rate, use numerator and denominator with the same time range, filters and grouping except the intended population condition. Whole-period distinct counts/percentiles require their own query; never sum bucket distinct counts or average percentiles. Scores need explicit type, target and definition filters from the supported schema.",
      ],
      schema: z.toJSONSchema(widgetDefinitionSaveSchema, {
        unrepresentable: "any",
      }),
      examples: {
        twoPopulations: {
          schemaVersion: 1,
          kind: "multiQuery",
          config: {
            title: "Observations with each metadata key",
            description: "Populations may overlap.",
            queries: [metadataCount("A", "abc"), metadataCount("B", "bbc")],
            display: { chartType: "VERTICAL_BAR" },
          },
        },
        coverage: {
          schemaVersion: 1,
          kind: "multiQuery",
          config: {
            title: "Metadata coverage",
            description: "Share of observations with abc.",
            queries: [
              { ...metadataCount("A", "abc"), hidden: true },
              { ...count("B", "All observations"), hidden: true },
            ],
            display: { chartType: "LINE_TIME_SERIES" },
            formulas: [
              {
                id: "coverage",
                label: "",
                expression: "A.count / B.count",
                format: "percent",
              },
            ],
          },
        },
        section: {
          schemaVersion: 1,
          kind: "markdown",
          config: {
            title: "",
            content:
              "## Quality and coverage\nCompare the same population and time range before interpreting a rate.",
          },
        },
      },
    };
  },
});

export const dashboardWidgetAuthoringFeature = {
  name: "dashboardWidgetAuthoring",
  description: "Feature-flagged dashboard chart and Markdown authoring",
  isEnabled: async (context) =>
    Boolean(await getDashboardAuthoringUser(context)),
  tools: [
    { definition: guideTool, handler: guideHandler },
    { definition: saveTool, handler: saveHandler },
  ],
} as const satisfies McpFeatureModule;
