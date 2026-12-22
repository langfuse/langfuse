import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../.storybook/preview";
import { DropdownMenu } from "../design-system/DropdownMenu/DropdownMenu";
import { Button } from "./button";
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from "./drawer";

const meta = preview.meta({
  component: Drawer,
});

/**
 * Short bottom-sheet content should hug its children. A forced `h-1/3` or
 * full-viewport height leaves a hollow band under the last action on phones.
 */
export const Compact = meta.story({
  render: () => (
    <Drawer open forceDirection="bottom" shouldScaleBackground={false}>
      <DrawerContent size="full">
        <DrawerHeader className="p-4 text-left">
          <div className="flex w-full items-center justify-center">
            <div className="bg-muted h-2 w-20 rounded-full" />
          </div>
          <DrawerTitle>Support</DrawerTitle>
        </DrawerHeader>
        <div className="flex flex-col gap-3 px-4 pb-4">
          <p className="text-muted-foreground text-sm">
            Get instant, helpful answers from docs and examples.
          </p>
          <Button variant="outline">Chat with AI</Button>
          <Button variant="outline">View documentation</Button>
          <Button variant="outline">Email a Support Engineer</Button>
        </div>
      </DrawerContent>
    </Drawer>
  ),
});

export const HostedMenu = meta.story({
  name: "(Test) Hosted menu",
  render: function Render() {
    const [open, setOpen] = useState(true);
    return (
      <Drawer
        open={open}
        onOpenChange={setOpen}
        forceDirection="bottom"
        shouldScaleBackground={false}
      >
        <DrawerContent hostPopovers>
          <DrawerHeader className="p-4 text-left">
            <DrawerTitle>Views</DrawerTitle>
          </DrawerHeader>
          <div className="px-4 pb-4">
            <DropdownMenu
              ariaLabel="View actions"
              items={[
                { type: "item", id: "rename", title: "Rename", onClick: fn() },
              ]}
            >
              {({ getTriggerProps }) => (
                <Button variant="outline" {...getTriggerProps()}>
                  View actions
                </Button>
              )}
            </DropdownMenu>
          </div>
        </DrawerContent>
      </Drawer>
    );
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.click(
      await body.findByRole("button", { name: "View actions" }),
    );
    const item = await body.findByRole("menuitem", { name: "Rename" });
    await userEvent.hover(item);
    await waitFor(() => expect(item).toHaveAttribute("data-active"));

    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(body.queryByRole("menuitem")).not.toBeInTheDocument(),
    );
    await expect(body.getByRole("dialog")).toHaveAttribute(
      "data-state",
      "open",
    );
  },
});
