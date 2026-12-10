import { useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import preview from "../../../../../.storybook/preview";
import { FilterValueInput } from "./FilterValueInput";

const meta = preview.meta({
  component: FilterValueInput,
  render: function Render(args) {
    const [value, setValue] = useState(args.value);

    return (
      <FilterValueInput
        {...args}
        value={value}
        onChange={(newValue) => {
          setValue(newValue);
          args.onChange(newValue);
        }}
      />
    );
  },
  args: {
    "aria-label": "Filter value",
    onChange: fn(),
    onSubmit: fn(),
    placeholder: "Enter value...",
    value: "",
  },
});

export const Default = meta.story({});

export const WithValue = meta.story({
  args: {
    value: "checkout-agent",
  },
});

export const TestSubmitsOnEnter = meta.story({
  name: "(Test) Submits On Enter",
  play: async ({ args, canvasElement }) => {
    const input = within(canvasElement).getByRole("textbox", {
      name: "Filter value",
    });
    await userEvent.type(input, "checkout{Enter}");
    await expect(args.onSubmit).toHaveBeenCalledWith("checkout");
  },
});
