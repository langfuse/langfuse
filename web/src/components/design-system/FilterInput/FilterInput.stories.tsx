import { useState } from "react";
import { type FilterState } from "@langfuse/shared";
import { expect, fn, userEvent, within } from "storybook/test";
import preview from "@/.storybook/preview";
import { FilterInput } from "./FilterInput";

const meta = preview.meta({
  component: FilterInput,
  render: function Render(args) {
    const [value, setValue] = useState<FilterState>(args.value);

    return (
      <div className="flex flex-wrap items-center gap-2">
        <button type="button">Env</button>
        <FilterInput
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

export const Default = meta.story({
  args: {
    onChange: fn(),
    columns: [
      {
        id: "name",
        name: "Observation Name",
        type: "string",
        internal: "name",
      },
      { id: "tokens", name: "Tokens", type: "number", internal: "tokens" },
    ],
    value: [{ column: "name", type: "string", operator: "=", value: "Chat" }],
  },
});

export const ToolbarPopup = meta.story({
  name: "(Test) Toolbar popup",
  args: {
    ...Default.input.args,
    value: [],
    columns: [
      ...Default.input.args.columns,
      {
        id: "environment",
        name: "Environment",
        type: "stringOptions",
        internal: "environment",
        options: [{ value: "development" }, { value: "production" }],
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", { name: "Filters" });

    await userEvent.click(trigger);
    const addFilter = await page.findByRole("button", { name: "Add filter" });
    const editor = addFilter.closest("fieldset")!;

    const editorQueries = within(editor);
    const column = editorQueries.getByLabelText("Column");
    const operator = editorQueries.getByLabelText("Operator");
    column.focus();
    await expect(column).toHaveFocus();

    await userEvent.click(column);
    await userEvent.click(
      await page.findByRole("option", { name: "Observation Name" }),
    );
    await expect(column).toHaveTextContent("Observation Name");
    await userEvent.click(operator);
    await userEvent.click(
      await page.findByRole("option", { name: "does not contain" }),
    );
    await expect(operator).toHaveTextContent("does not contain");

    await userEvent.click(addFilter);
    const [, categoryColumn] = page.getAllByLabelText("Column");
    await userEvent.click(categoryColumn!);
    await userEvent.click(
      await page.findByRole("option", { name: "Environment" }),
    );
    await userEvent.click(page.getByRole("combobox", { name: "Values" }));
    await userEvent.click(
      await page.findByRole("option", { name: "Select all" }),
    );
    await expect(
      page.getByRole("option", { name: "development" }),
    ).toHaveAttribute("aria-checked", "true");
    await expect(
      page.getByRole("option", { name: "production" }),
    ).toHaveAttribute("aria-checked", "true");
    await userEvent.click(addFilter);
    const values = within(page.getByRole("combobox", { name: "Values" }));
    await userEvent.click(
      values.getByRole("button", { name: "Remove development" }),
    );
    await expect(
      values.queryByRole("button", { name: "Remove development" }),
    ).not.toBeInTheDocument();
    await expect(
      values.getByRole("button", { name: "Remove production" }),
    ).toBeVisible();
  },
});
