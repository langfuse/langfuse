import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { useState, type ComponentProps } from "react";
import preview from "../../../../../../../../../.storybook/preview";
import { SelectionBar } from "@/src/components/design-system/SelectionBar/SelectionBar";
import { RulesOverviewDeleteDialog } from "./RulesOverviewDeleteDialog";
import {
  rulesOverviewSelectionBarProps,
  type RulesOverviewSelectionBarViewProps,
} from "./RulesOverviewSelectionBarView";

function RulesOverviewSelectionBarView(
  props: RulesOverviewSelectionBarViewProps,
) {
  const [deleteRequest, setDeleteRequest] = useState<number | null>(null);
  const selectionBar = rulesOverviewSelectionBarProps({
    ...props,
    onDelete: () => setDeleteRequest(props.selectedCount),
  });
  return (
    <>
      {selectionBar ? <SelectionBar {...selectionBar} /> : null}
      <RulesOverviewDeleteDialog
        deleteRequest={deleteRequest}
        onRequestConsumed={() => setDeleteRequest(null)}
        deletePending={props.deletePending}
        onConfirmDelete={props.onConfirmDelete}
      />
    </>
  );
}

const meta = preview.meta({ component: RulesOverviewSelectionBarView });

const defaultArgs = {
  selectedCount: 3,
  selection: {
    selectAll: false,
    onSelectAll: fn(),
    selectedCount: 3,
    pageSelectedCount: 3,
    pageSize: 50,
    pageIndex: 0,
    totalCount: 3,
    hasNextPage: false,
    isApproximate: false,
  },
  hasWriteAccess: true,
  statusChangePending: false,
  deletePending: false,
  onClear: fn(),
  onEnable: fn(),
  onDisable: fn(),
  onConfirmDelete: fn(async () => {}),
} satisfies ComponentProps<typeof RulesOverviewSelectionBarView>;

export const Default = meta.story({
  args: defaultArgs,
});

export const ReadOnly = meta.story({
  args: {
    ...defaultArgs,
    hasWriteAccess: false,
  },
});

export const DeleteConfirmation = meta.story({
  name: "(Test) Delete confirmation",
  args: {
    ...defaultArgs,
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await body.findByRole("button", { name: "Delete" }));
    const dialog = await body.findByRole("dialog", {
      name: "Delete evaluation rules?",
    });
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(
      within(dialog).getByText(
        "This permanently deletes 3 rules and its evaluator assignments.",
      ),
    ).toBeVisible();
  },
});
