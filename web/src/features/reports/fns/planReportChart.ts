import { singleChart } from "@langfuse/shared/dashboards";
import { buildMultiQueryPlan } from "@/src/features/dashboard-blocks/multi-query/multiQueryModel";
import { type ReportBlock } from "../schema";

export function planReportChart({
  props: { config, timeRange },
}: Extract<ReportBlock, { schema: "chart@1" }>) {
  return buildMultiQueryPlan(singleChart(config), {
    dateRange: {
      from: new Date(timeRange.fromTimestamp),
      to: new Date(timeRange.toTimestamp),
    },
    filterState: [],
    readPath: "v4",
  });
}
