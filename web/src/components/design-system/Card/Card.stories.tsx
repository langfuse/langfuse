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
      <div className="flex flex-col gap-1 p-4">
        <h3 className="text-base font-bold">Card title</h3>
        <p className="text-muted-foreground text-sm">
          Callers own internal padding on the child container.
        </p>
      </div>
    </Card>
  ),
});

export const WithFullBleedDivider = meta.story({
  render: () => (
    <Card>
      <div className="border-b px-4 py-3 text-sm font-bold">
        Full-bleed header
      </div>
      <div className="p-4 text-sm">
        Edge-to-edge dividers work without a padding override because Card adds
        no padding of its own.
      </div>
    </Card>
  ),
});

export const FillLayout = meta.story({
  render: () => (
    <div className="h-48 w-80">
      <Card layout="fill">
        <div className="flex h-full min-h-0 flex-col justify-between p-4">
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

export const Tile = meta.story({
  render: () => (
    <div className="w-64">
      <Card variant="tile" interactive>
        <div className="flex min-h-28 flex-col justify-end gap-0.5 p-4">
          <h3 className="text-sm font-bold">Tile title</h3>
          <p className="text-muted-foreground text-xs">
            A filled surface for grids of things to open.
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
        <div className="flex w-80 items-center justify-between gap-3 p-4">
          <h3 className="text-base font-bold">Scores analytics</h3>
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
    const heading = canvas.getByRole("heading", { name: "Scores analytics" });
    const card = heading.closest(".group");
    if (!card) throw new Error("Card container not found");
    await expect(getComputedStyle(card).paddingTop).toBe("0px");
    const editButton = canvas.getByRole("button", { name: "Edit" });
    await userEvent.tab();
    await expect(editButton).toHaveFocus();
    await expect(editButton).toBeVisible();
  },
});
