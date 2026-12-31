import { expect, fn, userEvent, within } from "storybook/test";
import preview from "../../../.storybook/preview";
import { DataTableColumnVisibilityFilter } from "./DataTableColumnVisibilityFilter";

const meta = preview.meta({ component: DataTableColumnVisibilityFilter });

export const Grouped = meta.story({
  args: {
    columns: [
      {
        accessorKey: "traceItemScores",
        header: "Trace Scores",
        enableHiding: true,
        columns: [
          { accessorKey: "accuracy", header: "Accuracy", enableHiding: true },
        ],
      },
    ],
    columnVisibility: { accuracy: true },
    setColumnVisibility: fn(),
  },
});

export const TestCollapseWhileSearching = Grouped.extend({
  name: "(Test) Collapse a group while searching",
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: /^Columns/ }));
    const dialog = within(await body.findByRole("dialog"));
    const search = dialog.getByRole("searchbox");
    const group = dialog.getByRole("button", { name: /^Trace Scores/ });

    await expect(group).toHaveAttribute("aria-expanded", "false");
    await userEvent.type(search, "score");
    await expect(group).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(group);
    await expect(group).toHaveAttribute("aria-expanded", "false");

    await userEvent.type(search, "s");
    await expect(group).toHaveAttribute("aria-expanded", "true");
    await userEvent.clear(search);
    await expect(group).toHaveAttribute("aria-expanded", "false");
  },
});
