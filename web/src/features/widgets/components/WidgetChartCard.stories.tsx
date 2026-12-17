import { expect, fn, userEvent } from "storybook/test";
import preview from "../../../../.storybook/preview";
import { WidgetChartCard } from "./WidgetChartCard";

const meta = preview.meta({
  component: WidgetChartCard,
  args: {
    chartType: "AREA_TIME_SERIES" as const,
    title: "Widget chart",
    data: [
      {
        dimension: "Traces",
        metric: 12,
        time_dimension: "2026-11-01T00:00:00.000Z",
      },
      {
        dimension: "Traces",
        metric: 24,
        time_dimension: "2026-11-02T00:00:00.000Z",
      },
    ],
  },
  decorators: [
    (Story) => (
      <div className="h-96 w-full max-w-2xl">
        <Story />
      </div>
    ),
  ],
});

export const Area = meta.story({});

export const NumberAggregation = meta.story({
  name: "(Test) Number aggregation",
  args: {
    chartType: "NUMBER",
    metricFormatter: (value) => ({ main: `${value} requests` }),
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("36 requests")).toBeVisible();
  },
});

export const CategoricalRowLimit = meta.story({
  args: {
    chartType: "HORIZONTAL_BAR",
    rowLimit: 1,
    data: [
      { time_dimension: undefined, dimension: "api", metric: 12 },
      { time_dimension: undefined, dimension: "worker", metric: 7 },
    ],
  },
});

export const PivotTable = meta.story({
  name: "(Test) Pivot table",
  args: {
    chartType: "PIVOT_TABLE",
    data: [
      {
        dimension: "Model A",
        metric: 12,
        time_dimension: undefined,
      },
    ],
    chartConfig: {
      type: "PIVOT_TABLE",
      dimensions: ["dimension"],
      metrics: ["metric"],
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("table")).toBeVisible();
    await expect(canvas.getByText("Model A")).toBeVisible();
  },
});

export const LargeDataset = meta.story({
  name: "(Test) Large dataset",
  args: {
    chartType: "NUMBER",
    data: Array.from({ length: 2001 }, () => ({
      dimension: "Traces",
      metric: 1,
      time_dimension: undefined,
    })),
  },
  play: async ({ canvas }) => {
    await userEvent.click(
      canvas.getByRole("button", {
        name: "Render anyway",
      }),
    );
    await expect(canvas.getByTitle("2001")).toBeVisible();
  },
});

export const UnavailableWidgetRemoval = meta.story({
  name: "(Test) Unavailable widget removal",
  args: {
    title: "Widget unavailable",
    content: {
      type: "confirmation",
      title: "Widget not found",
      description: "This widget was deleted or is no longer available.",
      actionLabel: "Remove from dashboard",
      onConfirm: fn(),
    },
  },
  play: async ({ args, canvas }) => {
    const button = canvas.getByRole("button", {
      name: "Remove from dashboard",
    });
    await expect(button).toBeVisible();
    await userEvent.click(button);
    if (args.content?.type === "confirmation") {
      await expect(args.content.onConfirm).toHaveBeenCalledOnce();
    }
  },
});

export const LoadErrorRetry = meta.story({
  name: "(Test) Load error retry",
  args: {
    title: "Widget unavailable",
    content: {
      type: "error",
      title: "Couldn't load widget",
      message: "Please try again.",
      onRetry: fn(),
    },
  },
  play: async ({ args, canvas }) => {
    await expect(canvas.getByText("Couldn't load widget")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Retry" }));
    if (args.content?.type === "error") {
      await expect(args.content.onRetry).toHaveBeenCalledOnce();
    }
  },
});
