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

function emptyTextFor(timeRange: TimeRange): string {
  const abbreviation = presetAbbreviation(timeRange);

  return abbreviation
    ? `No data in the past ${abbreviation}`
    : "No data in this time range";
}

/** What every card needs to query, link and describe itself. */
type GlanceScope = {
  projectId: string;
  filterState: FilterState;
  dateRange: { from: Date; to: Date } | undefined;
  metricsVersion: ViewVersion;
  /** Which generation of the tracing tables the cards link to. */
  tableVersion: TableVersion;
  /** False until the environments and the range are known. */
  isEnabled: boolean;
  emptyText: string;
  /** The dashboard Home is set to. */
  dashboardHref: string;
};

function homeQueryScope({
  metricsVersion,
  filterState,
  dateRange,
}: GlanceScope) {
  return {
    metricsVersion,
    globalFilterState: filterState,
    fromTimestamp: (dateRange ?? NO_RANGE).from,
    toTimestamp: (dateRange ?? NO_RANGE).to,
  };
}

// Zero is no refresh key, so an untried query shares the cache entry of the
// Home dashboard card that runs the same query.
function scheduledQueryOptions(
  isEnabled: boolean,
  queryId: string,
  retryCount: number,
) {
  return {
    trpc: { context: { skipBatch: true } },
    enabled: isEnabled,
    queryId,
    refreshKey: retryCount || undefined,
  };
}

/** A Langfuse-maintained dashboard, or Home's own where that one is missing. */
function curatedDashboardHref(scope: GlanceScope, dashboardId: string) {
  return langfuseDashboardCatalog.dashboards.some(
    (curated) => curated.id === dashboardId,
  )
    ? `/project/${scope.projectId}/dashboards/${dashboardId}`
    : scope.dashboardHref;
}

function useTracesGlanceCard(
  scope: GlanceScope,
  {
    hasTracingConfigured,
    setupTracingHref,
  }: {
    hasTracingConfigured: boolean | undefined;
    setupTracingHref: string | undefined;
  },
): { card: HomeGlanceCard; hasTracesInRange: boolean } {
  const { projectId, metricsVersion, isEnabled } = scope;
  const [retryCount, setRetryCount] = useState(0);
  const queryScope = homeQueryScope(scope);
  const traceFields = homeTraceFields(metricsVersion);

  const totalTraces = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: homeTotalTracesQuery(queryScope),
      version: metricsVersion,
    },
    scheduledQueryOptions(
      isEnabled,
      "home:at-a-glance:traces:total",
      retryCount,
    ),
  );
  const tracesByName = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: homeTracesByNameQuery(queryScope),
      version: metricsVersion,
    },
    scheduledQueryOptions(
      isEnabled,
      "home:at-a-glance:traces:grouped",
      retryCount,
    ),
  );
  const totalTraceCount = Number(
    totalTraces.data?.[0]?.[traceFields.count] ?? 0,
  );
  // The table opens on the range and environments the card counts.
  const tracesHref = buildTableFilterHref(
    projectId,
    "traces",
    scope.filterState,
    scope.dateRange,
    scope.tableVersion,
  ).href;

  return {
    hasTracesInRange: totalTraceCount > 0,
    card: {
      title: "Traces",
      href: tracesHref,
      hoverLink: { href: tracesHref, label: "Open tracing" },
      value: compactNumberFormatter(totalTraceCount),
      caption: "Total traces tracked",
      isPending: !isEnabled || totalTraces.isPending || tracesByName.isPending,
      error:
        totalTraces.isError || tracesByName.isError
          ? {
              message: QUERY_FAILED_MESSAGE,
              onRetry: () => {
                setRetryCount((count) => count + 1);
              },
            }
          : undefined,
      emptyText: scope.emptyText,
      nextStep:
        hasTracingConfigured === false && setupTracingHref
          ? { label: "Send your first trace", href: setupTracingHref }
          : undefined,
      rows: {
        type: "bars",
        items: (tracesByName.data ?? []).slice(0, ROWS_SHOWN).map((row) => ({
          name: row[traceFields.name]
            ? String(row[traceFields.name])
            : "Unknown",
          count: Number(row[traceFields.count]),
        })),
        total: totalTraceCount,
      },
    },
  };
}

function useModelCostsGlanceCard(
  scope: GlanceScope,
  { hasTracesInRange }: { hasTracesInRange: boolean },
): HomeGlanceCard {
  const { projectId, metricsVersion, isEnabled } = scope;
  const fillAskBox = useFillInlineAskFromStarter();
  const [retryCount, setRetryCount] = useState(0);

  const modelCosts = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: homeModelCostQuery(homeQueryScope(scope)),
      version: metricsVersion,
    },
    scheduledQueryOptions(
      isEnabled,
      "home:at-a-glance:model-costs",
      retryCount,
    ),
  );
  const totalModelCost = (modelCosts.data ?? []).reduce(
    (total, row) => total + Number(row.sum_totalCost ?? 0),
    0,
  );

  return {
    title: "Model costs",
    href: scope.dashboardHref,
    hoverLink: {
      href: curatedDashboardHref(scope, COST_DASHBOARD_ID),
      label: "Open cost dashboard",
    },
    value: costFormatter(totalModelCost),
    caption: "Total cost",
    isPending: !isEnabled || modelCosts.isPending,
    error: modelCosts.isError
      ? {
          message: QUERY_FAILED_MESSAGE,
          onRetry: () => {
            setRetryCount((count) => count + 1);
          },
        }
      : undefined,
    emptyText: scope.emptyText,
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
}

function useAgentsGlanceCard(scope: GlanceScope): {
  card: HomeGlanceCard;
  /** True until it is known whether the project has agent runs in scope. */
  isCountPending: boolean;
  /** A failed count is not a count of zero. */
  hasNoRuns: boolean;
} {
  const { projectId, metricsVersion, isEnabled } = scope;
  const [retryCount, setRetryCount] = useState(0);
  const queryScope = homeQueryScope(scope);
  const filters = [
    ...mapLegacyUiTableFilterToView("observations", scope.filterState),
    AGENT_TYPE_FILTER,
  ];
  const fromTimestamp = queryScope.fromTimestamp.toISOString();
  const toTimestamp = queryScope.toTimestamp.toISOString();

  const totalAgentRuns = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: dashboardQuery(metricsVersion, "observations", {
        dimensions: [],
        metrics: [{ measure: "count", aggregation: "count" }],
        filters,
        timeDimension: null,
        fromTimestamp,
        toTimestamp,
        orderBy: null,
      }),
      version: metricsVersion,
    },
    scheduledQueryOptions(
      isEnabled,
      "home:at-a-glance:agents:total",
      retryCount,
    ),
  );
  const agentRunsByName = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: dashboardQuery(metricsVersion, "observations", {
        dimensions: [{ field: "name" }],
        metrics: [{ measure: "count", aggregation: "count" }],
        filters,
        timeDimension: null,
        fromTimestamp,
        toTimestamp,
        orderBy: [{ field: "count_count", direction: "desc" }],
        chartConfig: { type: "table", row_limit: HOME_CARD_ROW_LIMIT },
      }),
      version: metricsVersion,
    },
    scheduledQueryOptions(
      isEnabled,
      "home:at-a-glance:agents:grouped",
      retryCount,
    ),
  );
  const totalAgentRunCount = Number(totalAgentRuns.data?.[0]?.count_count ?? 0);
  const isCountPending = !isEnabled || totalAgentRuns.isPending;
  // The table opens on the range and environments the card counts.
  const agentsHref = buildTableFilterHref(
    projectId,
    "observations",
    [...scope.filterState, AGENT_TYPE_FILTER],
    scope.dateRange,
    scope.tableVersion,
  ).href;

  return {
    isCountPending,
    hasNoRuns:
      !isCountPending && !totalAgentRuns.isError && totalAgentRunCount === 0,
    card: {
      title: "Agents",
      href: agentsHref,
      hoverLink: {
        href: curatedDashboardHref(scope, AGENT_DASHBOARD_ID),
        label: "Open agent dashboard",
      },
      value: compactNumberFormatter(totalAgentRunCount),
      caption: "Agent runs",
      isPending: agentRunsByName.isPending,
      error:
        totalAgentRuns.isError || agentRunsByName.isError
          ? {
              message: QUERY_FAILED_MESSAGE,
              onRetry: () => {
                setRetryCount((count) => count + 1);
              },
            }
          : undefined,
      emptyText: scope.emptyText,
      rows: {
        type: "bars",
        items: (agentRunsByName.data ?? []).slice(0, ROWS_SHOWN).map((row) => ({
          name: row.name ? String(row.name) : "Unknown",
          count: Number(row.count_count),
        })),
        total: totalAgentRunCount,
      },
    },
  };
}

function useScoresGlanceCard(
  scope: GlanceScope,
  {
    isShown,
    hasTracesInRange,
    hasTracingConfigured,
  }: {
    /** The query runs only while the card is on screen. */
    isShown: boolean;
    hasTracesInRange: boolean;
    hasTracingConfigured: boolean | undefined;
  },
): HomeGlanceCard {
  const { projectId, filterState, dateRange } = scope;
  const fillAskBox = useFillInlineAskFromStarter();

  const scores = api.dashboard.chart.useQuery(
    homeScoresInput({
      projectId,
      metricsVersion: scope.metricsVersion,
      filterState: withHomeTimeFilter(filterState, dateRange ?? NO_RANGE),
    }),
    { trpc: { context: { skipBatch: true } }, enabled: isShown },
  );
  const scoreRows = scores.data ?? [];
  // The table opens on the range and environments the card counts.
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

  return {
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
    emptyText: scope.emptyText,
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
  const scope: GlanceScope = {
    projectId,
    filterState,
    dateRange,
    metricsVersion,
    tableVersion,
    isEnabled: !isLoading && dateRange !== undefined,
    emptyText: emptyTextFor(timeRange),
    dashboardHref: `/project/${projectId}/dashboards/${encodeURIComponent(dashboard.id)}`,
  };

  const traces = useTracesGlanceCard(scope, {
    hasTracingConfigured,
    setupTracingHref,
  });
  const modelCostsCard = useModelCostsGlanceCard(scope, {
    hasTracesInRange: traces.hasTracesInRange,
  });
  const agents = useAgentsGlanceCard(scope);
  // Without agent runs in scope the third card is Scores.
  const scoresCard = useScoresGlanceCard(scope, {
    isShown: agents.hasNoRuns,
    hasTracesInRange: traces.hasTracesInRange,
    hasTracingConfigured,
  });
  const thirdCard = agents.hasNoRuns ? scoresCard : agents.card;

  return (
    <HomeAtAGlanceView
      dashboardLink={{
        href: scope.dashboardHref,
        label: `Open ${dashboard.name} dashboard`,
      }}
      cards={[
        traces.card,
        modelCostsCard,
        agents.isCountPending ? null : thirdCard,
      ]}
    />
  );
}
