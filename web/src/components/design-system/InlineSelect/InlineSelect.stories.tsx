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
        label: "groundedness_score_v2",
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

export const TestLongLabelNeverTruncates = meta.story({
  name: "(Test) Long label never truncates and badges collapse when space is tight",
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
      <div className="flex flex-col gap-4">
        <div data-testid="unconstrained">
          <InlineSelect
            {...args}
            value={value}
            onValueChange={(next) => {
              setValue(next);
              args.onValueChange(next);
            }}
          />
        </div>
        <div data-testid="tight-space" className="w-56">
          <InlineSelect
            {...args}
            aria-label="Tight chart metric"
            value={value}
            onValueChange={(next) => {
              setValue(next);
              args.onValueChange(next);
            }}
          />
        </div>
      </div>
    );
  },
  play: async ({ args, canvasElement }) => {
    await canvasElement.ownerDocument.fonts.ready;
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    const trigger = canvas.getByRole("combobox", { name: "Chart metric" });
    await expect(getComputedStyle(trigger).borderTopWidth).toBe("0px");

    const label = within(trigger).getByText("groundedness_score_v2");
    await expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
    const visibleBadge = trigger.querySelector<HTMLElement>(
      "[data-overflow-visible-item='true']",
    );
    if (!visibleBadge) {
      throw new Error("Expected visible badge in unconstrained trigger");
    }
    await expect(within(visibleBadge).getByText("observation")).toBeVisible();

    const tightTrigger = canvas.getByRole("combobox", {
      name: "Tight chart metric",
    });
    const tightLabel = within(tightTrigger).getByText("groundedness_score_v2");
    await expect(tightLabel.scrollWidth).toBeLessThanOrEqual(
      tightLabel.clientWidth,
    );
    await waitFor(() =>
      expect(within(tightTrigger).getByText("+1")).toBeVisible(),
    );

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
    await waitFor(() => {
      const nextVisibleBadge = trigger.querySelector<HTMLElement>(
        "[data-overflow-visible-item='true']",
      );
      if (!nextVisibleBadge) {
        throw new Error("Expected visible experiment badge after selection");
      }
      return expect(
        within(nextVisibleBadge).getByText("experiment"),
      ).toBeVisible();
    });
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
