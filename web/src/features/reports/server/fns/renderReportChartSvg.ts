import { type MultiQueryTab } from "@langfuse/shared/dashboards";
import { renderReportChartSvg as renderSharedReportChartSvg } from "@langfuse/shared/reports/renderReportChartSvg";
import { type applyMultiQueryFormulas } from "@/src/features/dashboard-blocks/multi-query/multiQueryFormulas";
import { multiQueryFormatter } from "@/src/features/dashboard-blocks/multi-query/multiQueryPresentation";
import { toFullMetricString } from "@/src/features/widgets/chart-library/utils";

type MultiQueryChartResult = ReturnType<typeof applyMultiQueryFormulas>;

export function renderReportChartSvg({
  title,
  config,
  timeRange,
  result,
}: {
  title: string;
  config: MultiQueryTab;
  timeRange: { fromTimestamp: string; toTimestamp: string };
  result: MultiQueryChartResult;
}): string | null {
  return renderSharedReportChartSvg({
    title,
    config,
    timeRange,
    result,
    formatMetric: ({ value, unit, formulaOnly, style }) =>
      toFullMetricString(
        multiQueryFormatter(unit, formulaOnly)(value, { style }),
      ),
  });
}
