import { useState, type ComponentProps } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import preview from "../../../../../.storybook/preview";
import { CronInput } from "./CronInput.pure";

function StatefulCronInput(
  props: Omit<ComponentProps<typeof CronInput>, "value" | "onValueChange"> & {
    initialValue?: string;
  },
) {
  const { initialValue = "", ...rest } = props;
  const [value, setValue] = useState(initialValue);
  return (
    <div className="w-80">
      <CronInput {...rest} value={value} onValueChange={setValue} />
    </div>
  );
}

const meta = preview.meta({
  component: CronInput,
  title: "Design System/Fields/CronInput",
});

export default meta;

export const Default = meta.story({
  render: () => (
    <StatefulCronInput aria-label="Cron schedule" initialValue="0 9 * * 1-5" />
  ),
});

export const Empty = meta.story({
  render: () => <StatefulCronInput aria-label="Cron schedule" />,
});

export const ErrorState = meta.story({
  render: () => (
    <StatefulCronInput
      aria-label="Cron schedule"
      initialValue="invalid"
      error
    />
  ),
});

export const PresetSelectionAndTyping = meta.story({
  name: "(Test) Selects cron presets and allows custom expressions",
  render: () => <StatefulCronInput aria-label="Cron schedule" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("combobox", { name: "Cron schedule" });

    await userEvent.click(
      canvas.getByRole("button", { name: "Choose cron preset" }),
    );
    const body = within(canvasElement.ownerDocument.body);
    await waitFor(() =>
      expect(
        body.getByRole("option", { name: /Weekdays at 09:00/ }),
      ).toBeVisible(),
    );
    await userEvent.click(
      body.getByRole("option", { name: /Weekdays at 09:00/ }),
    );
    await expect(input).toHaveValue("0 9 * * 1-5");

    await userEvent.clear(input);
    await userEvent.type(input, "*/15 * * * *");
    await expect(input).toHaveValue("*/15 * * * *");
  },
});
