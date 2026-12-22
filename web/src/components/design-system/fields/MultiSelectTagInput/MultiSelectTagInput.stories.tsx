import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../../../.storybook/preview";
import { MultiSelectTagInput } from "./MultiSelectTagInput";

const options = [
  { value: "option-1", label: "Option 1" },
  { value: "option-2", label: "Option 2" },
  { value: "option-3", label: "Option 3" },
  { value: "option-4", label: "Option 4" },
];

const manyOptions = Array.from({ length: 20 }, (_, index) => ({
  value: `option-${index + 1}`,
  label: `Option ${index + 1}`,
}));

const meta = preview.meta({
  component: MultiSelectTagInput,
});

export const Default = meta.story({
  args: {
    value: options.slice(0, 3).map((option) => option.value),
    options,
    onValueChange: fn(),
    placeholder: "Select options",
    searchPlaceholder: "Search options...",
    emptyMessage: "No options found.",
    selectAllLabel: "Select All",
  },
  render: (args) => {
    const [value, setValue] = useState(args.value);

    return (
      <MultiSelectTagInput
        {...args}
        value={value}
        onValueChange={(newValue) => {
          setValue(newValue);
          args.onValueChange(newValue);
        }}
      />
    );
  },
});

export const ConstrainedWidth = meta.story({
  args: {
    value: options.slice(0, 3).map((option) => option.value),
    options,
    onValueChange: fn(),
    placeholder: "Select options",
    searchPlaceholder: "Search options...",
    emptyMessage: "No options found.",
    selectAllLabel: "Select All",
  },
  render: (args) => {
    const [value, setValue] = useState(args.value);

    return (
      <div className="w-96">
        <MultiSelectTagInput
          {...args}
          value={value}
          onValueChange={(newValue) => {
            setValue(newValue);
            args.onValueChange(newValue);
          }}
        />
      </div>
    );
  },
});

export const WithoutSelection = meta.story({
  args: {
    value: [],
    options,
    onValueChange: fn(),
    placeholder: "Select options",
    searchPlaceholder: "Search options...",
    emptyMessage: "No options found.",
  },
  render: (args) => (
    <div className="w-72">
      <MultiSelectTagInput {...args} />
    </div>
  ),
});

export const Disabled = meta.story({
  args: {
    value: options.slice(0, 2).map((option) => option.value),
    options,
    onValueChange: fn(),
    placeholder: "Select options",
    searchPlaceholder: "Search options...",
    emptyMessage: "No options found.",
    disabled: true,
  },
  render: (args) => (
    <div className="w-72">
      <MultiSelectTagInput {...args} />
    </div>
  ),
});

export const Empty = meta.story({
  args: {
    value: [],
    options: [],
    onValueChange: fn(),
    placeholder: "Select options",
    searchPlaceholder: "Search options...",
    emptyMessage: "No options found.",
  },
});

export const ManySelected = meta.story({
  args: {
    value: manyOptions.map((option) => option.value),
    options: manyOptions,
    onValueChange: fn(),
    placeholder: "Select options",
    searchPlaceholder: "Search options...",
    emptyMessage: "No options found.",
    selectAllLabel: "Select All",
  },
  render: (args) => (
    <div className="w-96">
      <MultiSelectTagInput {...args} />
    </div>
  ),
});

export const MultipleSelected = meta.story({
  args: {
    value: ["option-1", "option-3"],
    options,
    onValueChange: fn(),
    placeholder: "Select options",
    searchPlaceholder: "Search options...",
    emptyMessage: "No options found.",
    selectAllLabel: "Select All",
  },
  render: (args) => {
    const [value, setValue] = useState(args.value);

    return (
      <div className="w-[640px] max-w-full">
        <MultiSelectTagInput
          {...args}
          value={value}
          onValueChange={(newValue) => {
            setValue(newValue);
            args.onValueChange(newValue);
          }}
        />
      </div>
    );
  },
});

export const SecondaryLabels = meta.story({
  args: {
    value: ["legacy-rating", "quality"],
    options: [
      {
        value: "legacy-rating",
        label: "Legacy rating",
        secondaryLabel: "Archived",
        showSecondaryLabelInTag: true,
        disabled: true,
      },
      { value: "quality", label: "Quality", secondaryLabel: "(current)" },
      { value: "accuracy", label: "Accuracy" },
    ],
    onValueChange: fn(),
    placeholder: "Choose scores",
    searchPlaceholder: "Search scores...",
    emptyMessage: "No scores found.",
  },
  render: (args) => {
    const [value, setValue] = useState(args.value);

    return (
      <div className="w-[640px] max-w-full">
        <MultiSelectTagInput
          {...args}
          value={value}
          onValueChange={(newValue) => {
            setValue(newValue);
            args.onValueChange(newValue);
          }}
        />
      </div>
    );
  },
});

export const WithLabelPrefix = meta.story({
  args: {
    value: ["option-1", "option-2"],
    options,
    onValueChange: fn(),
    prefix: { label: "Env", appearance: "inline" },
    sizing: "compact",
    placeholder: "All options",
    searchPlaceholder: "Search options...",
    emptyMessage: "No options found.",
  },
});

export const TestRemovesTag = meta.story({
  name: "(Test) Removes Tag",
  args: {
    value: ["option-1", "option-2"],
    options,
    onValueChange: fn(),
    placeholder: "Select options",
    searchPlaceholder: "Search options...",
    emptyMessage: "No options found.",
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(
      canvas.getByRole("button", { name: "Remove Option 1" }),
    );
    await expect(args.onValueChange).toHaveBeenCalledWith(["option-2"]);
  },
});

export const TestSelectsOption = meta.story({
  name: "(Test) Selects Option",
  args: {
    value: ["option-1"],
    options,
    onValueChange: fn(),
    placeholder: "Select options",
    searchPlaceholder: "Search options...",
    emptyMessage: "No options found.",
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    canvas.getByRole("combobox").focus();
    await userEvent.keyboard("{Enter}");
    await userEvent.click(body.getByRole("option", { name: "Option 2" }));
    await expect(args.onValueChange).toHaveBeenCalledWith([
      "option-1",
      "option-2",
    ]);
  },
});

export const TestOverflowBadgePlacement = meta.story({
  name: "(Test) Keeps Overflow Badge Adjacent",
  args: {
    value: manyOptions.map((option) => option.value),
    options: manyOptions,
    onValueChange: fn(),
    placeholder: "Select options",
    searchPlaceholder: "Search options...",
    emptyMessage: "No options found.",
  },
  render: (args) => (
    <div className="w-96">
      <MultiSelectTagInput {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await waitFor(() => {
      const overflowBadge = canvasElement.querySelector<HTMLElement>(
        "[data-overflow-count]",
      );
      const visibleTags = [
        ...canvasElement.querySelectorAll<HTMLElement>("[data-value]"),
      ].filter((tag) => !tag.closest("[aria-hidden]"));
      const lastVisibleTag = visibleTags.at(-1);
      const layout = canvasElement.querySelector<HTMLElement>(
        "[data-tag-input-layout]",
      );
      const clearButton = within(canvasElement).getByRole("button", {
        name: "Clear selection",
      });

      expect(overflowBadge).not.toBeNull();
      expect(lastVisibleTag).toBeDefined();
      expect(layout).not.toBeNull();

      if (!overflowBadge || !lastVisibleTag || !layout) return;

      expect(Number(overflowBadge.dataset.overflowCount)).toBe(
        manyOptions.length - visibleTags.length,
      );
      const gap =
        overflowBadge.getBoundingClientRect().left -
        lastVisibleTag.getBoundingClientRect().right;
      const layoutStyles = getComputedStyle(layout);
      const expectedTagGap = Number.parseFloat(layoutStyles.columnGap);
      expect(Math.abs(gap - expectedTagGap)).toBeLessThanOrEqual(0.5);
      const clearBox = clearButton.getBoundingClientRect();
      const layoutBox = layout.getBoundingClientRect();
      expect(clearBox.left).toBeGreaterThanOrEqual(
        lastVisibleTag.getBoundingClientRect().right - 1,
      );
      expect(
        Math.abs(
          (clearBox.top + clearBox.bottom) / 2 -
            (layoutBox.top + layoutBox.bottom) / 2,
        ),
      ).toBeLessThanOrEqual(1);
    });
  },
});

export const TestKeepsDisabledTagsWhenClearing = meta.story({
  name: "(Test) Keeps Disabled Tags When Clearing",
  args: {
    value: ["option-1", "option-2", "option-3"],
    options: options.map((option) => ({
      ...option,
      disabled: option.value === "option-1",
    })),
    onValueChange: fn(),
    placeholder: "Select options",
    searchPlaceholder: "Search options...",
    emptyMessage: "No options found.",
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: "Remove Option 1" }),
    ).toBeDisabled();
    await userEvent.click(
      canvas.getByRole("button", { name: "Clear selection" }),
    );
    await expect(args.onValueChange).toHaveBeenCalledWith(["option-1"]);
  },
});
