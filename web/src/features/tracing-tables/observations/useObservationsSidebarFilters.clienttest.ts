import { act, renderHook } from "@testing-library/react";
import { type FilterState } from "@langfuse/shared";
import { describe, expect, it, vi } from "vitest";
import {
  getObservationsFilterConfig,
  OBSERVATION_COLUMN_TO_BACKEND_KEY,
} from "@/src/features/filters/config/observations-config";
import { transformFiltersForBackend } from "@/src/features/filters/lib/filter-transform";
import {
  type ObservationFilterScope,
  useObservationsSidebarFilters,
} from "./useObservationsSidebarFilters";

vi.mock(import("use-query-params"), async (importOriginal) => ({
  ...(await importOriginal()),
  useQueryParam: () => [undefined, () => {}],
}));

const config = getObservationsFilterConfig();

function renderFilters(scope: ObservationFilterScope) {
  return renderHook(() => {
    const sidebar = useObservationsSidebarFilters(
      config,
      {},
      { stateLocation: "memory" },
      scope,
    );
    const typeFilters = transformFiltersForBackend(
      sidebar.effectiveFilterState,
      OBSERVATION_COLUMN_TO_BACKEND_KEY,
    ).filter((filter) => filter.column === "type");
    return { typeFilters, setFilterState: sidebar.setFilterState };
  });
}

describe("observations request type filters", () => {
  it.each([{ promptName: "support" }, { promptVersion: 2 }])(
    "includes SPAN in the effective type filter for %j",
    (scope) => {
      const { result } = renderFilters({ ...scope, hasSavedView: false });
      expect(result.current.typeFilters).toEqual([
        {
          column: "type",
          type: "stringOptions",
          operator: "any of",
          value: expect.arrayContaining(["GENERATION", "SPAN"]),
        },
      ]);
    },
  );

  it("does not set a type filter for unscoped tables or saved views", () => {
    expect(
      renderFilters({ hasSavedView: false }).result.current.typeFilters,
    ).toEqual([]);
    expect(
      renderFilters({ promptName: "support", hasSavedView: true }).result
        .current.typeFilters,
    ).toEqual([]);
  });

  it("preserves an explicit user type selection", () => {
    const { result } = renderFilters({
      promptName: "support",
      hasSavedView: false,
    });
    const explicit: FilterState = [
      {
        column: "type",
        type: "stringOptions",
        operator: "any of",
        value: ["TOOL"],
      },
    ];
    act(() => result.current.setFilterState(explicit, { origin: "user" }));
    expect(result.current.typeFilters).toEqual(explicit);
  });
});
