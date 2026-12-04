import { Pencil } from "@langfuse/icons";
import { expect, fn, userEvent } from "storybook/test";
import preview from "../../../../.storybook/preview";
import { DataCardActionBar } from "../DataCardActionBar/DataCardActionBar";
import { Card } from "./Card";

const meta = preview.meta({
  component: Card,
});

export const Default = meta.story({
  render: () => (
    <Card>
      <div className="flex flex-col gap-1">
        <h3 className="text-base font-bold">Card title</h3>
        <p className="text-muted-foreground text-sm">
          Card content sits inside the standard padded surface.
        </p>
      </div>
    </Card>
  ),
});

export const WithoutPadding = meta.story({
  render: () => (
    <Card padding="none">
      <div className="border-b px-4 py-3 text-sm font-bold">
        Full-bleed header
      </div>
      <div className="p-4 text-sm">
        Use <code>padding=&quot;none&quot;</code> when sections manage their own
        padding or edge-to-edge dividers.
      </div>
    </Card>
  ),
});

export const FillLayout = meta.story({
  render: () => (
    <div className="h-48 w-80">
      <Card layout="fill">
        <div className="flex h-full min-h-0 flex-col justify-between">
          <h3 className="text-base font-bold">Full-height card</h3>
          <p className="text-muted-foreground text-sm">
            Fills its parent container height via{" "}
            <code>layout=&quot;fill&quot;</code>.
          </p>
        </div>
      </Card>
    </div>
  ),
});

export const HoverActions = meta.story({
  name: "(Test) Card reveals action bar on focus",
  render: () => {
    const onEdit = fn();
    return (
      <Card>
        <div className="flex w-80 items-center justify-between gap-3">
          <h3 className="text-base font-bold">Scores Analytics</h3>
          <DataCardActionBar
            actions={{
              draggable: true,
              buttons: [
                { id: "edit", label: "Edit", icon: Pencil, onClick: onEdit },
              ],
            }}
          />
        </div>
      </Card>
    );
  },
  play: async ({ canvas }) => {
    const heading = canvas.getByRole("heading", { name: "Scores Analytics" });
    const card = heading.closest(".group");
    if (!card) throw new Error("Card container not found");
    await expect(getComputedStyle(card).paddingTop).toBe("16px");
    const editButton = canvas.getByRole("button", { name: "Edit" });
    await userEvent.tab();
    await expect(editButton).toHaveFocus();
    await expect(editButton).toBeVisible();
  },
});
