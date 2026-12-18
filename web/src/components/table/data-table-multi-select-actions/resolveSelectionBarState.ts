import type { SelectionBarProps } from "@/src/components/design-system/SelectionBar/SelectionBar";

/** The inputs the select-all offer and the selection pill share. */
export type CrossPageSelection = {
  selectAll: boolean;
  onSelectAll: () => void;
  /** Rows the user has selected, ignoring a cross-page select-all. */
  selectedCount: number;
  /** Selected rows on the current page. */
  pageSelectedCount: number;
  pageSize: number;
  pageIndex: number;
  totalCount: number | null;
  hasNextPage: boolean;
  /** The row count is not the affected-entity count, so labels say "matching". */
  isApproximate: boolean;
};

/** Every row of a first page that has more pages is selected, so selecting across pages is on offer. */
export function isSelectAllBannerVisible(
  selection: Pick<
    CrossPageSelection,
    | "pageIndex"
    | "pageSelectedCount"
    | "pageSize"
    | "totalCount"
    | "hasNextPage"
  >,
): boolean {
  if (selection.pageIndex !== 0 || selection.pageSelectedCount === 0) {
    return false;
  }
  if (selection.totalCount !== null) {
    return (
      selection.totalCount > selection.pageSize &&
      selection.pageSelectedCount ===
        Math.min(selection.pageSize, selection.totalCount)
    );
  }
  return (
    selection.hasNextPage && selection.pageSelectedCount === selection.pageSize
  );
}

export type ResolvedSelectionBarState = Pick<SelectionBarProps, "selection">;

export function resolveSelectionBarState(
  selection: CrossPageSelection,
): ResolvedSelectionBarState | null {
  if (selection.selectAll) {
    if (selection.isApproximate) {
      return { selection: { status: "all", total: { status: "matching" } } };
    }
    if (selection.totalCount === null) {
      return { selection: { status: "all", total: { status: "loading" } } };
    }
    return {
      selection: {
        status: "all",
        total: { status: "exact", count: selection.totalCount },
      },
    };
  }

  if (selection.selectedCount === 0) return null;

  if (isSelectAllBannerVisible(selection)) {
    const total =
      selection.isApproximate || selection.totalCount === null
        ? ({ status: "matching" } as const)
        : ({ status: "exact", count: selection.totalCount } as const);
    return {
      selection: {
        status: "page",
        selectedCount: selection.selectedCount,
        total,
        onSelectAll: selection.onSelectAll,
      },
    };
  }

  return {
    selection: {
      status: "partial",
      selectedCount: selection.selectedCount,
    },
  };
}
