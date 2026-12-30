import { useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import preview from "../../../../.storybook/preview";
import { type MetricOption } from "@/src/features/experiments/types/charts";
import { ExperimentMetricStripHeader } from "./ExperimentMetricStripHeader";

const meta = preview.meta({
  component: ExperimentMetricStripHeader,
});

const metricOptions: MetricOption[] = [
  {
    id: "obs-score-numeric:groundedness_score_v2",
    label: "groundedness_score_v2",
    group: "Scores",
    level: "obs",
    valueKind: "numeric",
  },
  {
    id: "experiment-score-numeric:overall_run_pass_rate",
    label: "overall_run_pass_rate",
    group: "Scores",
    level: "experiment",
    valueKind: "numeric",
  },
  {
    id: "base:cost",
    label: "Cost ($)",
    group: "Base Metrics",
  },
];

export const Default = meta.story({
  args: {
    availableMetricOptions: metricOptions,
    selectedOption: metricOptions[0],
    metricId: metricOptions[0].id,
    label: metricOptions[0].label,
    chartType: "line",
    isCategorical: false,
    showLevels: true,
    canRemove: true,
    onMetricChange: fn(),
    onChartTypeChange: fn(),
    onRemove: fn(),
  },
  render: (args) => {
    const [metricId, setMetricId] = useState(args.metricId);
    const [chartType, setChartType] = useState(args.chartType);
    const selectedOption = args.availableMetricOptions.find(
      (option) => option.id === metricId,
    );

    return (
      <div className="group/chart w-96 border">
        <ExperimentMetricStripHeader
          {...args}
          metricId={metricId}
          selectedOption={selectedOption}
          label={selectedOption?.label ?? args.label}
          chartType={chartType}
          onMetricChange={(next) => {
            setMetricId(next);
            args.onMetricChange(next);
          }}
          onChartTypeChange={(next) => {
            setChartType(next);
            args.onChartTypeChange(next);
          }}
        />
      </div>
    );
  },
});

export const TestSwitchesChartTypeViaRadioMenu = meta.story({
  name: "(Test) Switches chart type through design-system radio menu items",
  args: {
    availableMetricOptions: metricOptions,
    selectedOption: metricOptions[0],
    metricId: metricOptions[0].id,
    label: metricOptions[0].label,
    chartType: "line",
    isCategorical: false,
    showLevels: true,
    canRemove: true,
    onMetricChange: fn(),
    onChartTypeChange: fn(),
    onRemove: fn(),
  },
  render: (args) => (
    <div className="group/chart w-96 border">
      <ExperimentMetricStripHeader {...args} />
    </div>
  ),
  play: async ({ args, canvasElement }) => {
    await canvasElement.ownerDocument.fonts.ready;
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    const metricTrigger = canvas.getByRole("combobox", {
      name: "Chart metric",
    });
    const label = within(metricTrigger).getByText("groundedness_score_v2");
    const visibleBadge = metricTrigger.querySelector<HTMLElement>(
      "[data-overflow-visible-item='true']",
    );
    if (!visibleBadge) {
      throw new Error("Expected visible observation badge in header trigger");
    }
    const badge = within(visibleBadge).getByText("observation");
    await expect(getComputedStyle(metricTrigger).borderTopWidth).toBe("0px");
    await expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
    await expect(badge.scrollWidth).toBeLessThanOrEqual(badge.clientWidth);

    const chartTypeButton = canvas.getByRole("button", { name: "Chart type" });
    const scoreChevron = [
      ...canvasElement.querySelectorAll<SVGSVGElement>(
        "[data-select-indicator='caret'] svg",
      ),
    ].find((svg) => !svg.closest("[inert]"));
    const chartTypeChevron = chartTypeButton.querySelector("svg");
    if (!scoreChevron || !chartTypeChevron) {
      throw new Error("Expected both header dropdown chevrons to render");
    }
    const scoreRect = scoreChevron.getBoundingClientRect();
    const chartTypeRect = chartTypeChevron.getBoundingClientRect();
    const scoreCenterY = (scoreRect.top + scoreRect.bottom) / 2;
    const chartTypeCenterY = (chartTypeRect.top + chartTypeRect.bottom) / 2;
    await expect(Math.abs(scoreCenterY - chartTypeCenterY)).toBeLessThanOrEqual(
      0.5,
    );

    await userEvent.click(chartTypeButton);

    const lineItem = await body.findByRole("menuitemradio", { name: "Line" });
    const barItem = body.getByRole("menuitemradio", { name: "Bar" });
    await expect(lineItem).toHaveAttribute("aria-checked", "true");
    await expect(barItem).toHaveAttribute("aria-checked", "false");

    await userEvent.click(lineItem);
    await expect(args.onChartTypeChange).not.toHaveBeenCalled();

    await userEvent.click(barItem);
    await expect(args.onChartTypeChange).toHaveBeenCalledOnce();
    await expect(args.onChartTypeChange).toHaveBeenCalledWith("bar");
  },
});
