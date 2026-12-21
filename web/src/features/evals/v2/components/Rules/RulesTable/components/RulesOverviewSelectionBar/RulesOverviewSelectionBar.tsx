import { useState } from "react";
import { useStore } from "zustand";
import {
  rulesOverviewSelectionBarProps,
  type RulesOverviewSelectionBarViewProps,
} from "@/src/features/evals/v2/components/Rules/RulesTable/components/RulesOverviewSelectionBar/RulesOverviewSelectionBarView";
import type { SelectionBarProps } from "@/src/components/design-system/SelectionBar/SelectionBar";
import type { RulesTableStore } from "@/src/features/evals/v2/types/rules";
import { useEvalCapture } from "@/src/features/evals/v2/hooks/useEvalCapture";
import { api } from "@/src/utils/api";
import { trpcErrorToast } from "@/src/utils/trpcErrorToast";
import type { FilterState } from "@langfuse/shared";
import type { CrossPageSelection } from "@/src/components/table/data-table-multi-select-actions/resolveSelectionBarState";

export function useRulesOverviewSelectionBar({
  projectId,
  hasWriteAccess,
  searchQuery,
  totalCount,
  pageRowIds,
  pageSize,
  pageIndex,
  selectionStore,
  filterState,
}: {
  projectId: string;
  hasWriteAccess: boolean;
  searchQuery: string | undefined;
  totalCount: number | null;
  pageRowIds: string[];
  pageSize: number;
  pageIndex: number;
  selectionStore: RulesTableStore;
  filterState: FilterState;
}): {
  selectionBar: SelectionBarProps | null;
  dialogProps: Pick<
    RulesOverviewSelectionBarViewProps,
    "deletePending" | "onConfirmDelete"
  > & {
    deleteRequest: number | null;
    onRequestConsumed: () => void;
  };
} {
  const capture = useEvalCapture();
  const utils = api.useUtils();
  const rowSelection = useStore(selectionStore, (state) => state.rowSelection);
  const selectAll = useStore(selectionStore, (state) => state.selectAll);
  const selectedIds = Object.keys(rowSelection).filter(
    (id) => rowSelection[id],
  );
  const selectedCount = selectAll
    ? (totalCount ?? selectedIds.length)
    : selectedIds.length;
  const pageSelectedCount = pageRowIds.filter((id) => rowSelection[id]).length;
  const selectionActions = selectionStore.getState().actions;
  const selectionBar: CrossPageSelection = {
    selectAll,
    onSelectAll: () => selectionActions.setSelectAll(true),
    selectedCount: selectedIds.length,
    pageSelectedCount,
    pageSize,
    pageIndex,
    totalCount,
    hasNextPage: false,
    isApproximate: false,
  };
  const setEnabled = api.evalsV2.rules.setManyEnabled.useMutation({
    onError: (error) => trpcErrorToast(error, "evaluator_rule.status_update"),
    onSuccess: async (result, variables) => {
      capture("evaluation_rules:status_change", {
        isEnabled: variables.enabled,
        ruleCount: result.ruleIds.length,
      });
      selectionActions.clearSelection();
      await utils.evalsV2.rules.list.invalidate({ projectId });
    },
  });
  const deleteMany = api.evalsV2.rules.deleteMany.useMutation({
    onError: (error) => trpcErrorToast(error, "evaluator_rule.delete"),
    onSuccess: async (result) => {
      capture("evaluation_rules:delete", {
        ruleCount: result.ruleIds.length,
      });
      selectionActions.clearSelection();
      await Promise.all([
        utils.evalsV2.rules.list.invalidate({ projectId }),
        utils.evalsV2.rules.filterOptions.invalidate({ projectId }),
      ]);
    },
  });
  const [deleteRequest, setDeleteRequest] = useState<number | null>(null);
  const selection = selectAll
    ? {
        projectId,
        isBatchAction: true as const,
        search: searchQuery,
        filter: filterState,
      }
    : { projectId, ruleIds: selectedIds };

  const viewProps = {
    selectedCount,
    selection: selectionBar,
    hasWriteAccess,
    statusChangePending: setEnabled.isPending,
    deletePending: deleteMany.isPending,
    onClear: selectionActions.clearSelection,
    onEnable: () => setEnabled.mutate({ ...selection, enabled: true }),
    onDisable: () => setEnabled.mutate({ ...selection, enabled: false }),
    onConfirmDelete: () => deleteMany.mutateAsync(selection),
  };

  return {
    selectionBar: rulesOverviewSelectionBarProps({
      ...viewProps,
      onDelete: () => setDeleteRequest(selectedCount),
    }),
    dialogProps: {
      deleteRequest,
      onRequestConsumed: () => setDeleteRequest(null),
      deletePending: deleteMany.isPending,
      onConfirmDelete: () => deleteMany.mutateAsync(selection),
    },
  };
}
