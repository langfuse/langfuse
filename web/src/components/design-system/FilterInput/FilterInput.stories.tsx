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
    const env = canvas.getByRole("button", { name: "Env" });
    await expect(trigger.getBoundingClientRect().left).toBeGreaterThanOrEqual(
      env.getBoundingClientRect().right,
    );
    await expect(trigger.getBoundingClientRect().top).toBeLessThan(
      env.getBoundingClientRect().bottom,
    );

    await userEvent.click(trigger);
    const addFilter = await page.findByRole("button", { name: "Add filter" });
    const emptyActions = addFilter.parentElement!;
    await expect(getComputedStyle(emptyActions).borderTopWidth).toBe("0px");
    const editor = addFilter.closest("fieldset")!;
    const emptyWidth = editor.getBoundingClientRect().width;

    await userEvent.click(addFilter);
    const column = page.getByLabelText("Column");
    const operator = page.getByLabelText("Operator");
    column.focus();
    await expect(column).toHaveFocus();
    await expect(operator.getBoundingClientRect().top).toBeLessThan(
      column.getBoundingClientRect().bottom,
    );
    const placeholder = within(operator).getByText("Operator");
    await expect(placeholder.scrollWidth).toBeLessThanOrEqual(
      placeholder.clientWidth,
    );
    await expect(editor.getBoundingClientRect().width).toBeGreaterThan(
      emptyWidth,
    );
    await expect(getComputedStyle(trigger.parentElement!).boxShadow).toBe(
      "none",
    );
    await expect(getComputedStyle(emptyActions).borderTopWidth).toBe("1px");

    await userEvent.click(column);
    await userEvent.click(
      await page.findByRole("option", { name: "Observation Name" }),
    );
    const columnLabel = within(column).getByText("Observation Name");
    await expect(columnLabel.scrollWidth).toBeLessThanOrEqual(
      columnLabel.clientWidth,
    );
    await userEvent.click(page.getByLabelText("Operator"));
    await userEvent.click(
      await page.findByRole("option", { name: "does not contain" }),
    );
    const operatorLabel = within(page.getByLabelText("Operator")).getByText(
      "does not contain",
    );
    await expect(operatorLabel.scrollWidth).toBeLessThanOrEqual(
      operatorLabel.clientWidth,
    );
    const root = canvasElement.ownerDocument.documentElement;
    const rem = parseFloat(getComputedStyle(root).fontSize);
    await expect(editor.getBoundingClientRect().width).toBeLessThanOrEqual(
      Math.min(38 * rem, root.clientWidth - 2 * rem),
    );

    await userEvent.click(addFilter);
    const [, categoryColumn] = page.getAllByLabelText("Column");
    await userEvent.click(categoryColumn!);
    await userEvent.click(
      await page.findByRole("option", { name: "Environment" }),
    );
    const [textOperator, categoryOperator] = page.getAllByLabelText("Operator");
    await expect(categoryOperator!.getBoundingClientRect().left).toBe(
      textOperator!.getBoundingClientRect().left,
    );
    const categoryValue = page.getByRole("combobox", { name: "Values" });
    await expect(categoryValue.getBoundingClientRect().left).toBe(
      page.getByRole("textbox", { name: "Value" }).getBoundingClientRect().left,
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
    await expect(values.getByText("production")).toBeVisible();
  },
});
