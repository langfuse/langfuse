import { AI_GATEWAY_MCP_SERVER_ID_METADATA_KEY } from "@langfuse/shared";
import type { MultiQueryConfig } from "@langfuse/shared/dashboards";

import type {
  GatewayAnalyticsWidget,
  GatewayMcpAnalyticsWidget,
} from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/types/gatewayAnalyticsWidget";

const TOP_BREAKDOWN_LIMIT = 20;

type QueryFilter = MultiQueryConfig["queries"][number]["filters"][number];

const MCP_OBSERVATION_FILTER = {
  column: "metadata",
  type: "stringObject",
  key: AI_GATEWAY_MCP_SERVER_ID_METADATA_KEY,
  operator: "is set",
  value: "",
} as const satisfies GatewayAnalyticsWidget["filters"][number] & QueryFilter;

const MCP_ERROR_FILTER: QueryFilter = {
  column: "level",
  type: "string",
  operator: "=",
  value: "ERROR",
};

const MCP_SUCCEEDED_FILTER: QueryFilter = {
  column: "level",
  type: "string",
  operator: "=",
  value: "DEFAULT",
};

const MCP_CANCELLED_FILTER: QueryFilter = {
  column: "level",
  type: "string",
  operator: "=",
  value: "WARNING",
};

const MCP_TOOL_CALL_FILTER: QueryFilter = {
  column: "type",
  type: "string",
  operator: "=",
  value: "TOOL",
};

const MCP_ERROR_RATE_THRESHOLDS: NonNullable<
  MultiQueryConfig["display"]["thresholds"]
> = [
  { value: 1, operator: "GTE", color: "amber", label: "Warning" },
  { value: 5, operator: "GTE", color: "red", label: "Critical" },
];

export const GATEWAY_MCP_ANALYTICS_WIDGETS: readonly GatewayMcpAnalyticsWidget[] =
  [
    {
      id: "mcp-calls",
      size: "small",
      config: {
        title: "MCP calls",
        description: "Tool calls, prompt gets, and resource reads",
        queries: [
          {
            id: "calls",
            label: "MCP calls",
            view: "observations",
            dimensions: [],
            metrics: [{ id: "count", measure: "count", aggregation: "count" }],
            filters: [MCP_OBSERVATION_FILTER],
          },
        ],
        display: { chartType: "NUMBER" },
      },
    },
    {
      id: "mcp-error-rate",
      size: "small",
      config: {
        title: "MCP error rate",
        description: "Share of MCP calls ending in an error",
        queries: [
          {
            id: "errors",
            label: "Errors",
            view: "observations",
            hidden: true,
            dimensions: [],
            metrics: [{ id: "count", measure: "count", aggregation: "count" }],
            filters: [MCP_OBSERVATION_FILTER, MCP_ERROR_FILTER],
          },
          {
            id: "total",
            label: "Total",
            view: "observations",
            hidden: true,
            dimensions: [],
            metrics: [{ id: "count", measure: "count", aggregation: "count" }],
            filters: [MCP_OBSERVATION_FILTER],
          },
        ],
        formulas: [
          {
            id: "rate",
            label: "Error rate",
            expression: "errors.count / total.count",
            format: "percent",
          },
        ],
        display: {
          chartType: "NUMBER",
          thresholds: MCP_ERROR_RATE_THRESHOLDS,
        },
      },
    },
    {
      id: "mcp-p95-latency",
      size: "small",
      config: {
        title: "MCP p95 latency",
        description: "95th percentile duration of MCP calls",
        queries: [
          {
            id: "latency",
            label: "p95 latency",
            view: "observations",
            dimensions: [],
            metrics: [{ id: "p95", measure: "latency", aggregation: "p95" }],
            filters: [MCP_OBSERVATION_FILTER],
          },
        ],
        display: { chartType: "NUMBER" },
      },
    },
    {
      id: "mcp-calls-over-time",
      size: "full",
      config: {
        title: "MCP calls over time",
        description: "Succeeded, cancelled, and failed MCP calls over time",
        queries: [
          {
            id: "succeeded",
            label: "Succeeded",
            view: "observations",
            dimensions: [],
            metrics: [{ id: "count", measure: "count", aggregation: "count" }],
            filters: [MCP_OBSERVATION_FILTER, MCP_SUCCEEDED_FILTER],
          },
          {
            id: "cancelled",
            label: "Cancelled",
            view: "observations",
            dimensions: [],
            metrics: [{ id: "count", measure: "count", aggregation: "count" }],
            filters: [MCP_OBSERVATION_FILTER, MCP_CANCELLED_FILTER],
          },
          {
            id: "errors",
            label: "Errors",
            view: "observations",
            dimensions: [],
            metrics: [{ id: "count", measure: "count", aggregation: "count" }],
            filters: [MCP_OBSERVATION_FILTER, MCP_ERROR_FILTER],
          },
        ],
        display: { chartType: "BAR_TIME_SERIES", timeBuckets: "auto" },
      },
    },
    {
      id: "mcp-top-servers",
      size: "medium",
      config: {
        title: "Top MCP servers",
        description: `Top ${TOP_BREAKDOWN_LIMIT} MCP servers by calls and p95 latency`,
        queries: [
          {
            id: "servers",
            label: "MCP servers",
            view: "observations",
            dimensions: [{ field: "aiGatewayMcpServerName" }],
            metrics: [
              {
                id: "calls",
                label: "Calls",
                measure: "count",
                aggregation: "count",
              },
              {
                id: "p95",
                label: "p95 latency",
                measure: "latency",
                aggregation: "p95",
              },
            ],
            filters: [MCP_OBSERVATION_FILTER],
            orderBy: [{ field: "count_count", direction: "desc" }],
          },
        ],
        display: {
          chartType: "PIVOT_TABLE",
          rowLimit: TOP_BREAKDOWN_LIMIT,
          hideUnattributedRows: true,
        },
      },
    },
    {
      id: "mcp-top-tools",
      size: "medium",
      config: {
        title: "Top MCP tools",
        description: `Top ${TOP_BREAKDOWN_LIMIT} MCP tools by calls and p95 latency`,
        queries: [
          {
            id: "tools",
            label: "MCP tools",
            view: "observations",
            dimensions: [
              { field: "aiGatewayMcpServerName" },
              { field: "name" },
            ],
            metrics: [
              {
                id: "calls",
                label: "Calls",
                measure: "count",
                aggregation: "count",
              },
              {
                id: "p95",
                label: "p95 latency",
                measure: "latency",
                aggregation: "p95",
              },
            ],
            filters: [MCP_OBSERVATION_FILTER, MCP_TOOL_CALL_FILTER],
            orderBy: [{ field: "count_count", direction: "desc" }],
          },
        ],
        display: {
          chartType: "PIVOT_TABLE",
          rowLimit: TOP_BREAKDOWN_LIMIT,
          hideUnattributedRows: true,
        },
      },
    },
  ];

/** Whether any MCP gateway usage exists, to tell a first visit from deleted servers or keys. */
export const GATEWAY_MCP_USAGE_EXISTS_QUERY: GatewayAnalyticsWidget = {
  id: "mcp-usage-exists",
  name: "MCP usage exists",
  description: "MCP calls recorded by the gateway",
  view: "observations",
  dimensions: [],
  metrics: [{ measure: "count", agg: "count" }],
  filters: [MCP_OBSERVATION_FILTER],
  chartType: "NUMBER",
  chartConfig: { type: "NUMBER" },
  size: "small",
};
