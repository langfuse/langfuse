import { Trash2 } from "@langfuse/icons";
import { expect, fn, userEvent, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { SelectionBar, type SelectionBarAction } from "./SelectionBar";

const meta = preview.meta({ component: SelectionBar });

const deleteAction: SelectionBarAction = {
  id: "delete",
  label: "Delete",
  icon: Trash2,
  isDisabled: false,
  disabledReason: null,
  onClick: fn(),
};

const onClear = fn();
const onSelectAll = fn();

export const PartialSelection = meta.story({
  args: {
    selection: { status: "partial", selectedCount: 3 },
    onClear,
    actions: [
      deleteAction,
      {
        id: "annotate",
        label: "Add to annotation queue",
        icon: null,
        isDisabled: false,
        disabledReason: null,
        onClick: fn(),
      },
    ],
  },
});

export const PageAllSelectedExact = meta.story({
  args: {
    selection: {
      status: "page",
      selectedCount: 50,
      total: { status: "exact", count: 1234 },
      onSelectAll,
    },
    onClear,
    actions: [deleteAction],
  },
});

export const PageAllSelectedMatching = meta.story({
  args: {
    selection: {
      status: "page",
      selectedCount: 50,
      total: { status: "matching" },
      onSelectAll,
    },
    onClear,
    actions: [deleteAction],
  },
});

export const AllSelectedExact = meta.story({
  args: {
    selection: { status: "all", total: { status: "exact", count: 1234 } },
    onClear,
    actions: [deleteAction],
  },
});

export const AllSelectedMatching = meta.story({
  args: {
    selection: { status: "all", total: { status: "matching" } },
    onClear,
    actions: [deleteAction],
  },
});

export const AllSelectedLoading = meta.story({
  args: {
    selection: { status: "all", total: { status: "loading" } },
    onClear,
    actions: [deleteAction],
  },
});

export const NoActions = meta.story({
  args: {
    selection: {
      status: "page",
      selectedCount: 20,
      total: { status: "exact", count: 86 },
      onSelectAll,
    },
    onClear,
    actions: [],
  },
});

export const SelectsAll = meta.story({
  name: "(Test) Selects all",
  args: PageAllSelectedExact.input.args,
  play: async ({ args }) => {
    const body = within(document.body);
    await userEvent.click(
      await body.findByRole("button", { name: "Select all 1,234" }),
    );
    if (args.selection.status !== "page") {
      throw new Error("Expected the page selection state.");
    }
    await expect(args.selection.onSelectAll).toHaveBeenCalledOnce();
  },
});
