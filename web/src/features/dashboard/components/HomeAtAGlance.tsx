import { useState } from "react";
import { type FilterState, type ScoreDataTypeType } from "@langfuse/shared";
import { langfuseDashboardCatalog } from "@langfuse/shared/dashboards";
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
  buildScoreRecordsHref,
  buildTableFilterHref,
} from "@/src/features/dashboard/lib/buildTableFilterHref";
import { mapLegacyUiTableFilterToView } from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";
import {
  HOME_CARD_ROW_LIMIT,
  homeModelCostQuery,
  homeScoresInput,
  homeTotalTracesQuery,
  homeTraceFields,
  homeTracesByNameQuery,
  withHomeTimeFilter,
} from "@/src/features/dashboard/lib/homeCardQueries";
import { type TableVersion } from "@/src/features/dashboard/lib/viewFilterToTableFilter";
import { useFillInlineAskFromStarter } from "@/src/features/in-app-agent/components/InAppAgentInlineAskProvider";
import { IN_APP_AGENT_HOME_CARD_STARTERS } from "@/src/features/in-app-agent/quickActions";
import { isCategoricalDataType } from "@/src/features/scores/lib/helpers";
import { api } from "@/src/utils/api";
import { TIME_RANGES, type TimeRange } from "@/src/utils/date-range-utils";
import {
  compactNumberFormatter,
  costFormatter,
  numberFormatter,
} from "@/src/utils/numbers";

const ROWS_SHOWN = 3;
const QUERY_FAILED_MESSAGE = "Query failed";

// Langfuse-maintained dashboards, which ship with the app.
const COST_DASHBOARD_ID = "cmawoi7yd00aqad07f3why08w";
const AGENT_DASHBOARD_ID = "cmtdm68000006ad07dzdb73zw";

// Stands in for the range while the queries are disabled for lack of one.
const NO_RANGE = { from: new Date(0), to: new Date(0) };

const AGENT_TYPE_FILTER: TypedFilter<"observations", ViewVersion> = {
  column: "type",
  operator: "any of",
  value: ["AGENT"],
  type: "stringOptions",
};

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
  tableVersion,
  isLoading,
  hasTracingConfigured,
  setupTracingHref,
}: {
  projectId: string;
  dashboard: { id: string; name: string };
  filterState: FilterState;
  timeRange: TimeRange;
  dateRange: { from: Date; to: Date } | undefined;
  metricsVersion: ViewVersion;
  /** Which generation of the tracing tables the cards link to. */
  tableVersion: TableVersion;
  isLoading: boolean;
  /** Undefined while the check is loading. */
  hasTracingConfigured: boolean | undefined;
  /** Undefined when the user may not set up tracing. */
  setupTracingHref: string | undefined;
}) {
  const fillAskBox = useFillInlineAskFromStarter();
  const [retries, setRetries] = useState({
    traces: 0,
    modelCosts: 0,
    agents: 0,
  });
  const retry = (card: keyof typeof retries) => () => {
    setRetries((current) => ({ ...current, [card]: current[card] + 1 }));
  };

  const isEnabled = !isLoading && dateRange !== undefined;
  const abbreviation = presetAbbreviation(timeRange);
  const emptyText = abbreviation
    ? `No data in the past ${abbreviation}`
    : "No data in this time range";
  const scope = {
    metricsVersion,
    globalFilterState: filterState,
    fromTimestamp: (dateRange ?? NO_RANGE).from,
    toTimestamp: (dateRange ?? NO_RANGE).to,
  };
  // Zero is no refresh key, so an untried query shares the cache entry of the
  // Home dashboard card that runs the same query.
  const queryOptions = (queryId: string, retryCount: number) => ({
    trpc: { context: { skipBatch: true } },
    enabled: isEnabled,
    queryId,
    refreshKey: retryCount || undefined,
  });
  const dashboardHref = `/project/${projectId}/dashboards/${encodeURIComponent(dashboard.id)}`;
  const curatedDashboardHref = (dashboardId: string) =>
    langfuseDashboardCatalog.dashboards.some(
      (curated) => curated.id === dashboardId,
    )
      ? `/project/${projectId}/dashboards/${dashboardId}`
      : dashboardHref;

  const traceFields = homeTraceFields(metricsVersion);
  const totalTraces = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: homeTotalTracesQuery(scope),
      version: metricsVersion,
    },
    queryOptions("home:at-a-glance:traces:total", retries.traces),
  );
  const tracesByName = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: homeTracesByNameQuery(scope),
      version: metricsVersion,
    },
    queryOptions("home:at-a-glance:traces:grouped", retries.traces),
  );

  const modelCosts = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: homeModelCostQuery(scope),
      version: metricsVersion,
    },
    queryOptions("home:at-a-glance:model-costs", retries.modelCosts),
  );

  const agentRunFilters = [
    ...mapLegacyUiTableFilterToView("observations", filterState),
    AGENT_TYPE_FILTER,
  ];
  const fromTimestamp = scope.fromTimestamp.toISOString();
  const toTimestamp = scope.toTimestamp.toISOString();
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
    queryOptions("home:at-a-glance:agents:total", retries.agents),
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
        chartConfig: { type: "table", row_limit: HOME_CARD_ROW_LIMIT },
      }),
      version: metricsVersion,
    },
    queryOptions("home:at-a-glance:agents:grouped", retries.agents),
  );
  const totalAgentRunCount = Number(totalAgentRuns.data?.[0]?.count_count ?? 0);
  // Without agent runs in scope the third card is Scores. A failed count is
  // not a count of zero: the card stays Agents and says so.
  const isThirdCardPending = !isEnabled || totalAgentRuns.isPending;
  const showsScores =
    !isThirdCardPending && !totalAgentRuns.isError && totalAgentRunCount === 0;

  const scores = api.dashboard.chart.useQuery(
    homeScoresInput({
      projectId,
      metricsVersion,
      filterState: withHomeTimeFilter(filterState, dateRange ?? NO_RANGE),
    }),
    { trpc: { context: { skipBatch: true } }, enabled: showsScores },
  );

  const totalTraceCount = Number(
    totalTraces.data?.[0]?.[traceFields.count] ?? 0,
  );
  const totalModelCost = (modelCosts.data ?? []).reduce(
    (total, row) => total + Number(row.sum_totalCost ?? 0),
    0,
  );
  const scoreRows = scores.data ?? [];
  const hasTracesInRange = totalTraceCount > 0;

  // The tables open on the range and environments the cards count.
  const tracesHref = buildTableFilterHref(
    projectId,
    "traces",
    filterState,
    dateRange,
    tableVersion,
  ).href;
  const agentsHref = buildTableFilterHref(
    projectId,
    "observations",
    [...filterState, AGENT_TYPE_FILTER],
    dateRange,
    tableVersion,
  ).href;
  const scoresHref = dateRange
    ? buildScoreRecordsHref(
        projectId,
        "scores-numeric",
        filterState,
        dateRange,
        {
          allScoreTypes: true,
        },
      ).href
    : `/project/${projectId}/scores`;

  const tracesCard: HomeGlanceCard = {
    title: "Traces",
    href: tracesHref,
    hoverLink: { href: tracesHref, label: "Open tracing" },
    value: compactNumberFormatter(totalTraceCount),
    caption: "Total traces tracked",
    isPending: !isEnabled || totalTraces.isPending || tracesByName.isPending,
    error:
      totalTraces.isError || tracesByName.isError
        ? { message: QUERY_FAILED_MESSAGE, onRetry: retry("traces") }
        : undefined,
    emptyText,
    nextStep:
      hasTracingConfigured === false && setupTracingHref
        ? { label: "Send your first trace", href: setupTracingHref }
        : undefined,
    rows: {
      type: "bars",
      items: (tracesByName.data ?? []).slice(0, ROWS_SHOWN).map((row) => ({
        name: row[traceFields.name] ? String(row[traceFields.name]) : "Unknown",
        count: Number(row[traceFields.count]),
      })),
      total: totalTraceCount,
    },
  };

  const modelCostsCard: HomeGlanceCard = {
    title: "Model costs",
    href: dashboardHref,
    hoverLink: {
      href: curatedDashboardHref(COST_DASHBOARD_ID),
      label: "Open cost dashboard",
    },
    value: costFormatter(totalModelCost),
    caption: "Total cost",
    isPending: !isEnabled || modelCosts.isPending,
    error: modelCosts.isError
      ? { message: QUERY_FAILED_MESSAGE, onRetry: retry("modelCosts") }
      : undefined,
    emptyText,
    // Traces without any cost usually mean the model or its usage is not
    // recognised, also when the models themselves are listed.
    nextStep:
      hasTracesInRange && totalModelCost === 0
        ? {
            label: IN_APP_AGENT_HOME_CARD_STARTERS.missingCosts.label,
            onClick: () => {
              fillAskBox(IN_APP_AGENT_HOME_CARD_STARTERS.missingCosts, {
                entryPoint: "home_at_a_glance",
              });
            },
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
    href: agentsHref,
    hoverLink: {
      href: curatedDashboardHref(AGENT_DASHBOARD_ID),
      label: "Open agent dashboard",
    },
    value: compactNumberFormatter(totalAgentRunCount),
    caption: "Agent runs",
    isPending: agentRunsByName.isPending,
    error:
      totalAgentRuns.isError || agentRunsByName.isError
        ? { message: QUERY_FAILED_MESSAGE, onRetry: retry("agents") }
        : undefined,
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
    href: scoresHref,
    hoverLink: { href: scoresHref, label: "Open scores" },
    value: compactNumberFormatter(
      scoreRows.reduce(
        (total, row) => total + Number(row.countScoreId ?? 0),
        0,
      ),
    ),
    caption: "Total scores tracked",
    isPending: scores.isPending,
    error: scores.isError
      ? {
          message: QUERY_FAILED_MESSAGE,
          onRetry: () => {
            scores.refetch().catch(() => undefined);
          },
        }
      : undefined,
    emptyText,
    nextStep:
      scoreRows.length === 0 &&
      (hasTracesInRange || hasTracingConfigured === false)
        ? {
            label: IN_APP_AGENT_HOME_CARD_STARTERS.setUpEvaluator.label,
            onClick: () => {
              fillAskBox(IN_APP_AGENT_HOME_CARD_STARTERS.setUpEvaluator, {
                entryPoint: "home_at_a_glance",
              });
            },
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
