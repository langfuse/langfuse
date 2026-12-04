import { Copy, Pencil } from "@langfuse/icons";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import preview from "../../../../.storybook/preview";
import { DataCardActionBar } from "./DataCardActionBar";

const meta = preview.meta({
  component: DataCardActionBar,
  // The card owns the hover/focus group.
  render: (args) => (
    <section
      aria-label="Example card"
      className="group relative flex min-h-24 w-80 items-start justify-between rounded-lg border p-4"
    >
      <h3 className="text-base font-bold">Observations</h3>
      <DataCardActionBar {...args} />
    </section>
  ),
});

export const Default = meta.story({
  args: {
    actions: {
      draggable: true,
      buttons: [
        { id: "edit", label: "Edit", icon: Pencil, onClick: fn() },
        {
          id: "duplicate",
          label: "Duplicate",
          icon: Copy,
          onClick: fn(),
          disabled: true,
        },
      ],
      menu: [{ id: "remove", type: "item", title: "Remove", onClick: fn() }],
    },
  },
});

export const KeyboardActions = Default.extend({
  name: "(Test) Keyboard actions",
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const edit = canvas.getByRole("button", { name: "Edit" });
    edit.focus();
    await expect(edit).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect(args.actions.buttons?.[0]?.onClick).toHaveBeenCalledOnce();
    await expect(
      canvas.getByRole("button", { name: "Duplicate" }),
    ).toBeDisabled();
    await userEvent.tab();
    const menuButton = canvas.getByRole("button", { name: "Card actions" });
    await expect(menuButton).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    const body = within(canvasElement.ownerDocument.body);
    const remove = await body.findByRole("menuitem", { name: "Remove" });
    await waitFor(() => expect(remove).toBeVisible());
    await userEvent.keyboard("{Escape}");
    await expect(menuButton).toHaveFocus();
  },
});
