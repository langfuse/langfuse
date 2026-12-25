import { useMemo } from "react";
import { WidgetContent } from "@/src/features/widgets/components/InlineWidget";
import { type QueryType } from "@langfuse/shared/query";
import { type MetricOption } from "@/src/features/experiments/types/charts";
import { buildWidgetConfigFromId } from "@/src/features/experiments/utils/charts";
import { MetricStripMessage } from "@/src/components/metric-strip/MetricStripMessage";
import { type ExperimentChartSlot } from "@/src/features/experiments/hooks/useExperimentCharts";
import { ExperimentMetricStripHeader } from "./ExperimentMetricStripHeader";

const EMPTY_PLOT = (
  <MetricStripMessage message="No values for these experiments" />
);

export function ExperimentMetricStrip({
  projectId,
  experiments,
  fromTimestamp,
  toTimestamp,
  availableMetricOptions,
  slot,
  onMetricChange,
  onChartTypeChange,
  onRemove,
  canRemove,
}: {
  projectId: string;
  experiments: Array<{ id: string; name: string; startTime: Date }>;
  fromTimestamp: Date;
  toTimestamp: Date;
  availableMetricOptions: MetricOption[];
  slot: ExperimentChartSlot & { metricId: string };
  onMetricChange: (metricId: string) => void;
  onChartTypeChange: (chartType: "line" | "bar") => void;
  onRemove: () => void;
  canRemove: boolean;
}) {
  const orderedExperiments = useMemo(
    () =>
      [...experiments].sort(
        (a, b) => a.startTime.getTime() - b.startTime.getTime(),
      ),
    [experiments],
  );
  const selectedOption = availableMetricOptions.find(
    (option) => option.id === slot.metricId,
  );
  const widgetConfig = useMemo(
    () => buildWidgetConfigFromId(slot.metricId),
    [slot.metricId],
  );
  const label =
    selectedOption?.label ??
    slot.metricId.substring(slot.metricId.indexOf(":") + 1);
  const isCategorical =
    selectedOption?.valueKind === "categorical" ||
    slot.metricId.includes("-score-categorical:");
  const showLevels =
    new Set(
      availableMetricOptions.flatMap((option) =>
        option.level ? [option.level] : [],
      ),
    ).size > 1;
  const chartType = (() => {
    if (isCategorical) return "BAR_TIME_SERIES" as const;
    return slot.chartType === "bar"
      ? ("VERTICAL_BAR" as const)
      : ("LINE_TIME_SERIES" as const);
  })();
  const entityDimensionLabelMap = useMemo(
    () =>
      Object.fromEntries(
        orderedExperiments.map((experiment) => [
          experiment.id,
          experiment.name,
        ]),
      ),
    [orderedExperiments],
  );
  const query = useMemo((): QueryType | null => {
    if (!widgetConfig) return null;
    return {
      view: widgetConfig.view,
      dimensions: [...widgetConfig.dimensions],
      orderBy: null,
      timeDimension: widgetConfig.timeDimension,
      entityDimension: widgetConfig.entityDimension,
      metrics: widgetConfig.metrics.map((metric) => ({
        measure: metric.measure,
        aggregation: metric.agg,
      })),
      filters: [
        ...widgetConfig.filters,
        ...(widgetConfig.entityDimension.field === "experimentName"
          ? [
              {
                column: "experimentName",
                operator: "any of" as const,
                type: "stringOptions" as const,
                value: orderedExperiments.map((experiment) => experiment.name),
              },
            ]
          : []),
        {
          column:
            widgetConfig.entityDimension.field === "datasetRunId"
              ? "datasetRunId"
              : "experimentId",
          operator: "any of",
          type: "stringOptions",
          value: orderedExperiments.map((experiment) => experiment.id),
        },
      ],
      fromTimestamp: fromTimestamp.toISOString(),
      toTimestamp: toTimestamp.toISOString(),
    };
  }, [widgetConfig, orderedExperiments, fromTimestamp, toTimestamp]);

  return (
    <section
      className="group/chart flex h-full min-h-[130px] min-w-0 flex-col"
      aria-label={`Chart: ${label}`}
    >
      <ExperimentMetricStripHeader
        availableMetricOptions={availableMetricOptions}
        selectedOption={selectedOption}
        metricId={slot.metricId}
        label={label}
        chartType={slot.chartType}
        isCategorical={isCategorical}
        showLevels={showLevels}
        canRemove={canRemove}
        onMetricChange={onMetricChange}
        onChartTypeChange={onChartTypeChange}
        onRemove={onRemove}
      />
      <div className="flex min-h-0 flex-1 flex-col pr-2 pl-4">
        {selectedOption && query && widgetConfig && experiments.length > 0 ? (
          <WidgetContent
            projectId={projectId}
            query={query}
            version={widgetConfig.minVersion}
            chartType={chartType}
            chartConfig={
              chartType === "LINE_TIME_SERIES"
                ? { type: chartType, show_data_point_dots: true }
                : { type: chartType }
            }
            metrics={[...widgetConfig.metrics]}
            dimensions={[...widgetConfig.dimensions]}
            view={widgetConfig.view}
            schedulerId={`experiments-chart-${slot.id}`}
            entityDimensionLabelMap={entityDimensionLabelMap}
            emptyState={EMPTY_PLOT}
            legendPosition="none"
            colorBarsByCategory={chartType === "VERTICAL_BAR"}
            zeroBaseline={chartType !== "LINE_TIME_SERIES"}
          />
        ) : (
          <MetricStripMessage
            message={
              experiments.length === 0
                ? "No experiments in view"
                : "No values for these experiments"
            }
          />
        )}
      </div>
    </section>
  );
}
