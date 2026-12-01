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
      <FilterBuilderEditor
        {...args}
        value={value}
        onChange={(filters) => {
          setValue(filters);
          args.onChange(filters);
        }}
      />
    );
  },
});

export const Default = meta.story({ args: defaultArgs });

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
