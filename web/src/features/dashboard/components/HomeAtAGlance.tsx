import {
  encodeFiltersGeneric,
  getGenerationLikeTypes,
  type FilterState,
  type ScoreDataTypeType,
} from "@langfuse/shared";
import {
  dashboardQuery,
  type TypedFilter,
  type ViewVersion,
} from "@langfuse/shared/query";

import {
  HomeAtAGlanceView,
  type HomeGlanceCard,
} from "@/src/features/dashboard/components/HomeAtAGlanceView";
import { useScheduledDashboardExecuteQuery } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import {
  createTracesTimeFilter,
  traceViewQuery,
} from "@/src/features/dashboard/lib/dashboard-utils";
import { mapLegacyUiTableFilterToView } from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";
import { getInAppAgentQuickActions } from "@/src/features/in-app-agent/quickActions";
import { isCategoricalDataType } from "@/src/features/scores/lib/helpers";
import { api } from "@/src/utils/api";
import { TIME_RANGES, type TimeRange } from "@/src/utils/date-range-utils";
import {
  compactNumberFormatter,
  costFormatter,
  numberFormatter,
} from "@/src/utils/numbers";

// Same queries and row limit as the Home dashboard widgets these cards
// summarise, so a dashboard that shows them shares their cache entries.
const WIDGET_ROW_LIMIT = 20;
const ROWS_SHOWN = 3;

const AGENT_TYPE_FILTER: TypedFilter<"observations", ViewVersion> = {
  column: "type",
  operator: "any of",
  value: ["AGENT"],
  type: "stringOptions",
};

const MISSING_COSTS_PROMPT =
  "My traces in this time range show no model costs. Look at a few recent traces, explain why costs are missing (for example no model name, a model without a model definition, or no usage reported), and tell me how to fix it.";
const EVALUATOR_PROMPT =
  getInAppAgentQuickActions("evaluation").find(
    (action) => action.id === "set-up-llm-judge-evaluator",
  )?.prompt ?? "Help me set up an LLM-as-a-judge evaluator.";

/** Preset ranges read as their short form ("30d"), custom ranges do not. */
function presetAbbreviation(timeRange: TimeRange): string | null {
  const preset =
    "range" in timeRange
      ? TIME_RANGES[timeRange.range as keyof typeof TIME_RANGES]
      : undefined;

  return preset?.minutes ? preset.abbreviation : null;
}

/**
 * Home's summary for Halo users: traces, model costs and agent runs (scores
 * when the project has no agent runs in range), each linking to its page and
 * its dashboard.
 */
export function HomeAtAGlance({
  projectId,
  dashboard,
  filterState,
  timeRange,
  dateRange,
  metricsVersion,
  isLoading,
  hasTracingConfigured,
  setupTracingHref,
  onAsk,
}: {
  projectId: string;
  dashboard: { id: string; name: string };
  filterState: FilterState;
  timeRange: TimeRange;
  dateRange: { from: Date; to: Date } | undefined;
  metricsVersion: ViewVersion;
  isLoading: boolean;
  /** Undefined while the check is loading. */
  hasTracingConfigured: boolean | undefined;
  /** Undefined when the user may not set up tracing. */
  setupTracingHref: string | undefined;
  /** Puts a starter question into Home's Ask box. */
  onAsk: (starterId: string, prompt: string) => void;
}) {
  const isEnabled = !isLoading && dateRange !== undefined;
  const abbreviation = presetAbbreviation(timeRange);
  const emptyText = abbreviation
    ? `No data in the past ${abbreviation}`
    : "No data in this time range";
  const fromTimestamp = dateRange?.from.toISOString() ?? "";
  const toTimestamp = dateRange?.to.toISOString() ?? "";
  const queryOptions = {
    trpc: { context: { skipBatch: true } },
    enabled: isEnabled,
  };
  const dashboardHref = `/project/${projectId}/dashboards/${encodeURIComponent(dashboard.id)}`;

  const isV2 = metricsVersion === "v2";
  const traceNameField = isV2 ? "traceName" : "name";
  const traceCountField = isV2 ? "uniq_traceId" : "count_count";

  const totalTraces = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: traceViewQuery({
        metricsVersion,
        globalFilterState: filterState,
        query: {
          dimensions: [],
          timeDimension: null,
          fromTimestamp,
          toTimestamp,
          orderBy: null,
        },
      }),
      version: metricsVersion,
    },
    { ...queryOptions, queryId: "home:at-a-glance:traces:total" },
  );
  const tracesByName = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: traceViewQuery({
        metricsVersion,
        globalFilterState: filterState,
        groupedByName: true,
        query: {
          dimensions: [],
          timeDimension: null,
          fromTimestamp,
          toTimestamp,
          orderBy: [{ field: traceCountField, direction: "desc" }],
          chartConfig: { type: "table", row_limit: WIDGET_ROW_LIMIT },
        },
      }),
      version: metricsVersion,
    },
    { ...queryOptions, queryId: "home:at-a-glance:traces:grouped" },
  );

  const modelCosts = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: dashboardQuery(metricsVersion, "observations", {
        dimensions: [{ field: "providedModelName" }],
        metrics: [
          { measure: "totalCost", aggregation: "sum" },
          { measure: "totalTokens", aggregation: "sum" },
        ],
        filters: [
          ...mapLegacyUiTableFilterToView("observations", filterState),
          {
            column: "type",
            operator: "any of",
            value: getGenerationLikeTypes(),
            type: "stringOptions",
          },
        ],
        timeDimension: null,
        fromTimestamp,
        toTimestamp,
        orderBy: [{ field: "sum_totalCost", direction: "desc" }],
        chartConfig: { type: "table", row_limit: WIDGET_ROW_LIMIT },
      }),
      version: metricsVersion,
    },
    { ...queryOptions, queryId: "home:at-a-glance:model-costs" },
  );

  const agentRunFilters = [
    ...mapLegacyUiTableFilterToView("observations", filterState),
    AGENT_TYPE_FILTER,
  ];
  const totalAgentRuns = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: dashboardQuery(metricsVersion, "observations", {
        dimensions: [],
        metrics: [{ measure: "count", aggregation: "count" }],
        filters: agentRunFilters,
        timeDimension: null,
        fromTimestamp,
        toTimestamp,
        orderBy: null,
      }),
      version: metricsVersion,
    },
    { ...queryOptions, queryId: "home:at-a-glance:agents:total" },
  );
  const agentRunsByName = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: dashboardQuery(metricsVersion, "observations", {
        dimensions: [{ field: "name" }],
        metrics: [{ measure: "count", aggregation: "count" }],
        filters: agentRunFilters,
        timeDimension: null,
        fromTimestamp,
        toTimestamp,
        orderBy: [{ field: "count_count", direction: "desc" }],
        chartConfig: { type: "table", row_limit: WIDGET_ROW_LIMIT },
      }),
      version: metricsVersion,
    },
    { ...queryOptions, queryId: "home:at-a-glance:agents:grouped" },
  );
  const totalAgentRunCount = Number(totalAgentRuns.data?.[0]?.count_count ?? 0);
  // Without agent runs in scope the third card is Scores.
  const isThirdCardPending = !isEnabled || totalAgentRuns.isPending;
  const showsScores = !isThirdCardPending && totalAgentRunCount === 0;

  // Same list and arguments as the Home dashboard picker, so both share one
  // cache entry. Langfuse-owned dashboards are the curated ones.
  const dashboards = api.dashboard.allDashboards.useQuery(
    {
      projectId,
      page: 1,
      limit: 500,
      orderBy: { column: "name", order: "ASC" },
    },
    { enabled: Boolean(projectId) },
  );
  const curatedDashboardHref = (name: RegExp) => {
    const curated = dashboards.data?.dashboards.find(
      (candidate) =>
        candidate.owner === "LANGFUSE" && name.test(candidate.name),
    );

    return curated
      ? `/project/${projectId}/dashboards/${encodeURIComponent(curated.id)}`
      : dashboardHref;
  };

  const scoreFilters: FilterState = dateRange
    ? [
        ...filterState,
        {
          type: "datetime",
          column: "startTime",
          operator: ">",
          value: dateRange.from,
        },
        {
          type: "datetime",
          column: "startTime",
          operator: "<",
          value: dateRange.to,
        },
      ]
    : filterState;
  const scores = api.dashboard.chart.useQuery(
    {
      projectId,
      from: "traces_scores",
      select: [
        { column: "scoreName" },
        { column: "scoreId", agg: "COUNT" },
        { column: "value", agg: "AVG" },
        { column: "scoreSource" },
        { column: "scoreDataType" },
      ],
      filter: createTracesTimeFilter(scoreFilters, "scoreTimestamp"),
      groupBy: [
        { type: "string", column: "scoreName" },
        { type: "string", column: "scoreSource" },
        { type: "string", column: "scoreDataType" },
      ],
      orderBy: [{ column: "scoreId", direction: "DESC", agg: "COUNT" }],
      queryName: "score-aggregate",
      version: metricsVersion,
    },
    { ...queryOptions, enabled: showsScores },
  );

  const totalTraceCount = Number(totalTraces.data?.[0]?.[traceCountField] ?? 0);
  const totalModelCost = (modelCosts.data ?? []).reduce(
    (total, row) => total + Number(row.sum_totalCost ?? 0),
    0,
  );
  const scoreRows = scores.data ?? [];
  const hasTracesInRange = totalTraceCount > 0;

  const tracesCard: HomeGlanceCard = {
    title: "Traces",
    href: `/project/${projectId}/traces`,
    hoverLink: { href: `/project/${projectId}/traces`, label: "Open tracing" },
    value: compactNumberFormatter(totalTraceCount),
    caption: "Total traces tracked",
    isPending: !isEnabled || totalTraces.isPending || tracesByName.isPending,
    emptyText,
    nextStep:
      hasTracingConfigured === false && setupTracingHref
        ? { label: "Send your first trace", href: setupTracingHref }
        : undefined,
    rows: {
      type: "bars",
      items: (tracesByName.data ?? []).slice(0, ROWS_SHOWN).map((row) => ({
        name: row[traceNameField] ? String(row[traceNameField]) : "Unknown",
        count: Number(row[traceCountField]),
      })),
      total: totalTraceCount,
    },
  };

  const modelCostsCard: HomeGlanceCard = {
    title: "Model costs",
    href: dashboardHref,
    hoverLink: {
      href: curatedDashboardHref(/cost/i),
      label: "Open cost dashboard",
    },
    value: costFormatter(totalModelCost),
    caption: "Total cost",
    isPending: !isEnabled || modelCosts.isPending,
    emptyText,
    // Traces without any cost usually mean the model or its usage is not
    // recognised, also when the models themselves are listed.
    nextStep:
      hasTracesInRange && totalModelCost === 0
        ? {
            label: "Ask why costs are missing",
            onClick: () => onAsk("home-missing-costs", MISSING_COSTS_PROMPT),
          }
        : undefined,
    rows: {
      type: "table",
      columns: ["Model", "Tokens", "USD"],
      items: (modelCosts.data ?? [])
        .filter((row) => row.providedModelName !== null)
        .slice(0, ROWS_SHOWN)
        .map((row) => ({
          id: String(row.providedModelName),
          cells: [
            String(row.providedModelName),
            compactNumberFormatter(Number(row.sum_totalTokens ?? 0)),
            costFormatter(Number(row.sum_totalCost ?? 0)),
          ],
        })),
    },
  };

  const agentsCard: HomeGlanceCard = {
    title: "Agents",
    // Tracing lists observations on the events tables and traces before them.
    href: `/project/${projectId}/${isV2 ? "traces" : "observations"}?filter=${encodeURIComponent(
      encodeFiltersGeneric([
        {
          column: "type",
          type: "stringOptions",
          operator: "any of",
          value: ["AGENT"],
        },
      ]),
    )}`,
    hoverLink: {
      href: curatedDashboardHref(/agent/i),
      label: "Open agent dashboard",
    },
    value: compactNumberFormatter(totalAgentRunCount),
    caption: "Agent runs",
    isPending: agentRunsByName.isPending,
    emptyText,
    rows: {
      type: "bars",
      items: (agentRunsByName.data ?? []).slice(0, ROWS_SHOWN).map((row) => ({
        name: row.name ? String(row.name) : "Unknown",
        count: Number(row.count_count),
      })),
      total: totalAgentRunCount,
    },
  };

  const scoresCard: HomeGlanceCard = {
    title: "Scores",
    href: `/project/${projectId}/scores`,
    hoverLink: { href: `/project/${projectId}/scores`, label: "Open scores" },
    value: compactNumberFormatter(
      scoreRows.reduce(
        (total, row) => total + Number(row.countScoreId ?? 0),
        0,
      ),
    ),
    caption: "Total scores tracked",
    isPending: scores.isPending,
    emptyText,
    nextStep:
      scoreRows.length === 0 &&
      (hasTracesInRange || hasTracingConfigured === false)
        ? {
            label: "Set up an evaluator",
            onClick: () => onAsk("home-set-up-evaluator", EVALUATOR_PROMPT),
          }
        : undefined,
    rows: {
      type: "table",
      columns: ["Name", "#", "Avg"],
      items: scoreRows.slice(0, ROWS_SHOWN).map((row) => ({
        id: JSON.stringify([row.scoreName, row.scoreSource, row.scoreDataType]),
        cells: [
          `${String(row.scoreName)} (${String(row.scoreSource).toLowerCase()})`,
          numberFormatter(Number(row.countScoreId ?? 0), 0),
          isCategoricalDataType(row.scoreDataType as ScoreDataTypeType)
            ? "-"
            : compactNumberFormatter(Number(row.avgValue ?? 0)),
        ],
      })),
    },
  };

  const thirdCard = showsScores ? scoresCard : agentsCard;

  return (
    <HomeAtAGlanceView
      dashboardLink={{
        href: dashboardHref,
        label: `Open ${dashboard.name} dashboard`,
      }}
      cards={[
        tracesCard,
        modelCostsCard,
        isThirdCardPending ? null : thirdCard,
      ]}
    />
  );
}
