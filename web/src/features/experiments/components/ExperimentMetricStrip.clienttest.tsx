import { fireEvent, render, screen } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { ExperimentMetricStrip } from "./ExperimentMetricStrip";
import { type MetricOption } from "@/src/features/experiments/types/charts";

const METRIC_OPTIONS: MetricOption[] = [
  {
    id: "obs-score-numeric:quality",
    label: "quality",
    group: "Scores",
    level: "obs",
    valueKind: "numeric",
  },
];

describe("ExperimentMetricStrip", () => {
  beforeAll(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("switches chart type through design-system radio menu items", () => {
    const onChartTypeChange = vi.fn();

    render(
      <ExperimentMetricStrip
        projectId="p1"
        experiments={[]}
        fromTimestamp={new Date("2026-12-01T00:00:00Z")}
        toTimestamp={new Date("2026-12-10T00:00:00Z")}
        availableMetricOptions={METRIC_OPTIONS}
        slot={{
          id: "initial",
          metricId: "obs-score-numeric:quality",
          chartType: "line",
        }}
        onMetricChange={vi.fn()}
        onChartTypeChange={onChartTypeChange}
        onRemove={vi.fn()}
        canRemove
      />,
      { wrapper: LayerProvider },
    );

    fireEvent.click(screen.getByRole("button", { name: "Chart type" }));

    const lineItem = screen.getByRole("menuitemradio", { name: "Line" });
    const barItem = screen.getByRole("menuitemradio", { name: "Bar" });
    expect(lineItem).toHaveAttribute("aria-checked", "true");
    expect(barItem).toHaveAttribute("aria-checked", "false");

    fireEvent.click(lineItem);
    expect(onChartTypeChange).not.toHaveBeenCalled();

    fireEvent.click(barItem);
    expect(onChartTypeChange).toHaveBeenCalledTimes(1);
    expect(onChartTypeChange).toHaveBeenCalledWith("bar");
  });
});
