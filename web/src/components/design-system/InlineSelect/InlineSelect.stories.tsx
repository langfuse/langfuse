import { type ComponentProps, useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import preview from "../../../../.storybook/preview";
import { InlineSelect } from "./InlineSelect";

const meta = preview.meta({
  component: InlineSelect,
});

const groupedOptions: ComponentProps<typeof InlineSelect<string>>["options"] = [
  {
    type: "group",
    id: "scores",
    label: "Scores",
    options: [
      {
        value: "long-score",
        label: "groundedness_factual_consistency_evaluation_v2",
        badges: [
          {
            text: "observation",
            color: "blue",
            title: "Observation-level score",
          },
        ],
      },
      {
        value: "run-score",
        label: "overall_run_pass_rate",
        badges: [
          {
            text: "experiment",
            color: "amber",
            title: "Experiment-level score",
          },
        ],
      },
      {
        value: "quality",
        label: "quality",
        badges: [
          {
            text: "observation",
            color: "blue",
            title: "Observation-level score",
          },
        ],
      },
    ],
  },
  {
    type: "group",
    id: "base",
    label: "Base Metrics",
    options: [
      { value: "cost", label: "Cost ($)" },
      { value: "latency", label: "Latency (ms)" },
    ],
  },
];

export const Default = meta.story({
  args: {
    "aria-label": "Chart metric",
    value: "quality",
    placeholder: "Select metric",
    dropdownWidth: "wide",
    shouldShowSelectedBadges: true,
    options: groupedOptions,
    onValueChange: fn(),
  },
  render: (args) => {
    const [value, setValue] = useState(args.value);
    return (
      <InlineSelect
        {...args}
        value={value}
        onValueChange={(next) => {
          setValue(next);
          args.onValueChange(next);
        }}
      />
    );
  },
});

export const WithLongLabel = meta.story({
  args: {
    "aria-label": "Chart metric",
    value: "long-score",
    placeholder: "Select metric",
    dropdownWidth: "wide",
    shouldShowSelectedBadges: true,
    options: groupedOptions,
    onValueChange: fn(),
  },
  render: (args) => {
    const [value, setValue] = useState(args.value);
    return (
      <div className="w-56">
        <InlineSelect
          {...args}
          value={value}
          onValueChange={(next) => {
            setValue(next);
            args.onValueChange(next);
          }}
        />
      </div>
    );
  },
});

export const Disabled = meta.story({
  args: {
    "aria-label": "Chart metric",
    value: "quality",
    placeholder: "Select metric",
    shouldShowSelectedBadges: true,
    disabled: true,
    options: groupedOptions,
    onValueChange: fn(),
  },
});

export const TestTruncatesLongLabelAndPreservesBadge = meta.story({
  name: "(Test) Truncates long label while keeping selected badge intact",
  args: {
    "aria-label": "Chart metric",
    value: "long-score",
    placeholder: "Select metric",
    dropdownWidth: "wide",
    shouldShowSelectedBadges: true,
    options: groupedOptions,
    onValueChange: fn(),
  },
  render: (args) => {
    const [value, setValue] = useState(args.value);
    return (
      <div className="w-56">
        <InlineSelect
          {...args}
          value={value}
          onValueChange={(next) => {
            setValue(next);
            args.onValueChange(next);
          }}
        />
      </div>
    );
  },
  play: async ({ args, canvasElement }) => {
    await canvasElement.ownerDocument.fonts.ready;
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("combobox", { name: "Chart metric" });

    await expect(getComputedStyle(trigger).borderTopWidth).toBe("0px");

    const label = within(trigger).getByText(
      "groundedness_factual_consistency_evaluation_v2",
    );
    const badge = within(trigger).getByText("observation");
    await expect(label.scrollWidth).toBeGreaterThan(label.clientWidth);
    await expect(badge.scrollWidth).toBeLessThanOrEqual(badge.clientWidth);

    await userEvent.click(trigger);
    await waitFor(() =>
      expect(body.getByRole("group", { name: "Scores" })).toBeVisible(),
    );
    await expect(
      body.getByRole("group", { name: "Base Metrics" }),
    ).toBeVisible();

    await userEvent.click(
      body.getByRole("option", { name: /overall_run_pass_rate/ }),
    );
    await expect(args.onValueChange).toHaveBeenCalledWith("run-score");
    await expect(within(trigger).getByText("experiment")).toBeVisible();
  },
});

export const TestKeyboardSelection = meta.story({
  name: "(Test) Keyboard navigation selects options and skips disabled items",
  args: {
    "aria-label": "Chart metric",
    value: "quality",
    placeholder: "Select metric",
    options: [
      { value: "quality", label: "quality" },
      {
        value: "unavailable",
        label: "unavailable",
        disabled: true,
        disabledReason: "Not recorded for these runs",
      },
      { value: "cost", label: "Cost ($)" },
    ],
    onValueChange: fn(),
  },
  render: (args) => {
    const [value, setValue] = useState(args.value);
    return (
      <InlineSelect
        {...args}
        value={value}
        onValueChange={(next) => {
          setValue(next);
          args.onValueChange(next);
        }}
      />
    );
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("combobox", { name: "Chart metric" });

    await userEvent.click(trigger);
    await userEvent.keyboard("{ArrowDown}");
    await expect(body.getByRole("option", { name: "Cost ($)" })).toHaveFocus();

    await userEvent.keyboard("{Enter}");
    await expect(args.onValueChange).toHaveBeenCalledWith("cost");
    await expect(trigger).toHaveTextContent("Cost ($)");
  },
});
