import { singleFilterList } from "@langfuse/shared";
import {
  widgetDefinitionSchema,
  singleChart,
  flattenMultiQueryTab,
} from "@langfuse/shared/dashboards";
import { executeQuery } from "@langfuse/shared/query/server";
import { getEnvironmentsForProject } from "@langfuse/shared/src/server";
import {
  buildMultiQueryPlan,
  normalizeMultiQueryResults,
} from "@/src/features/dashboard-blocks/multi-query/multiQueryModel";
import { applyMultiQueryFormulas } from "@/src/features/dashboard-blocks/multi-query/multiQueryFormulas";
import {
  homeScoreInput,
  homeScoreRows,
} from "@/src/features/dashboard-blocks/multi-query/homeScoreAggregate";
import { getScoreAggregateV2 } from "@/src/features/dashboard/server/dashboard-router";
import {
  convertSelectedEnvironmentsToFilter,
  isEnvironmentVisibleByDefault,
} from "@/src/utils/environmentFilter";
import { appToolResult } from "../../../core/mcp-app";
import { formatErrorForUser } from "../../../core/error-formatting";
import { MCP_CLICKHOUSE_SETTINGS } from "../../../core/clickhouse-settings";
import {
  type WidgetDefinition,
  type WidgetPayload,
} from "../../../core/widget-payload";
import { type WidgetTimeRange } from "../../../core/widget-time-ranges";

/** Render every chart in a saved widget, including prerelease multi-chart definitions. */
export async function renderRichWidget({
  widget,
  definition: rawDefinition,
  projectId,
  window,
  url,
}: {
  widget?: WidgetDefinition;
  definition: unknown;
  projectId: string;
  window: {
    requested: WidgetTimeRange;
    fromTimestamp: Date;
    toTimestamp: Date;
    accessFloor?: Date;
    label: string;
  };
  url: string;
}) {
  const definition = widgetDefinitionSchema.parse(rawDefinition);
  const dates = {
    from: window.fromTimestamp.toISOString(),
    to: window.toTimestamp.toISOString(),
  };
  const payload: WidgetPayload = {
    name: widget?.name ?? definition.config.title,
    description:
      widget?.description ??
      (definition.kind === "multiQuery" ? definition.config.description : ""),
    chartType: widget?.chartType ?? "NUMBER",
    chartConfig: widget?.chartConfig ?? { type: "NUMBER" },
    view: widget?.view ?? "observations",
    metrics: widget?.metrics ?? [],
    dimensions: widget?.dimensions ?? [],
    version: "v2",
    rows: [],
    timeRange: window.requested,
    timeRangeLabel: window.label,
    earliestTimestamp: window.accessFloor?.toISOString(),
  };
  if (definition.kind === "markdown") {
    payload.rich = { definition, ...dates };
    return appToolResult({
      text: JSON.stringify({
        title: definition.config.title,
        markdown: definition.config.content,
        url,
      }),
      meta: { widget: payload },
    });
  }
  const charts =
    definition.version === 1
      ? definition.config.tabs.map((tab) =>
          flattenMultiQueryTab(definition.config, tab),
        )
      : [definition.config];
  const environments = await getEnvironmentsForProject({
    projectId,
    fromTimestamp: window.fromTimestamp,
  });
  const rendered = [];
  for (const config of charts) {
    const tab = singleChart(config);
    const plan = buildMultiQueryPlan(tab, {
      dateRange: { from: window.fromTimestamp, to: window.toTimestamp },
      readPath: "v4",
      filterState: convertSelectedEnvironmentsToFilter(
        ["environment"],
        environments
          .map(({ environment }) => environment)
          .filter(isEnvironmentVisibleByDefault),
      ),
    });
    const cache = new Map<string, Promise<Record<string, unknown>[]>>();
    const results = [];
    // Sequential execution bounds a tool call to one source (at most two score
    // queries) in flight. Identical operands share results within the call.
    for (const source of plan.queries) {
      const key = JSON.stringify({
        query: source.query,
        version: source.version,
        scores: source.homeScoreFilters,
      });
      let request = cache.get(key);
      if (!request) {
        request = source.homeScoreFilters
          ? getScoreAggregateV2({
              projectId,
              filter: singleFilterList.parse(
                homeScoreInput(
                  projectId,
                  "v2",
                  source.query,
                  source.homeScoreFilters,
                ).filter ?? [],
              ),
              executionOptions: { clickhouseSettings: MCP_CLICKHOUSE_SETTINGS },
            }).then((rows) => homeScoreRows(source.query, rows))
          : executeQuery(projectId, source.query, source.version, true, {
              clickhouseSettings: MCP_CLICKHOUSE_SETTINGS,
            });
        cache.set(key, request);
      }
      try {
        results.push({
          data: await request,
          isPending: false,
          isError: false,
          error: null,
        });
      } catch (error) {
        results.push({
          data: undefined,
          isPending: false,
          isError: true,
          error: formatErrorForUser(error).message,
        });
      }
    }
    const result = normalizeMultiQueryResults(plan, results);
    rendered.push({
      config: {
        ...config,
        queries: config.queries.map((source) => ({ ...source, filters: [] })),
      },
      result,
      warnings: plan.warnings,
    });
  }
  const first = rendered[0]!;
  payload.rich = {
    definition: { version: 2, kind: "multiQuery", config: first.config },
    result: first.result,
    warnings: first.warnings,
    charts: rendered,
    ...dates,
  };
  return appToolResult({
    text: JSON.stringify({
      title: definition.config.title,
      timeRange: window.label,
      ...dates,
      charts: rendered.map(({ config, result, warnings }) => {
        const computed = applyMultiQueryFormulas(
          singleChart(config),
          result,
          "v4",
        );
        return {
          title: config.title,
          chartType: config.display.chartType,
          status: computed.status,
          warnings,
          failures: computed.failures,
          values: computed.values
            .slice(0, 100)
            .map(
              ({ queryLabel, metricLabel, time, dimensions, value, unit }) => ({
                series: queryLabel,
                metric: metricLabel,
                time,
                dimensions,
                value,
                unit,
              }),
            ),
          valuesTruncated: computed.values.length > 100,
        };
      }),
      url,
    }),
    meta: { widget: payload },
  });
}
