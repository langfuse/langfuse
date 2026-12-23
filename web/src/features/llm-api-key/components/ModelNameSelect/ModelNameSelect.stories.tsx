import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import preview from "../../../../../.storybook/preview";
import { ModelNameSelect } from "./ModelNameSelect";

const meta = preview.meta({ component: ModelNameSelect });

const onChange = fn();

export const KeepsTypedName = meta.story({
  name: "(Test) Enter keeps the typed name after highlighting a suggestion",
  render: () => {
    const [value, setValue] = useState("");
    return (
      <ModelNameSelect
        value={value}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
        onBlur={() => undefined}
        onOpen={() => undefined}
        placeholder="Custom model name 1"
        suggestions={["gpt-4o", "gpt-4o-mini", "text-embedding-3-small"]}
        isLoadingSuggestions={false}
      />
    );
  },
  play: async ({ canvasElement }) => {
    onChange.mockClear();
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("combobox", { name: "Custom model name 1" }),
    );
    const search = await body.findByPlaceholderText("Model name");
    await userEvent.type(search, "gpt");
    const suggestion = await body.findByRole("option", { name: "gpt-4o" });
    await userEvent.keyboard("{ArrowDown}");
    await waitFor(() =>
      expect(suggestion).toHaveAttribute("aria-selected", "true"),
    );
    await userEvent.type(search, "-4");
    const typed = await body.findByRole("option", { name: "gpt-4" });
    await waitFor(() => expect(typed).toHaveAttribute("aria-selected", "true"));
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("gpt-4"));
  },
});
