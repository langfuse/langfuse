import { FilterInput } from "@/src/components/design-system/fields/FilterInput/FilterInput";
import { type ComponentProps } from "react";
import { type FilterBuilderColumn } from "@/src/components/design-system/ControlledFilterBuilderEditor/ControlledFilterBuilderEditor";
import { useFilterBuilderAnalytics } from "@/src/features/filters/hooks/useFilterBuilderAnalytics";
import { useToolbarAiFilterGeneration } from "@/src/features/filters/hooks/useToolbarAiFilterGeneration";
import { getFilterSummaryTokens } from "./FilterSummary";

type ToolbarColumn = FilterBuilderColumn & {
  alert?: FilterBuilderColumn["notice"];
};

export function ToolbarFilterBuilder({
  columns,
  tableName,
  isV4,
  filterWithAI,
  ...props
}: Pick<ComponentProps<typeof FilterInput>, "value" | "onChange"> & {
  columns: ToolbarColumn[];
  tableName: string;
  isV4: boolean;
  filterWithAI?: boolean;
}) {
  const onAnalyticsEvent = useFilterBuilderAnalytics(tableName, isV4);
  const aiFilterGeneration = useToolbarAiFilterGeneration(filterWithAI);

  return (
    <FilterInput
      {...props}
      columns={columns.map(({ alert, ...column }) => ({
        ...column,
        notice: alert ?? column.notice,
      }))}
      onAnalyticsEvent={onAnalyticsEvent}
      aiFilterGeneration={aiFilterGeneration}
      summary={getFilterSummaryTokens(props.value)}
      responsiveSummary
    />
  );
}
