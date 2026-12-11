import { type ComponentProps } from "react";
import { X } from "@langfuse/icons";
import {
  DropdownMenu,
  type DropdownMenuItemDefinition,
} from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import {
  SCORE_LEVEL_COLORS,
  SCORE_LEVEL_DESCRIPTIONS,
  SCORE_LEVEL_LABELS,
} from "@/src/components/ScoreTag";
import { MetricStripTrigger } from "@/src/components/metric-strip/MetricStripTrigger";
import { SCORE_LEVEL_TAGS } from "@/src/features/experiments/constants/charts";
import { type ExperimentChartSlot } from "@/src/features/experiments/hooks/useExperimentCharts";
import { type MetricOption } from "@/src/features/experiments/types/charts";

const CHART_TYPE_LABELS: Record<ExperimentChartSlot["chartType"], string> = {
  line: "Line",
  bar: "Bar",
};

const METRIC_GROUPS = ["Scores", "Base Metrics"] as const;

type MetricSelectOptions = ComponentProps<
  typeof SelectInput<string>
>["options"];

function buildMetricSelectOptions({
  availableMetricOptions,
  selectedOption,
  metricId,
  fallbackLabel,
  showLevels,
}: {
  availableMetricOptions: MetricOption[];
  selectedOption: MetricOption | undefined;
  metricId: string;
  fallbackLabel: string;
  showLevels: boolean;
}): MetricSelectOptions {
  const options: MetricSelectOptions[number][] = [];

  if (!selectedOption) {
    options.push({
      value: metricId,
      label: `${fallbackLabel} (unavailable)`,
      disabled: true,
      disabledReason: "This metric is unavailable for the current experiments.",
    });
  }

  for (const group of METRIC_GROUPS) {
    const groupOptions = availableMetricOptions
      .filter((option) => option.group === group)
      .map((option) => {
        const tagLevel =
          showLevels && option.level
            ? SCORE_LEVEL_TAGS[option.level]
            : undefined;
        return {
          value: option.id,
          label: option.label,
          ...(tagLevel
            ? {
                badges: [
                  {
                    text: SCORE_LEVEL_LABELS[tagLevel].toLowerCase(),
                    title: SCORE_LEVEL_DESCRIPTIONS[tagLevel],
                    color: SCORE_LEVEL_COLORS[tagLevel],
                  },
                ],
              }
            : {}),
        };
      });

    if (groupOptions.length > 0) {
      options.push({
        type: "group",
        id: group,
        label: group,
        options: groupOptions,
      });
    }
  }

  return options;
}

export type ExperimentMetricStripHeaderProps = {
  availableMetricOptions: MetricOption[];
  selectedOption: MetricOption | undefined;
  metricId: string;
  label: string;
  chartType: ExperimentChartSlot["chartType"];
  isCategorical: boolean;
  showLevels: boolean;
  canRemove: boolean;
  onMetricChange: (metricId: string) => void;
  onChartTypeChange: (chartType: ExperimentChartSlot["chartType"]) => void;
  onRemove: () => void;
};

export function ExperimentMetricStripHeader({
  availableMetricOptions,
  selectedOption,
  metricId,
  label,
  chartType,
  isCategorical,
  showLevels,
  canRemove,
  onMetricChange,
  onChartTypeChange,
  onRemove,
}: ExperimentMetricStripHeaderProps) {
  const metricSelectOptions = buildMetricSelectOptions({
    availableMetricOptions,
    selectedOption,
    metricId,
    fallbackLabel: label,
    showLevels,
  });

  const chartTypeItems: DropdownMenuItemDefinition[] = [
    {
      type: "radio",
      id: "line",
      title: CHART_TYPE_LABELS.line,
      checked: chartType === "line",
      onSelect: () => onChartTypeChange("line"),
    },
    {
      type: "radio",
      id: "bar",
      title: CHART_TYPE_LABELS.bar,
      checked: chartType === "bar",
      onSelect: () => onChartTypeChange("bar"),
    },
  ];

  return (
    <div className="flex min-h-9 min-w-0 items-center gap-1.5 py-1 pr-1 pl-2">
      <div className="ph-no-capture min-w-0 flex-1">
        <div className="w-fit max-w-full min-w-0">
          <SelectInput
            aria-label="Chart metric"
            placeholder="Select metric"
            size="sm"
            dropdownWidth="wide"
            shouldShowSelectedBadges={showLevels}
            noCapture
            value={metricId}
            options={metricSelectOptions}
            onValueChange={onMetricChange}
          />
        </div>
      </div>
      {!isCategorical && (
        <DropdownMenu
          ariaLabel="Chart type"
          placement="bottom-end"
          items={chartTypeItems}
        >
          {({ getTriggerProps }) => (
            <div className="flex shrink-0 items-center opacity-0 group-focus-within/chart:opacity-100 group-hover/chart:opacity-100 has-aria-expanded:opacity-100 pointer-coarse:opacity-100 [@media(hover:none)]:opacity-100">
              <MetricStripTrigger
                {...getTriggerProps()}
                ariaLabel="Chart type"
                label={CHART_TYPE_LABELS[chartType]}
                variant="aggregation"
              />
            </div>
          )}
        </DropdownMenu>
      )}
      {canRemove && (
        <div className="flex shrink-0 items-center opacity-0 group-focus-within/chart:opacity-100 group-hover/chart:opacity-100 pointer-coarse:opacity-100 [@media(hover:none)]:opacity-100">
          <IconButton
            icon={X}
            label={`Remove ${label} chart`}
            size="sm"
            onClick={onRemove}
          />
        </div>
      )}
    </div>
  );
}
