import { describe, expect, it, vi } from "vitest";

import {
  isSelectAllBannerVisible,
  resolveSelectionBarState,
  type CrossPageSelection,
} from "@/src/components/table/data-table-multi-select-actions/resolveSelectionBarState";

function selection(overrides: Partial<CrossPageSelection>): CrossPageSelection {
  return {
    selectAll: false,
    onSelectAll: vi.fn(),
    selectedCount: 0,
    pageSelectedCount: 0,
    pageSize: 50,
    pageIndex: 0,
    totalCount: null,
    hasNextPage: false,
    isApproximate: false,
    ...overrides,
  };
}

describe("isSelectAllBannerVisible", () => {
  it("offers select-all when the full first page is selected and more rows exist", () => {
    expect(
      isSelectAllBannerVisible(
        selection({
          totalCount: 500,
          selectedCount: 50,
          pageSelectedCount: 50,
        }),
      ),
    ).toBe(true);
  });

  it("stays hidden when the count is unknown and no further page is known", () => {
    expect(
      isSelectAllBannerVisible(
        selection({ selectedCount: 50, pageSelectedCount: 50 }),
      ),
    ).toBe(false);
  });

  it("stays hidden when every row already fits on the page", () => {
    expect(
      isSelectAllBannerVisible(
        selection({
          totalCount: 30,
          pageSize: 50,
          selectedCount: 30,
          pageSelectedCount: 30,
        }),
      ),
    ).toBe(false);
  });

  it("offers select-all from a more-pages signal while the count is still unknown", () => {
    expect(
      isSelectAllBannerVisible(
        selection({
          hasNextPage: true,
          selectedCount: 50,
          pageSelectedCount: 50,
        }),
      ),
    ).toBe(true);
  });

  it("stays hidden on a partial page, the last page, and any page after the first", () => {
    expect(
      isSelectAllBannerVisible(
        selection({
          hasNextPage: true,
          selectedCount: 10,
          pageSelectedCount: 10,
        }),
      ),
    ).toBe(false);
    expect(
      isSelectAllBannerVisible(
        selection({
          hasNextPage: false,
          totalCount: null,
          selectedCount: 50,
          pageSelectedCount: 50,
        }),
      ),
    ).toBe(false);
    expect(
      isSelectAllBannerVisible(
        selection({
          hasNextPage: true,
          pageIndex: 1,
          selectedCount: 50,
          pageSelectedCount: 50,
        }),
      ),
    ).toBe(false);
  });
});

describe("resolveSelectionBarState", () => {
  it("asks to select every matching row without a count", () => {
    const state = resolveSelectionBarState(
      selection({
        hasNextPage: true,
        selectedCount: 50,
        pageSelectedCount: 50,
        isApproximate: true,
      }),
    );
    expect(state?.selection).toMatchObject({
      status: "page",
      selectedCount: 50,
      total: { status: "matching" },
    });
  });

  it("shows a loading total after select-all until the lazy count resolves", () => {
    expect(
      resolveSelectionBarState(
        selection({
          selectAll: true,
          hasNextPage: true,
          selectedCount: 50,
          pageSelectedCount: 50,
        }),
      )?.selection,
    ).toEqual({ status: "all", total: { status: "loading" } });

    expect(
      resolveSelectionBarState(
        selection({
          selectAll: true,
          totalCount: 823,
          hasNextPage: true,
          selectedCount: 50,
          pageSelectedCount: 50,
        }),
      )?.selection,
    ).toEqual({ status: "all", total: { status: "exact", count: 823 } });
  });
});
