import { FilterInput } from "@/src/features/filters/components/FilterInput/FilterInput";
import { FilterIcon } from "@langfuse/icons";
import { useState, type ComponentProps } from "react";
import { type FilterState } from "@langfuse/shared";
import { expect, fn, userEvent, within } from "storybook/test";
import preview from "@/.storybook/preview";
import { FilterBuilderDropdown } from "./FilterBuilderDropdown";

const meta = preview.meta({
  args: { onAnalyticsEvent: fn() },
  render: function Render({
    initialValue,
    deferApply,
  }: {
    initialValue?: FilterState;
    deferApply?: boolean;
    onAnalyticsEvent: NonNullable<
      ComponentProps<typeof FilterBuilderDropdown>["onAnalyticsEvent"]
    >;
  }) {
    const [value, setValue] = useState(initialValue ?? []);

    return (
      <FilterBuilderDropdown
        value={value}
        onChange={(next) => {
          if (deferApply) {
            setTimeout(() => setValue(next), 500);
          } else {
            setValue(next);
          }
        }}
        columns={[
          {
            id: "tokens",
            name: "Tokens",
            type: "number",
            internal: "tokens",
            min: 0,
            step: 1,
          },
          {
            id: "start",
            name: "Start time",
            type: "datetime",
            internal: "start",
          },
          { id: "root", name: "Is root", type: "boolean", internal: "root" },
          {
            id: "position",
            name: "Position in trace",
            type: "positionInTrace",
            internal: "position",
          },
          {
            id: "metadata",
            name: "Metadata",
            type: "stringObject",
            internal: "metadata",
          },
          {
            id: "environment",
            name: "Environment",
            type: "stringOptions",
            internal: "environment",
            options: [
              { value: "prod", displayValue: "Production" },
              { value: "staging" },
            ],
          },
          {
            id: "tags",
            name: "Tags",
            type: "arrayOptions",
            internal: "tags",
            allowCustomValues: true,
            options: [
              { value: "chat" },
              { value: "evaluation" },
              { value: "testing" },
            ],
          },
          {
            id: "custom-score",
            name: "Custom score",
            type: "numberObject",
            internal: "custom-score",
          },
          {
            id: "numeric",
            name: "Scores (numeric)",
            type: "numberObject",
            internal: "numeric",
            keyOptions: ["Latency", "Accuracy"],
          },
          {
            id: "categorical",
            name: "Scores (categorical)",
            type: "categoryOptions",
            internal: "categorical",
            options: [
              { label: "Quality", values: ["Good", "Poor"] },
              { label: "Tone", values: ["Formal", "Casual"] },
            ],
          },
          {
            id: "boolean",
            name: "Scores (boolean)",
            type: "booleanObject",
            internal: "boolean",
            keyOptions: ["Passed"],
          },
          {
            id: "name",
            name: "Name",
            type: "string",
            internal: "internalValue",
          },
        ]}
      >
        {({ getTriggerProps }) => {
          const count = value.length;
          const label = "Filter runs";
          return (
            <button
              {...getTriggerProps()}
              type="button"
              aria-label={count > 0 ? `${label} (${count} applied)` : label}
              className="hover:bg-accent focus-visible:ring-ring relative grid size-8 cursor-pointer place-items-center rounded-sm focus-visible:ring-2"
            >
              <FilterIcon size="base" color="default" />
              {count > 0 && (
                <span
                  aria-hidden="true"
                  className="bg-input absolute top-0 -right-1 rounded-sm px-1 text-xs"
                >
                  {count}
                </span>
              )}
            </button>
          );
        }}
      </FilterBuilderDropdown>
    );
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: /^Filter runs/ }),
    );
  },
});

export const IconTrigger = meta.story({ args: { initialValue: [] } });

export const ObservationFilters = meta.story({
  args: {
    initialValue: [
      { column: "Tokens", type: "number", operator: ">=", value: 100 },
      {
        column: "Start time",
        type: "datetime",
        operator: ">=",
        value: new Date("2026-11-25T12:00:00Z"),
      },
      { column: "Is root", type: "boolean", operator: "=", value: true },
      {
        column: "Position in trace",
        type: "positionInTrace",
        operator: "=",
        key: "nthFromStart",
        value: 2,
      },
      {
        column: "Tags",
        type: "arrayOptions",
        operator: "any of",
        value: ["custom-tag"],
      },
    ],
  },
});

export const Metadata = meta.story({
  args: {
    initialValue: [
      {
        column: "Metadata",
        type: "stringObject",
        key: "region",
        operator: "=",
        value: "eu-west",
      },
      {
        column: "Metadata",
        type: "stringObject",
        key: "tier",
        operator: "is set",
        value: "",
      },
    ],
  },
});

export const Text = meta.story({
  args: {
    initialValue: [
      { column: "Name", type: "string", operator: "contains", value: "chat" },
    ],
  },
});

export const TextWithoutValue = meta.story({
  args: {
    initialValue: [
      { column: "Name", type: "string", operator: "is not empty", value: "" },
    ],
  },
});

export const StringOptions = meta.story({
  args: {
    initialValue: [
      {
        column: "Environment",
        type: "stringOptions",
        operator: "any of",
        value: ["prod"],
      },
    ],
  },
});

export const ArrayOptions = meta.story({
  args: {
    initialValue: [
      {
        column: "Tags",
        type: "arrayOptions",
        operator: "all of",
        value: ["chat", "evaluation"],
      },
    ],
  },
});

export const KeepValuesOpen = meta.story({
  name: "(Test) Keep the value picker open while selecting tags",
  args: { deferApply: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: /^Filter runs/ }));
    await userEvent.click(await page.findByLabelText("Column"));
    await userEvent.click(await page.findByRole("option", { name: "Tags" }));
    const trigger = await page.findByRole("combobox", { name: "Values" });
    await userEvent.click(trigger);
    const search = await page.findByPlaceholderText("Search values");

    await userEvent.click(await page.findByRole("option", { name: "chat" }));
    const evaluation = page.getByRole("option", { name: "evaluation" });
    await userEvent.click(evaluation);
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(search).toHaveFocus();
    await canvas.findByRole("button", { name: "Filter runs (1 applied)" });
    await expect(evaluation).toHaveAttribute("aria-checked", "true");
    await expect(search).toHaveFocus();
    const testing = page.getByRole("option", { name: "testing" });
    await userEvent.click(testing);
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(search).toHaveFocus();
    await expect(page.getByRole("option", { name: "chat" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(evaluation).toHaveAttribute("aria-checked", "true");
    await expect(testing).toHaveAttribute("aria-checked", "true");
  },
});

export const NumericScore = meta.story({
  args: {
    initialValue: [
      {
        column: "Scores (numeric)",
        type: "numberObject",
        key: "Latency",
        operator: "<",
        value: 1.5,
      },
    ],
  },
});

export const FreeTextScoreKey = meta.story({
  args: {
    initialValue: [
      {
        column: "Custom score",
        type: "numberObject",
        key: "Relevance",
        operator: ">=",
        value: 0.8,
      },
    ],
  },
});

export const CategoricalScore = meta.story({
  args: {
    initialValue: [
      {
        column: "Scores (categorical)",
        type: "categoryOptions",
        key: "Quality",
        operator: "any of",
        value: ["Good"],
      },
    ],
  },
});

export const BooleanScore = meta.story({
  args: {
    initialValue: [
      {
        column: "Scores (boolean)",
        type: "booleanObject",
        key: "Passed",
        operator: "=",
        value: false,
      },
    ],
  },
});

export const Summary = meta.story({
  name: "(Test) Filter summary",
  render: function Render() {
    const [value, setValue] = useState<FilterState>([
      { column: "Name", type: "string", operator: "=", value: "chat" },
    ]);

    return (
      <FilterInput
        value={value}
        onChange={setValue}
        columns={[
          { id: "name", name: "Name", type: "string", internal: "name" },
        ]}

        summary={[
          {
            column: "Name",
            operator: "=",
            value: '"chat"',
            numericValue: false,
          },
        ]}
      />
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: "Filters (1)" }),
    ).toHaveTextContent('Name = "chat"');
    await userEvent.click(
      canvas.getByRole("button", { name: "Clear all filters" }),
    );
    await expect(canvas.getByRole("button", { name: "Filters" })).toBeVisible();
  },
});

export const ReplaceOpenDraft = meta.story({
  name: "(Test) Replace open draft",
  render: function Render({ onAnalyticsEvent }) {
    const [, setPendingValue] = useState<FilterState>([]);
    return (
      <FilterInput
        value={[]}
        onChange={setPendingValue}
        onAnalyticsEvent={onAnalyticsEvent}
        columns={[
          {
            id: "name",
            name: "Name",
            type: "string",
            internal: "name",
            notice: { severity: "info", message: "Column notice" },
          },
        ]}
        aiFilterGeneration={{
          status: "enabled",
          generate: async () => [
            {
              column: "Name",
              type: "string",
              operator: "=",
              value: "replacement",
            },
          ],
        }}
      />
    );
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Filters" }));
    await userEvent.click(
      await page.findByRole("button", { name: "Add filter" }),
    );
    await userEvent.click(
      page.getByRole("button", { name: "Create Filter with AI" }),
    );
    await userEvent.type(
      page.getByRole("textbox", {
        name: "Describe the filters you want to apply",
      }),
      "Filter by name",
    );
    await userEvent.click(
      page.getByRole("button", { name: "Generate filters" }),
    );
    await expect(
      await page.findByRole("textbox", { name: "Value" }),
    ).toHaveValue("replacement");
    await expect(page.getByText("Column notice")).toBeVisible();
    await expect(page.getAllByLabelText("Column")).toHaveLength(1);
    await expect(canvas.getByRole("button", { name: "Filters" })).toBeVisible();
    await expect(args.onAnalyticsEvent).toHaveBeenCalledTimes(1);
    await expect(args.onAnalyticsEvent).toHaveBeenCalledWith({
      type: "opened",
    });
  },
});

export const Default = meta.story({
  name: "(Test) Edit and clear filters",
  render: function Render({ onAnalyticsEvent }) {
    const [value, setValue] = useState<FilterState>([]);

    return (
      <div className="w-fit">
        <FilterInput
          value={value}
          onChange={setValue}
          onAnalyticsEvent={onAnalyticsEvent}
          columns={[
            {
              id: "name",
              name: "Name",
              type: "string",
              internal: "internalValue",
            },
          ]}
        />
      </div>
    );
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Filters" }));
    await userEvent.click(await page.findByLabelText("Column"));
    await userEvent.click(await page.findByRole("option", { name: "Name" }));
    await expect(args.onAnalyticsEvent).toHaveBeenCalledTimes(1);
    const valueInput = await page.findByRole("textbox", { name: "Value" });
    await userEvent.type(valueInput, "chat");
    await expect(valueInput).toHaveValue("chat");
    await expect(valueInput).toHaveFocus();
    await expect(
      canvas.getByRole("button", { name: "Filters (1)" }),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(
      canvas.getByRole("button", { name: "Clear all filters" }),
    );
    await expect(
      canvas.getByRole("button", { name: "Filters" }),
    ).toBeInTheDocument();
    await expect(args.onAnalyticsEvent).toHaveBeenCalledTimes(4);
    await expect(args.onAnalyticsEvent).toHaveBeenNthCalledWith(1, {
      type: "opened",
    });
    await expect(args.onAnalyticsEvent).toHaveBeenNthCalledWith(2, {
      type: "applied",
      column: "Name",
      filterType: "string",
      operator: "=",
      hasKey: false,
      valueCount: 1,
      conditionCount: 1,
      columnConditionCount: 1,
    });
    await expect(args.onAnalyticsEvent).toHaveBeenNthCalledWith(3, {
      type: "closed",
      filterCount: 1,
    });
    await expect(args.onAnalyticsEvent).toHaveBeenNthCalledWith(4, {
      type: "cleared",
      clearedCount: 1,
    });
  },
});
