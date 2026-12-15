import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { ControlledDropdownMenu } from "./ControlledDropdownMenu";

const meta = preview.meta({
  component: ControlledDropdownMenu,
});

export const TestCallerOwnsTheActiveItem = meta.story({
  name: "(Test) The caller owns the active item",
  args: {
    children: () => null,
    title: "Actions",
    items: [
      { type: "item", id: "report", title: "Create report", onClick: fn() },
      { type: "item", id: "help", title: "Help", onClick: fn() },
    ],
    open: false,
    onOpenChange: fn(),
    activeItemId: "help",
    onActiveItemChange: fn(),
  },
  render: function Render(args) {
    const [open, setOpen] = useState(args.open);
    return (
      <ControlledDropdownMenu {...args} open={open} onOpenChange={setOpen}>
        {({ getTriggerProps }) => (
          <button type="button" {...getTriggerProps()}>
            Open menu
          </button>
        )}
      </ControlledDropdownMenu>
    );
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.click(canvas.getByRole("button", { name: "Open menu" }));
    const report = await body.findByRole("menuitem", { name: "Create report" });
    const help = body.getByRole("menuitem", { name: "Help" });
    await expect(help).toHaveAttribute("data-active");

    // The caller is asked, and the highlight stays where the caller has it.
    await userEvent.hover(report);
    await waitFor(() =>
      expect(args.onActiveItemChange).toHaveBeenLastCalledWith("report"),
    );
    await expect(help).toHaveAttribute("data-active");
    await expect(report).not.toHaveAttribute("data-active");

    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(args.onActiveItemChange).toHaveBeenLastCalledWith(null),
    );
  },
});
