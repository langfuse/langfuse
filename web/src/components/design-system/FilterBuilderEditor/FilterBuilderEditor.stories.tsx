import { expect, fn, userEvent, within } from "storybook/test";
import { useState, type ComponentProps } from "react";
import { type FilterState } from "@langfuse/shared";
import preview from "@/.storybook/preview";
import { FilterBuilderEditor } from "./FilterBuilderEditor";

const defaultArgs = {
  columns: [
    { id: "name", name: "Name", type: "string", internal: "name" },
    {
      id: "tags",
      name: "Tags",
      type: "arrayOptions",
      internal: "tags",
      allowCustomValues: true,
      options: [{ value: "production" }, { value: "staging" }],
    },
  ],
  value: [],
  onChange: fn(),
} satisfies ComponentProps<typeof FilterBuilderEditor>;

const meta = preview.meta({
  component: FilterBuilderEditor,
  render: function Render(args) {
    const [value, setValue] = useState(args.value);
    return (
      <div className={args.layout === "indented" ? "max-w-md" : "max-w-xl"}>
        <FilterBuilderEditor
          {...args}
          value={value}
          onChange={(filters) => {
            setValue(filters);
            args.onChange(filters);
          }}
        />
      </div>
    );
  },
});

export const Default = meta.story({ args: defaultArgs });

export const CompactWithFilters = meta.story({
  name: "(Test) Compact with filters keeps its grid stable",
  args: {
    ...defaultArgs,
    value: [
      { column: "Name", type: "string", operator: "contains", value: "chat" },
      {
        column: "Tags",
        type: "arrayOptions",
        operator: "any of",
        value: ["production", "staging"],
      },
    ],
  },
  play: async ({ canvasElement }) => {
    await canvasElement.ownerDocument.fonts.ready;
    const canvas = within(canvasElement);
    const existingControls = [
      ...canvas.getAllByRole("combobox", { name: "Column" }),
      ...canvas.getAllByRole("combobox", { name: "Operator" }),
      canvas.getByRole("textbox", { name: "Value" }),
    ];
    const before = existingControls.map((control) => {
      const { x, width } = control.getBoundingClientRect();
      return { x, width };
    });

    await userEvent.click(canvas.getByRole("button", { name: "Add filter" }));
    await expect(
      canvas.getAllByRole("combobox", { name: "Column" }),
    ).toHaveLength(3);
    for (const [index, control] of existingControls.entries()) {
      const { x, width } = control.getBoundingClientRect();
      await expect(x).toBeCloseTo(before[index].x, 1);
      await expect(width).toBeCloseTo(before[index].width, 1);
    }
  },
});

export const DashboardEmpty = meta.story({
  args: { ...defaultArgs, layout: "indented" },
});

export const DashboardWithFilters = meta.story({
  args: {
    ...defaultArgs,
    layout: "indented",
    columns: [
      ...defaultArgs.columns,
      {
        id: "metadata",
        name: "Metadata",
        internal: "metadata",
        type: "booleanObject",
        keyOptions: ["attributes.langfuse.evaluation"],
      },
    ],
    value: [
      {
        column: "Tags",
        type: "arrayOptions",
        operator: "any of",
        value: ["production", "staging"],
      },
      {
        column: "Metadata",
        type: "booleanObject",
        key: "attributes.langfuse.evaluation",
        operator: "=",
        value: false,
      },
    ],
  },
});

export const NumericMetadata = meta.story({
  name: "(Test) Preserve numeric metadata filters",
  args: {
    ...defaultArgs,
    columns: [
      ...defaultArgs.columns,
      {
        id: "metadata",
        name: "Metadata",
        internal: "metadata",
        type: "stringObject",
        numericValues: true,
      },
    ],
    value: [
      {
        column: "Metadata",
        type: "numberObject",
        key: "latency",
        operator: ">",
        value: 100,
      },
      { column: "Name", type: "string", operator: "=", value: "old" },
    ],
    onChange: fn(),
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByLabelText("Operator")[0]).toHaveTextContent(
      ">",
    );
    await userEvent.type(canvas.getByRole("textbox", { name: "Value" }), "!");
    await expect(args.onChange).toHaveBeenLastCalledWith([
      args.value[0],
      { column: "Name", type: "string", operator: "=", value: "old!" },
    ]);
  },
});

const initialFilters: FilterState = [
  { column: "Name", type: "string", operator: "=", value: "old" },
];

export const KeyboardOperatorSelection = meta.story({
  name: "(Test) Select an operator with the keyboard",
  args: { ...defaultArgs, value: initialFilters, onChange: fn() },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    const operator = canvas.getByRole("combobox", { name: "Operator" });
    operator.focus();
    await userEvent.keyboard("{Enter}");
    await expect(
      await page.findByRole("option", { name: "=" }),
    ).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(operator).toHaveTextContent("contains");
    await expect(args.onChange).toHaveBeenLastCalledWith([
      { column: "Name", type: "string", operator: "contains", value: "old" },
    ]);
  },
});

export const ReselectColumn = meta.story({
  name: "(Test) Keep the filter when reselecting its column",
  args: {
    ...defaultArgs,
    value: [
      { column: "name", type: "string", operator: "contains", value: "chat" },
    ],
    onChange: fn(),
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    const column = canvas.getByRole("combobox", { name: "Column" });

    await userEvent.click(column);
    await userEvent.click(await page.findByRole("option", { name: "Name" }));
    await expect(
      canvas.getByRole("combobox", { name: "Operator" }),
    ).toHaveTextContent("contains");
    await expect(canvas.getByRole("textbox", { name: "Value" })).toHaveValue(
      "chat",
    );
    await expect(args.onChange).not.toHaveBeenCalled();

    await userEvent.click(column);
    await userEvent.click(await page.findByRole("option", { name: "Tags" }));
    await expect(column).toHaveTextContent("Tags");
    await expect(args.onChange).toHaveBeenLastCalledWith([]);
  },
});

export const ExternalFilters = meta.story({
  name: "(Test) Apply external filters after an edit",
  args: { ...defaultArgs, value: initialFilters, onChange: fn() },
  render: function Render(args) {
    const [appliedFilters, setAppliedFilters] = useState(args.value);
    return (
      <>
        <button
          type="button"
          onClick={() =>
            setAppliedFilters([
              { column: "Name", type: "string", operator: "=", value: "new" },
            ])
          }
        >
          Replace applied filters
        </button>
        <button
          type="button"
          onClick={() =>
            setAppliedFilters([
              { column: "Name", type: "string", operator: "=", value: "old!" },
            ])
          }
        >
          Restore edited filters
        </button>
        <FilterBuilderEditor
          {...args}
          value={appliedFilters}
          onChange={(filters) => {
            setAppliedFilters(filters);
            args.onChange(filters);
          }}
        />
      </>
    );
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const value = () => canvas.getByRole("textbox", { name: "Value" });
    await userEvent.type(value(), "!");
    await expect(value()).toHaveFocus();
    await expect(value()).toHaveValue("old!");
    await userEvent.click(
      canvas.getByRole("button", { name: "Replace applied filters" }),
    );
    await expect(value()).toHaveValue("new");
    await userEvent.click(
      canvas.getByRole("button", { name: "Restore edited filters" }),
    );
    await expect(value()).toHaveValue("old!");
    await expect(args.onChange).toHaveBeenCalledTimes(1);
  },
});
