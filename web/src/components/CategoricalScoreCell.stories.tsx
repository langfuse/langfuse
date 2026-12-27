import { expect, userEvent, waitFor, within } from "storybook/test";
import preview from "../../.storybook/preview";
import { CategoricalScoreCell } from "./CategoricalScoreCell";

const meta = preview.meta({
  component: CategoricalScoreCell,
});

const twoValueCounts = [
  { value: "false", count: 20 },
  { value: "true", count: 30 },
];

const threeValueCounts = [
  { value: "fail", count: 20 },
  { value: "pass", count: 20 },
  { value: "review", count: 10 },
];

export const Compact = meta.story({
  args: {
    valueCounts: twoValueCounts,
    isCompact: true,
  },
  render: (args) => (
    <div className="w-36 border px-2 py-1 text-xs">
      <CategoricalScoreCell {...args} />
    </div>
  ),
});

export const Stacked = meta.story({
  args: {
    valueCounts: twoValueCounts,
    isCompact: false,
  },
  render: (args) => (
    <div className="w-36 border px-2 py-1 text-xs">
      <CategoricalScoreCell {...args} />
    </div>
  ),
});

export const TestCompactTruncatesAndShowsHoverBreakdown = meta.story({
  name: "(Test) Compact stays single-line with hover breakdown; taller stacks vertically",
  args: {
    valueCounts: twoValueCounts,
    isCompact: true,
  },
  render: () => (
    <div className="flex flex-col gap-4 text-xs">
      <div data-testid="compact-two" className="w-28 border px-2 py-1">
        <CategoricalScoreCell valueCounts={twoValueCounts} isCompact />
      </div>
      <div data-testid="compact-three" className="w-28 border px-2 py-1">
        <CategoricalScoreCell valueCounts={threeValueCounts} isCompact />
      </div>
      <div data-testid="stacked-two" className="w-36 border px-2 py-1">
        <CategoricalScoreCell valueCounts={twoValueCounts} isCompact={false} />
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    await canvasElement.ownerDocument.fonts.ready;
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    // Compact cell stays on a single line and truncates cleanly inside narrow width.
    const compactTwo = within(canvas.getByTestId("compact-two")).getByText(
      "false: 20 · true: 30",
    );
    await expect(compactTwo.getBoundingClientRect().height).toBeLessThan(24);
    await expect(compactTwo.scrollWidth).toBeGreaterThan(
      compactTwo.clientWidth,
    );

    // Hovering compact cell opens HoverCard with the full stacked breakdown.
    await userEvent.hover(compactTwo);
    await waitFor(async () => {
      await expect(body.getByText("false:")).toBeVisible();
      await expect(body.getByText("true:")).toBeVisible();
    });
    await userEvent.unhover(compactTwo);

    // Taller row stacks the two entries vertically on distinct lines.
    const stackedBox = within(canvas.getByTestId("stacked-two"));
    const firstLine = stackedBox.getByText("false: 20").getBoundingClientRect();
    const secondLine = stackedBox.getByText("true: 30").getBoundingClientRect();
    await expect(secondLine.top).toBeGreaterThan(firstLine.top);
  },
});
