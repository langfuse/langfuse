import { type ComponentProps } from "react";
import { Database, Sparkles, Trash2 } from "@langfuse/icons";
import { expect, fn, userEvent, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { SelectionBar, type SelectionBarAction } from "./SelectionBar";

const meta = preview.meta({ component: SelectionBar });

const deleteAction: SelectionBarAction = {
  id: "delete",
  label: "Delete",
  icon: Trash2,
  tone: "destructive",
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

function AttachedPreview({
  mode,
  args,
}: {
  mode: "light" | "dark";
  args: ComponentProps<typeof SelectionBar>;
}) {
  return (
    <div
      className={
        mode === "dark"
          ? "dark bg-background text-foreground"
          : "bg-background text-foreground"
      }
    >
      <div className="w-[42rem] overflow-hidden rounded-md border">
        <SelectionBar {...args} />
        <div className="text-muted-foreground grid h-8 grid-cols-[2.25rem_1fr_5rem] items-center border-b text-xs">
          <span />
          <span className="px-2">Name</span>
          <span className="px-2">Latency</span>
        </div>
        <div className="grid h-8 grid-cols-[2.25rem_1fr_5rem] items-center text-xs">
          <span />
          <span className="px-2">ada-agent</span>
          <span className="px-2">1.2s</span>
        </div>
      </div>
    </div>
  );
}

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

const attachedArgs = {
  selection: {
    status: "page" as const,
    selectedCount: 50,
    total: { status: "exact" as const, count: 1234 },
    onSelectAll,
  },
  onClear,
  actions: [
    {
      id: "dataset",
      label: "Add to Dataset",
      icon: Database,
      isDisabled: false,
      disabledReason: null,
      onClick: fn(),
    },
    {
      id: "evaluate",
      label: "Evaluate",
      icon: Sparkles,
      isDisabled: false,
      disabledReason: null,
      onClick: fn(),
    },
    deleteAction,
  ],
};

export const AttachedLight = meta.story({
  args: attachedArgs,
  render: (args) => <AttachedPreview mode="light" args={args} />,
});

export const AttachedDark = meta.story({
  args: attachedArgs,
  render: (args) => <AttachedPreview mode="dark" args={args} />,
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
