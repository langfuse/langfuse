import { env } from "@/src/env.mjs";
import type { McpFeatureModule } from "../tools";
import {
  getMetricsSchemaTool,
  handleGetMetricsSchema,
} from "./tools/getMetricsSchema";
import { queryMetricsTool, handleQueryMetrics } from "./tools/queryMetrics";

/** isMetricsFeatureEnabled reports whether this deployment offers queryMetrics and getMetricsSchema. */
export const isMetricsFeatureEnabled = (): boolean =>
  env.LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN === "true";

export const metricsFeature = {
  name: "metrics",
  toolset: "metrics",
  description:
    "Analyze project usage, quality, cost, and performance metrics from Langfuse data",
  tools: [
    {
      definition: queryMetricsTool,
      handler: handleQueryMetrics,
    },
    {
      definition: getMetricsSchemaTool,
      handler: handleGetMetricsSchema,
    },
  ],
  isEnabled: async () => isMetricsFeatureEnabled(),
} as const satisfies McpFeatureModule;
