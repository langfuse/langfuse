import { singleChart } from "@langfuse/shared/dashboards";
import { buildMultiQueryPlan } from "@/src/features/dashboard-blocks/multi-query/multiQueryModel";
import { type NotebookBlock } from "../schema";

export function planNotebookChart({
  props: { config, timeRange },
}: Extract<NotebookBlock, { schema: "chart@1" }>) {
  return buildMultiQueryPlan(singleChart(config), {
    dateRange: {
      from: new Date(timeRange.fromTimestamp),
      to: new Date(timeRange.toTimestamp),
    },
    filterState: [],
    readPath: "v4",
  });
}
