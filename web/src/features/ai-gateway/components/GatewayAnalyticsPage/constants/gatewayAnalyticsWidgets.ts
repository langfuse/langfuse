import { AI_GATEWAY_MCP_SERVER_ID_METADATA_KEY } from "@langfuse/shared";

import type { GatewayAnalyticsWidget } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/types/gatewayAnalyticsWidget";

const BREAKDOWN_ROW_LIMIT = 20;

/** Per-user breakdowns leave out service keys, which have no bound owner. */
const KEY_OWNER_PRESENT_FILTER: GatewayAnalyticsWidget["filters"][number] = {
  column: "aiGatewayKeyOwnerUserId",
  operator: "is not null",
  value: "",
  type: "null",
};

/** Excludes MCP observations so LLM request counts do not double-count MCP calls. */
const NON_MCP_TRAFFIC_FILTER: GatewayAnalyticsWidget["filters"][number] = {
  column: "metadata",
  type: "stringObject",
  key: AI_GATEWAY_MCP_SERVER_ID_METADATA_KEY,
  operator: "is not set",
  value: "",
};

export const GATEWAY_COST_OVER_TIME_WIDGET: GatewayAnalyticsWidget = {
  id: "cost-over-time",
  name: "Cost over time",
  description: "Cost of all gateway requests over time",
  view: "observations",
  dimensions: [],
  metrics: [{ measure: "totalCost", agg: "sum" }],
  filters: [],
  chartType: "BAR_TIME_SERIES",
  chartConfig: { type: "BAR_TIME_SERIES" },
  size: "full",
};

const GATEWAY_COST_BY_USER_WIDGET: GatewayAnalyticsWidget = {
  id: "cost-by-user",
  name: "Cost by user",
  description: `Top ${BREAKDOWN_ROW_LIMIT} users by cost; service keys are excluded`,
  view: "observations",
  dimensions: [{ field: "aiGatewayKeyOwnerUserId" }],
  metrics: [{ measure: "totalCost", agg: "sum" }],
  filters: [KEY_OWNER_PRESENT_FILTER],
  chartType: "HORIZONTAL_BAR",
  chartConfig: { type: "HORIZONTAL_BAR", row_limit: BREAKDOWN_ROW_LIMIT },
  dimensionLabels: "users",
  size: "medium",
};

export const GATEWAY_ANALYTICS_WIDGETS: readonly GatewayAnalyticsWidget[] = [
  {
    id: "total-cost",
    name: "Total cost",
    description: "Cost of all gateway requests",
    view: "observations",
    dimensions: [],
    metrics: [{ measure: "totalCost", agg: "sum" }],
    filters: [],
    chartType: "NUMBER",
    chartConfig: { type: "NUMBER" },
    size: "small",
  },
  {
    id: "requests",
    name: "Requests",
    description: "LLM requests recorded by the gateway",
    view: "observations",
    dimensions: [],
    metrics: [{ measure: "count", agg: "count" }],
    filters: [NON_MCP_TRAFFIC_FILTER],
    chartType: "NUMBER",
    chartConfig: { type: "NUMBER" },
    size: "small",
  },
  {
    id: "total-tokens",
    name: "Tokens",
    description: "Input and output tokens",
    view: "observations",
    dimensions: [],
    metrics: [{ measure: "totalTokens", agg: "sum" }],
    filters: [],
    chartType: "NUMBER",
    chartConfig: { type: "NUMBER" },
    size: "small",
  },
  GATEWAY_COST_OVER_TIME_WIDGET,
  GATEWAY_COST_BY_USER_WIDGET,
  {
    id: "requests-per-user",
    name: "Requests per user",
    description: `Top ${BREAKDOWN_ROW_LIMIT} users by LLM requests; service keys are excluded`,
    view: "observations",
    dimensions: [{ field: "aiGatewayKeyOwnerUserId" }],
    metrics: [{ measure: "count", agg: "count" }],
    filters: [KEY_OWNER_PRESENT_FILTER, NON_MCP_TRAFFIC_FILTER],
    chartType: "HORIZONTAL_BAR",
    chartConfig: { type: "HORIZONTAL_BAR", row_limit: BREAKDOWN_ROW_LIMIT },
    dimensionLabels: "users",
    size: "medium",
  },
  {
    id: "cost-by-api-key",
    name: "Cost by gateway key",
    description: `Top ${BREAKDOWN_ROW_LIMIT} gateway keys by cost`,
    view: "observations",
    dimensions: [{ field: "aiGatewayKeyId" }],
    metrics: [{ measure: "totalCost", agg: "sum" }],
    filters: [],
    chartType: "HORIZONTAL_BAR",
    chartConfig: { type: "HORIZONTAL_BAR", row_limit: BREAKDOWN_ROW_LIMIT },
    dimensionLabels: "apiKeys",
    size: "medium",
  },
  {
    id: "cost-by-model",
    name: "Cost by model",
    description: `Top ${BREAKDOWN_ROW_LIMIT} models by cost`,
    view: "observations",
    dimensions: [{ field: "providedModelName" }],
    metrics: [{ measure: "totalCost", agg: "sum" }],
    filters: [],
    chartType: "HORIZONTAL_BAR",
    chartConfig: { type: "HORIZONTAL_BAR", row_limit: BREAKDOWN_ROW_LIMIT },
    size: "medium",
  },
];

/** Counts observations with missing cost by model for the coverage warning. */
export const GATEWAY_UNPRICED_USAGE_QUERY: GatewayAnalyticsWidget = {
  id: "unpriced-usage",
  name: "Unpriced usage",
  description: "Requests and tokens without recorded cost",
  view: "observations",
  dimensions: [{ field: "providedModelName" }],
  metrics: [
    { measure: "count", agg: "count" },
    { measure: "totalTokens", agg: "sum" },
  ],
  filters: [
    { column: "hasUnpricedUsage", type: "boolean", operator: "=", value: true },
  ],
  chartType: "HORIZONTAL_BAR",
  chartConfig: { type: "HORIZONTAL_BAR", row_limit: 1000 },
  size: "full",
};

/** Whether any gateway usage exists, to tell a first visit from keys that were deleted. */
export const GATEWAY_USAGE_EXISTS_QUERY: GatewayAnalyticsWidget = {
  id: "usage-exists",
  name: "Usage exists",
  description: "Requests recorded by the gateway",
  view: "observations",
  dimensions: [],
  metrics: [{ measure: "count", agg: "count" }],
  filters: [],
  chartType: "NUMBER",
  chartConfig: { type: "NUMBER" },
  size: "small",
};
