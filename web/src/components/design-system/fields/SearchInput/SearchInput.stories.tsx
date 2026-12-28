import { useState, type ComponentProps } from "react";
import {
  expect,
  fireEvent,
  fn,
  userEvent,
  waitFor,
  within,
} from "storybook/test";
import preview from "../../../../../.storybook/preview";
import { SearchInput } from "./SearchInput";

function InteractiveSearchInput(props: ComponentProps<typeof SearchInput>) {
  const [value, setValue] = useState(props.value);

  return (
    <SearchInput
      {...props}
      value={value}
      onChange={(newValue) => {
        setValue(newValue);
        props.onChange(newValue);
      }}
    />
  );
}

const dropdown: ComponentProps<typeof SearchInput>["dropdown"] = {
  label: "Names, Tags",
  items: [
    {
      type: "checkbox",
      id: "metadata",
      title: "Names, Tags",
      checked: true,
      closeOnCheckedChange: true,
      onCheckedChange: fn(),
    },
    {
      type: "checkbox",
      id: "content",
      title: "Full Text",
      checked: false,
      closeOnCheckedChange: true,
      onCheckedChange: fn(),
    },
  ],
};

const meta = preview.meta({
  component: SearchInput,
  render: (args) => <InteractiveSearchInput {...args} />,
  args: {
    disabled: false,
    onSubmit: fn(),
    onChange: fn(),
    placeholder: "Search...",
    value: "",
  },
});

export const Default = meta.story({});

/** The clear button appears only while the field has a value. */
export const WithValue = meta.story({
  args: {
    value: "Prompt name",
  },
});

/** `default` for embedded toolbars, `large` for full-page lists. */
export const Sizes = meta.story({
  render: (args) => (
    <div className="flex flex-col gap-3">
      <InteractiveSearchInput {...args} onSubmit={() => {}} size="default" />
      <InteractiveSearchInput {...args} onSubmit={() => {}} size="large" />
    </div>
  ),
});

export const WithDropdown = meta.story({
  args: {
    dropdown,
  },
});

export const Disabled = meta.story({
  args: {
    disabled: true,
    value: "Prompt name",
    dropdown,
  },
});

export const TestSubmitsOnEnter = meta.story({
  name: "(Test) Submits on Enter",
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("searchbox");
    await userEvent.type(input, "Prompt name{enter}");
    await expect(input).toHaveValue("Prompt name");
    await expect(args.onSubmit).toHaveBeenCalledWith("Prompt name");
  },
});

export const TestImeConfirmEnterDoesNotSubmit = meta.story({
  name: "(Test) An Enter that confirms an IME composition does not submit",
  args: {
    value: "한글",
  },
  play: async ({ args, canvasElement }) => {
    const input = within(canvasElement).getByRole("searchbox");
    // Safari reports the confirming Enter with isComposing already false.
    await fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    await expect(args.onSubmit).not.toHaveBeenCalled();

    await fireEvent.keyDown(input, { key: "Enter" });
    await expect(args.onSubmit).toHaveBeenCalledWith("한글");
  },
});

export const TestOpensDropdown = meta.story({
  name: "(Test) Opens Dropdown",
  args: {
    dropdown,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: "Names, Tags" });
    await userEvent.click(trigger);
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    const body = within(canvasElement.ownerDocument.body);
    await waitFor(() =>
      expect(
        body.getByRole("menuitemcheckbox", {
          name: "Names, Tags",
          checked: true,
        }),
      ).toBeVisible(),
    );
  },
});

export const TestClearsTheValue = meta.story({
  name: "(Test) Clears the Value",
  args: {
    value: "Prompt name",
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("searchbox");
    await userEvent.click(canvas.getByRole("button", { name: "Clear search" }));
    await expect(input).toHaveValue("");
    await expect(args.onChange).toHaveBeenCalledWith("");
    await expect(
      canvas.queryByRole("button", { name: "Clear search" }),
    ).not.toBeInTheDocument();
    // Clearing is a draft change, like typing — applying it stays with Enter
    // and the search button.
    await expect(args.onSubmit).not.toHaveBeenCalled();
    // The field keeps focus so the next query can be typed straight away,
    // even though the button that was clicked has gone.
    await expect(input).toHaveFocus();
  },
});

const onOuterKeyDown = fn();

export const TestEscapeClearsFirst = meta.story({
  name: "(Test) Escape Clears Before Outer Handlers",
  args: {
    value: "Prompt name",
  },
  render: (args) => (
    <div onKeyDown={onOuterKeyDown}>
      <InteractiveSearchInput {...args} />
    </div>
  ),
  play: async ({ args, canvasElement }) => {
    const input = within(canvasElement).getByRole("searchbox");
    await userEvent.click(input);
    // Escape during IME composition cancels the candidate, not the query.
    await fireEvent.keyDown(input, { key: "Escape", isComposing: true });
    await expect(input).toHaveValue("Prompt name");
    onOuterKeyDown.mockClear();
    await userEvent.keyboard("{Escape}");
    await expect(input).toHaveValue("");
    await expect(args.onChange).toHaveBeenCalledWith("");
    // A typed query takes the first Escape; handlers around the field get
    // the next one.
    await expect(onOuterKeyDown).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    await expect(onOuterKeyDown).toHaveBeenCalledTimes(1);
  },
});
