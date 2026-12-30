import { useState } from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { type FilterState } from "@langfuse/shared";
import {
  useWidgetFilters,
  WIDGET_FILTER_DEBOUNCE_MS,
} from "./useWidgetFilters";

const userFilter = (value: string): FilterState => [
  { column: "user", type: "string", operator: "=", value },
];

afterEach(() => {
  vi.useRealTimers();
});

it("holds the previous filters during an edit and applies direct sets at once", () => {
  vi.useFakeTimers();
  const { result } = renderHook(() => {
    const [currentFilters, setCurrentFilters] = useState(userFilter("bob"));
    return {
      currentFilters,
      setCurrentFilters,
      ...useWidgetFilters(currentFilters, setCurrentFilters),
    };
  });

  // Each edit restarts the pause, so the widgets never see "a" or "an".
  for (const value of ["a", "an", "ann"]) {
    act(() => result.current.onFiltersEdit(userFilter(value)));
    act(() => vi.advanceTimersByTime(WIDGET_FILTER_DEBOUNCE_MS - 1));
    expect(result.current.currentFilters).toEqual(userFilter(value));
    expect(result.current.widgetFilters).toEqual(userFilter("bob"));
  }

  act(() => vi.advanceTimersByTime(1));
  expect(result.current.widgetFilters).toEqual(userFilter("ann"));

  // Saved filters and the URL change the current filters without an edit.
  act(() => result.current.setCurrentFilters(userFilter("saved")));
  expect(result.current.widgetFilters).toEqual(userFilter("saved"));
});
