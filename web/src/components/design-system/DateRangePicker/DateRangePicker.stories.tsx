import { useState, type MouseEventHandler, type Ref } from "react";
import { expect, userEvent, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { Button } from "../Button/Button";
import { FloatingController } from "../FloatingController/FloatingController";
import { DateRangePicker } from "./DateRangePicker";

const meta = preview.meta({ component: DateRangePicker });

const presets = [
  { value: "last7Days", label: "Last 7 days" },
  { value: "last30Days", label: "Last 30 days" },
];

export const Inline = meta.story({
  args: {
    value: "last7Days",
    presets,
    onPresetChange: () => undefined,
    onCustomChange: () => undefined,
  },
});

export const ButtonTrigger = meta.story({
  name: "(Test) Button trigger selects a preset",
  args: {
    value: "last7Days",
    presets,
    onPresetChange: () => undefined,
    onCustomChange: () => undefined,
  },
  render: (args) => {
    const [open, setOpen] = useState(false);
    const [value, setValue] = useState(args.value);
    const label = presets.find((preset) => preset.value === value)?.label;
    return (
      <FloatingController
        interaction="click"
        placement="bottom-start"
        open={open}
        onOpenChange={setOpen}
        renderContent={(floatingProps) => (
          <div {...floatingProps} className="z-50 outline-hidden">
            <DateRangePicker
              {...args}
              value={value}
              onPresetChange={(next) => {
                setValue(next);
                setOpen(false);
              }}
            />
          </div>
        )}
      >
        {({ getTriggerProps }) => {
          const triggerProps = getTriggerProps({ type: "button" });
          return (
            <Button
              type="button"
              variant="outline"
              text={label ?? "Date range"}
              ref={triggerProps.ref as Ref<HTMLButtonElement>}
              onClick={
                triggerProps.onClick as MouseEventHandler<HTMLButtonElement>
              }
              aria-expanded={
                triggerProps["aria-expanded"] as boolean | undefined
              }
              aria-haspopup={
                triggerProps["aria-haspopup"] as ButtonAriaHasPopup
              }
              aria-controls={
                triggerProps["aria-controls"] as string | undefined
              }
              data-state={triggerProps["data-state"] as string | undefined}
            />
          );
        }}
      </FloatingController>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Last 7 days" }));
    await userEvent.click(body.getByRole("button", { name: "Last 30 days" }));
    await expect(
      canvas.getByRole("button", { name: "Last 30 days" }),
    ).toBeVisible();
  },
});

type ButtonAriaHasPopup =
  | "dialog"
  | "menu"
  | "true"
  | "false"
  | "listbox"
  | "tree"
  | "grid"
  | undefined;
