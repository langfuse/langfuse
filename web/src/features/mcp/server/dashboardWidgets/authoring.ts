import { z } from "zod";
import { env } from "@/src/env.mjs";
import { ForbiddenError } from "@langfuse/shared";
import { widgetDefinitionSaveSchema } from "@langfuse/shared/dashboards";
import { defineTool } from "@/src/features/mcp/core/define-tool";
import { runMcpTool } from "@/src/features/mcp/core/run-mcp-tool";
import type { McpFeatureModule } from "../tools";
import { getDashboardUser } from "./authoringAccess";
import {
  widgetDefinitionInput,
  widgetSaveInput,
  saveMcpWidget,
} from "./widgetContract";

import {
  createDashboardWidgetTool,
  handleCreateDashboardWidget,
} from "./tools/createDashboardWidget";
import {
  updateDashboardWidgetTool,
  handleUpdateDashboardWidget,
} from "./tools/dashboardCrud";
import {
  convertDashboardPlacementTool,
  handleConvertDashboardPlacement,
} from "./tools/convertDashboardPlacement";

const saveInput = z.object({
  definition: widgetDefinitionInput,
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
    "Create or edit a single-chart widget with multiple independently filtered queries and browser formulas, or a Markdown widget. All MCP widget writes use this schema; createDashboardWidget and updateDashboardWidget accept it too. First read getDashboardWidgetGuide and discover actual project fields with getMetricsSchema/getObservationFilterValues. This saves one widget; use addDashboardPlacement to place it. External MCP uses the project key’s write permission; Halo saves require user approval.",
  baseSchema: saveInput,
  inputSchema: widgetSaveInput,
  annotations: { destructiveHint: true },
  handler: (input, context) =>
    runMcpTool({
      spanName: "mcp.dashboard_widgets.save_definition",
      context,
      fn: () => saveMcpWidget(input, context, "saveDashboardWidget"),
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
const tenantCostInputs = (id: string, label: string, userId: string) => {
  const filters = [
    { type: "string", column: "userId", operator: "=", value: userId },
  ];
  return [
    {
      ...count(`${id}Cost`, `${label} cost`, filters),
      metrics: [{ id: "cost", measure: "totalCost", aggregation: "sum" }],
      hidden: true,
    },
    { ...count(`${id}Count`, `${label} observations`, filters), hidden: true },
  ];
};

const [guideTool, guideHandler] = defineTool({
  name: "getDashboardWidgetGuide",
  action: "dashboards:read",
  description:
    "Read this before building new dashboards. Returns the supported widget schema, executable multi-query and formula examples, Markdown storytelling examples, and query limits. Covers discovery, verification, saving, editing, placement, and bounded alternatives to unsupported breakdowns.",
  baseSchema: z.object({}),
  inputSchema: z.object({}),
  annotations: { readOnlyHint: true },
  handler: async (_input, context) => {
    if (
      context.inAppAgent &&
      !(await getDashboardUser(
        context,
        context.inAppAgent.permissions === "automation"
          ? "dashboards:read"
          : "dashboards:CUD",
      ))
    )
      throw new ForbiddenError(
        "You do not have permission to edit dashboard widgets.",
      );
    const metricsAvailable =
      env.LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN === "true" &&
      env.LANGFUSE_MIGRATION_V4_WRITE_MODE !== "legacy";
    return {
      model:
        "Each widget contains one visualization. A dashboard contains ordinary saved widget placements. Do not create tabs or new legacy presets.",
      workflow: [
        metricsAvailable
          ? "Read getMetricsSchema once for each required data view. Inspect getObservationFilterValues or a small bounded listObservations sample for actual metadata keys, model names and categories; never invent these values. Reuse discovered schema within this task unless validation indicates it changed."
          : "This deployment does not support v2 analytics previews. Do not rely on queryMetrics or renderWidget to verify chart values. Inspect existing widget definitions and available observation tools for known fields and values; ask the user when unknown. You can save supported definitions, but cannot claim to have verified analytics results using these unavailable tools.",
        "Prefer one supported breakdown with a filter restricting it to a small discovered set of values. Check the view's highCardinality restrictions and validate the intended query; a small project or row limit does not automatically make a restricted time-series breakdown supported. If the breakdown is unavailable, separately filtered queries can compare a small fixed set of known populations. Discover the values once, then use exact filters; do not generate a query for every user or invent metadata GROUP BY support. Explain population overlap: their sum is not necessarily a distinct total.",
        "The widget contract permits at most 5 queries and 5 formulas. Prefer one aggregate and at most one breakdown per query, matching the editor. Each query adds analytics work; hidden inputs still execute, while formulas do not add backend queries. The costPerObservationByTenant example uses 4 queries and 2 formulas for 2 tenants. Do not expand it into unbounded fan-out or spread hundreds of queries across widgets to evade the cap. Ask for a narrower comparison or explain the missing backend capability.",
        metricsAvailable
          ? "Check each query with queryMetrics over the exact intended time range, filters and time granularity before saving. Use metric fields measure and aggregation (without the widget's local metric id), and explicit fromTimestamp/toTimestamp. Preserve any dashboard filters when validating. Inspect returned aliases and rows before calculating a formula. This verifies query results, not visual layout. When renderWidget is available, pass definition with that same range to preview the full widget; Halo displays the preview natively, MCP App hosts display the chart, and other hosts show text. Calling renderWidget does not mean you have visually inspected the chart; only claim visual verification if you actually inspected the rendered result. queryMetrics and renderWidget use v2 views; they cannot validate a legacy v1 trace-table query."
          : "Validate saved definitions and read them back. Ask the user to verify chart values in the dashboard when analytics preview tools are unavailable; distinguish a successful save from verified query results.",
        "Time-series charts bucket by display.timeBuckets. Leave it out for exploration: buckets then follow the range each viewer picks. Set hour, day, week or month when the bucket is part of what the metric means, such as week for a weekly KPI, so every point stays one full week whatever range is viewed. It applies to the whole chart and only sets the bucket size: a widget never stores a time range. If a fixed size would need more than 366 buckets over the viewed range, the chart shows the next coarser size and renderWidget returns a warning saying so. Validate with the matching queryMetrics timeDimension.granularity. The first and last buckets can be partial when the range does not start or end on a bucket boundary; do not read a low last point as a drop.",
        "The time range belongs to the dashboard. To make a dashboard open on a set range, pass defaultDateRange to createDashboard or updateDashboard, e.g. 90d. Choose a range that shows enough points at the widgets' bucket size: 90d for weekly charts, 1y for monthly ones. Set it when the user asks for a default range or when a new dashboard needs one to be readable; viewers can still pick another range.",
        "Formulas reference stable queryId.metricId identifiers, e.g. A.count / B.count; keep IDs stable when renaming labels. Use +, -, *, / and parentheses; no functions, joins or formula-to-formula references. Labels are required strings: use a descriptive name, or an empty string to display the expression. Arithmetic runs on returned aggregates in the browser, not raw records. Percent format expects a dimensionless ratio (0.6 renders 60%), not a value already multiplied by 100. Missing inputs and zero denominators yield null, not fabricated zero values.",
        "For a formula-only chart, set hidden: true on its input queries and leave formulas visible. Inputs remain available to calculations. Only visible outputs must share compatible units and grouping: cost and count inputs can produce a visible cost-per-observation formula. A big-number widget needs one visible ungrouped result, so hide its inputs and other formulas; use a time series or separate widgets to compare several outputs. Never silently change an unplottable chart to a table.",
        "Save with saveDashboardWidget, then addDashboardPlacement. Use separate Markdown widgets for section headings and context; separate number widgets for totals. Read back the saved widgets and dashboard to verify their definitions and layout. Confirm only writes whose tool results succeeded; if a write fails, explain what was not saved before offering a next step. Do not add tabs or embedded headline totals.",
        "To make an editable copy of a Langfuse-managed example, read getDashboard, then getDashboardWidget for each unique widgetId. Managed widgets are read-only definitions from the application catalog. Call saveDashboardWidget with each definition, omitting widgetId and expectedRevision, to create independent project widgets. Map each old widgetId to the returned widget.id once, replace every matching placement reference, and call createDashboard with those project IDs and the original placement IDs, coordinates, sizes and dashboard filters. Do not reuse managed widget IDs for the copy, and do not claim the copy is complete if any save failed.",
        "For an existing legacy preset placement in a project-owned dashboard, call convertDashboardPlacement with dashboardId and the complete expectedPlacement returned by getDashboard. External calls must also provide queryVersion (v1 for the legacy traces/observations read path, v2 for the observation-events read path); this is not schemaVersion. Ask which legacy card the user sees when unknown, since the placement does not store it. Halo derives the read path from the actual user. This atomically replaces the card with one saved chart per original tab, retaining the first slot and inserting rows below it for the rest. Model and score cards require their explicit selections, which are not stored in the placement; ask the user if unknown. Read the returned limitations and definitions before editing individual charts. Do not remove the old card and append replacements manually, and do not invent new preset placements.",
        "When the navigation tool is available, open a created or edited dashboard with destination dashboard and params {dashboardId, timeRange: {from, to}} using the exact UTC ISO range checked. Otherwise return the dashboard URL from the successful tool result and include the checked range; do not claim to have navigated. For a dashboard URL, a dateRange query parameter of start-end Unix milliseconds opens that range without changing the saved dashboard.",
        "For a rate, numerator and denominator must share time range, filters and grouping except the intended population condition. Count observations only when that is the intended denominator; cost per run needs a verified run identifier and appropriate distinct count, not the number of spans. Whole-period distinct counts/percentiles require their own query; never sum bucket distinct counts or average percentiles. Formulas cannot perform nested aggregation, such as P90 of per-session total costs: observation-cost P90 answers a different question. Scores need explicit type, target and definition filters from the supported schema.",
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
        costPerObservationByTenant: {
          schemaVersion: 1,
          kind: "multiQuery",
          config: {
            title: "Cost per observation by tenant",
            description:
              "Illustrative tenant IDs: replace tenant-a and tenant-b with two verified project userId values. This divides each tenant's total observation cost by its observation count, not its run or session count.",
            queries: [
              ...tenantCostInputs("TenantA", "Tenant A", "tenant-a"),
              ...tenantCostInputs("TenantB", "Tenant B", "tenant-b"),
            ],
            display: { chartType: "LINE_TIME_SERIES" },
            formulas: [
              {
                id: "TenantAAverageCost",
                label: "Tenant A cost per observation",
                expression: "TenantACost.cost / TenantACount.count",
                format: "number",
              },
              {
                id: "TenantBAverageCost",
                label: "Tenant B cost per observation",
                expression: "TenantBCost.cost / TenantBCount.count",
                format: "number",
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
  toolset: "dashboards",
  description: "Dashboard chart and Markdown authoring",
  // In-app agent keys are project keys, so their connections have a project.
  isEnabled: async (context) =>
    !context.inAppAgent ||
    (context.projectId !== undefined &&
      Boolean(
        await getDashboardAuthoringUser({
          ...context,
          projectId: context.projectId,
        }),
      )),
    Boolean(
      await getDashboardUser(
        context,
        context.inAppAgent.permissions === "automation"
          ? "dashboards:read"
          : "dashboards:CUD",
      ),
    ),
  tools: [
    { definition: guideTool, handler: guideHandler },
    { definition: saveTool, handler: saveHandler },
    {
      definition: createDashboardWidgetTool,
      handler: handleCreateDashboardWidget,
    },
    {
      definition: updateDashboardWidgetTool,
      handler: handleUpdateDashboardWidget,
    },
    {
      definition: convertDashboardPlacementTool,
      handler: handleConvertDashboardPlacement,
    },
  ],
} as const satisfies McpFeatureModule;
