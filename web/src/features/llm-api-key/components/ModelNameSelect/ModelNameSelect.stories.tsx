import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import preview from "../../../../../.storybook/preview";
import { ModelNameSelect } from "./ModelNameSelect";

const meta = preview.meta({ component: ModelNameSelect });

const onChange = fn();

function Story({ initialValue }: { initialValue: string }) {
  const [value, setValue] = useState(initialValue);
  return (
    <>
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
      <button type="button">Elsewhere</button>
    </>
  );
}

async function openSelect(canvasElement: HTMLElement) {
  onChange.mockClear();
  const canvas = within(canvasElement);
  const body = within(canvasElement.ownerDocument.body);
  await userEvent.click(
    canvas.getByRole("combobox", { name: "Custom model name 1" }),
  );
  const search = await body.findByPlaceholderText("Model name");
  return { canvas, body, search };
}

export const KeepsTypedName = meta.story({
  name: "(Test) Enter keeps the typed name after highlighting a suggestion",
  render: () => <Story initialValue="" />,
  play: async ({ canvasElement }) => {
    const { body, search } = await openSelect(canvasElement);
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

export const KeepsTypedNameOnClickAway = meta.story({
  name: "(Test) Clicking away keeps the typed name",
  render: () => <Story initialValue="" />,
  play: async ({ canvasElement }) => {
    const { canvas, search } = await openSelect(canvasElement);
    await userEvent.type(search, "my-model");
    await userEvent.click(canvas.getByRole("button", { name: "Elsewhere" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("my-model"));
    await expect(
      canvas.getByRole("combobox", { name: "Custom model name 1" }),
    ).toHaveTextContent("my-model");
  },
});

export const EnterKeepsCurrentValue = meta.story({
  name: "(Test) Enter without typing keeps the current name",
  render: () => <Story initialValue="my-model" />,
  play: async ({ canvasElement }) => {
    const { body } = await openSelect(canvasElement);
    await body.findByRole("option", { name: "gpt-4o" });
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("my-model"));
    await expect(onChange).not.toHaveBeenCalledWith("gpt-4o");
  },
});
