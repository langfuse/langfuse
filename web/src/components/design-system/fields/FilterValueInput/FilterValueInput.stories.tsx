import { useState } from "react";
import { Plus } from "@langfuse/icons";
import { expect, fireEvent, fn, userEvent, within } from "storybook/test";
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

export const WithSubmitAction = meta.story({
  args: {
    submitAction: { label: "Add", icon: Plus },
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

export const TestSubmitActionSubmits = meta.story({
  name: "(Test) Submit Action Submits",
  args: {
    submitAction: { label: "Add", icon: Plus },
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const action = canvas.getByRole("button", { name: "Add" });
    await expect(action).toBeDisabled();
    await userEvent.type(
      canvas.getByRole("textbox", { name: "Filter value" }),
      "checkout",
    );
    await userEvent.click(action);
    await expect(args.onSubmit).toHaveBeenCalledWith("checkout");
  },
});

export const TestImeConfirmEnterDoesNotSubmit = meta.story({
  name: "(Test) An Enter that confirms an IME composition does not submit",
  args: {
    value: "東京",
  },
  play: async ({ args, canvasElement }) => {
    const input = within(canvasElement).getByRole("textbox", {
      name: "Filter value",
    });
    await fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    // Safari reports the confirming Enter with isComposing already false.
    await fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    await expect(args.onSubmit).not.toHaveBeenCalled();

    await fireEvent.keyDown(input, { key: "Enter" });
    await expect(args.onSubmit).toHaveBeenCalledWith("東京");
  },
});
