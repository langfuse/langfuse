import { subDays } from "date-fns";
import { expect, fn, waitFor, within } from "storybook/test";
import preview from "@/.storybook/preview";
import { TimeRangePicker } from "./date-picker";

const meta = preview.meta({ component: TimeRangePicker });

export const KeyboardSelection = meta.story({
  name: "(Test) Use the keyboard to leave an unavailable time range",
  args: {
    timeRange: { range: "last1Year" },
    timeRangePresets: ["last5Minutes", "last1Year"],
    disabled: { before: subDays(new Date(), 30) },
    presetLockedOn: (key) => (key === "last1Year" ? "Pro" : null),
    onTimeRangeChange: fn(),
  },
  play: async ({ args, canvas, canvasElement, userEvent }) => {
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", { name: /Past 1 year/ });
    trigger.focus();
    await userEvent.keyboard("{Enter}");
    await body.findByRole("button", { name: "Select from calendar" });
    await userEvent.keyboard("{Tab}{Enter}");
    const grid = await body.findByRole("grid");
    const focusedDay = canvasElement.ownerDocument.activeElement;
    await expect(grid.contains(focusedDay)).toBe(true);
    await expect(focusedDay).toBeEnabled();
    await expect(args.onTimeRangeChange).not.toHaveBeenCalled();

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
    await userEvent.keyboard("{Enter}");
    await body.findByText("Past 5 min");
    await userEvent.keyboard("{Enter}");
    await expect(args.onTimeRangeChange).toHaveBeenCalledWith({
      range: "last5Minutes",
    });
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
  },
});
