import { renderHook } from "@testing-library/react";
import type { FilterState } from "@langfuse/shared";
import { describe, expect, it, vi } from "vitest";
import { useTraceMatchingObservationIds } from "./useTraceMatchingObservationIds";

const mocks = vi.hoisted(() => ({ useQuery: vi.fn() }));

vi.mock("@/src/utils/api", () => ({
  api: { events: { listCursor: { useQuery: mocks.useQuery } } },
}));

const generations: FilterState = [
  {
    column: "type",
    type: "stringOptions",
    operator: "any of",
    value: ["GENERATION"],
  },
];

describe("useTraceMatchingObservationIds", () => {
  it("returns the open trace's matches only once one page holds them all", () => {
    mocks.useQuery.mockReturnValue({ data: undefined });
    const { result, rerender } = renderHook(() =>
      useTraceMatchingObservationIds({
        projectId: "project-1",
        traceId: "trace-1",
        filter: generations,
        searchQuery: null,
        searchType: [],
        enabled: true,
      }),
    );

    expect(result.current).toBeNull();
    expect(mocks.useQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({
        filter: [
          ...generations,
          {
            column: "traceId",
            type: "string",
            operator: "=",
            value: "trace-1",
          },
        ],
      }),
      { enabled: true },
    );

    const observations = [{ id: "generation-1" }, { id: "generation-2" }];
    mocks.useQuery.mockReturnValue({ data: { observations, hasMore: true } });
    rerender();
    expect(result.current).toBeNull();

    mocks.useQuery.mockReturnValue({ data: { observations, hasMore: false } });
    rerender();
    expect(result.current).toEqual(new Set(["generation-1", "generation-2"]));
  });
});
