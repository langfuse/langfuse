import type {
  ChartProps,
  DataPoint,
} from "@/src/features/widgets/chart-library/chart-props";

const TOTAL_SERIES_KEY = "calls";

type RawMcpCallsTimeSeriesPoint = {
  timeDimension: string;
  serverId?: string;
  count: number;
};

/**
 * Converts ClickHouse `WITH FILL` MCP calls time-series rows into
 * `WidgetChartCard` `DataPoint[]` and series config.
 */
export function buildMcpCallsChartData(params: {
  groupByServer: boolean;
  points: readonly RawMcpCallsTimeSeriesPoint[];
  labels?: ReadonlyMap<string, string>;
}): { data: DataPoint[]; config: NonNullable<ChartProps["config"]> } {
  if (!params.points.some((point) => point.count > 0)) {
    return { data: [], config: {} };
  }

  if (!params.groupByServer) {
    return {
      data: params.points.map((point) => ({
        time_dimension: point.timeDimension,
        dimension: TOTAL_SERIES_KEY,
        metric: point.count,
      })),
      config: {
        [TOTAL_SERIES_KEY]: { label: "Calls" },
      },
    };
  }

  const seriesIds = new Set<string>();
  const data: DataPoint[] = params.points.map((point) => {
    if (!point.serverId) {
      // Pure WITH FILL bucket marker keeps the time axis continuous without adding a series.
      return {
        time_dimension: point.timeDimension,
        dimension: undefined,
        metric: null,
      };
    }
    seriesIds.add(point.serverId);
    return {
      time_dimension: point.timeDimension,
      dimension: point.serverId,
      metric: point.count,
    };
  });

  const config: NonNullable<ChartProps["config"]> = Object.fromEntries(
    [...seriesIds].map((id) => [id, { label: params.labels?.get(id) ?? id }]),
  );
  return { data, config };
}
