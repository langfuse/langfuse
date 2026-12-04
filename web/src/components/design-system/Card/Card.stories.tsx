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

export const AsChild = meta.story({
  render: () => (
    <Card asChild>
      <section aria-label="Slotted card" className="flex flex-col gap-2">
        <h3 className="text-base font-bold">Semantic section card</h3>
        <p className="text-muted-foreground text-sm">
          Rendered directly as a section element via Radix Slot.
        </p>
      </section>
    </Card>
  ),
});

export const SlottedHoverActions = meta.story({
  name: "(Test) Slotted card reveals action bar on focus",
  render: () => {
    const onEdit = fn();
    return (
      <Card asChild>
        <section
          aria-label="Interactive card"
          className="flex w-80 items-center justify-between gap-3"
        >
          <h3 className="text-base font-bold">Scores Analytics</h3>
          <DataCardActionBar
            actions={{
              draggable: true,
              buttons: [
                { id: "edit", label: "Edit", icon: Pencil, onClick: onEdit },
              ],
            }}
          />
        </section>
      </Card>
    );
  },
  play: async ({ canvas }) => {
    const region = canvas.getByRole("region", { name: "Interactive card" });
    await expect(region.tagName).toBe("SECTION");
    await expect(getComputedStyle(region).paddingTop).toBe("16px");
    const editButton = canvas.getByRole("button", { name: "Edit" });
    await userEvent.tab();
    await expect(editButton).toHaveFocus();
    await expect(editButton).toBeVisible();
  },
});
