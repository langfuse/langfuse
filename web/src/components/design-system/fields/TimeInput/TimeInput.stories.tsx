import { useState, type ComponentProps } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import preview from "../../../../../.storybook/preview";
import { TimeInput } from "./TimeInput.pure";

function StatefulTimeInput(
  props: Omit<ComponentProps<typeof TimeInput>, "value" | "onValueChange"> & {
    initialValue?: string;
  },
) {
  const { initialValue = "09:00", ...rest } = props;
  const [value, setValue] = useState(initialValue);
  return (
    <div className="w-48">
      <TimeInput {...rest} value={value} onValueChange={setValue} />
    </div>
  );
}

const meta = preview.meta({
  component: TimeInput,
});

export default meta;

export const Default = meta.story({
  render: () => (
    <StatefulTimeInput aria-label="Run time" initialValue="14:45" />
  ),
});

export const FifteenMinuteSteps = meta.story({
  render: () => (
    <StatefulTimeInput
      aria-label="Run time"
      initialValue="09:15"
      stepMinutes={15}
    />
  ),
});

export const ErrorState = meta.story({
  render: () => (
    <StatefulTimeInput aria-label="Run time" initialValue="" error />
  ),
});

export const Disabled = meta.story({
  render: () => (
    <StatefulTimeInput aria-label="Run time" initialValue="09:00" disabled />
  ),
});

export const PickerAnd24hInput = meta.story({
  name: "(Test) Supports 24h typing and dropdown picker selection",
  render: () => (
    <StatefulTimeInput aria-label="Run time" initialValue="09:00" />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("combobox", { name: "Run time" });

    await userEvent.clear(input);
    await userEvent.type(input, "14:45");
    await userEvent.tab();
    await expect(input).toHaveValue("14:45");

    const toggleButton = canvas.getByRole("button", { name: "Choose time" });
    await userEvent.click(toggleButton);
    const body = within(canvasElement.ownerDocument.body);
    await waitFor(() =>
      expect(body.getByRole("option", { name: "16:30" })).toBeVisible(),
    );
    await userEvent.click(toggleButton);
    await waitFor(() =>
      expect(
        body.queryByRole("option", { name: "16:30" }),
      ).not.toBeInTheDocument(),
    );

    await userEvent.click(toggleButton);
    await waitFor(() =>
      expect(body.getByRole("option", { name: "16:30" })).toBeVisible(),
    );
    await userEvent.click(body.getByRole("option", { name: "16:30" }));
    await expect(input).toHaveValue("16:30");

    // Keyboard navigation: ArrowDown opens at 16:30, next ArrowDown moves to 17:00, Enter selects it
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    await expect(input).toHaveValue("17:00");

    // Opening on an off-step custom value via toggle button and pressing Enter preserves the custom value
    await userEvent.clear(input);
    await userEvent.type(input, "14:45");
    await userEvent.click(toggleButton);
    await userEvent.keyboard("{Enter}");
    await expect(input).toHaveValue("14:45");
  },
});
