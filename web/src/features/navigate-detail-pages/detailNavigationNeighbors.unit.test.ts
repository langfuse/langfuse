// @vitest-environment node

import { describe, expect, it } from "vitest";
import type { FilterState } from "@langfuse/shared";
import type { ListEntry } from "@/src/features/navigate-detail-pages/DetailPageListsProvider";
import {
  observationNavigationGroup,
  traceGroupedNeighbors,
} from "@/src/features/navigate-detail-pages/detailNavigationNeighbors";

const entry = (id: string, traceId?: string): ListEntry => ({
  id,
  params: traceId ? { traceId } : undefined,
  navigationGroup: traceId,
});

const rootFilter: FilterState = [
  {
    column: "isRootObservation",
    type: "boolean",
    operator: "=",
    value: true,
  },
];

describe("traceGroupedNeighbors", () => {
  it("jumps to the next distinct trace and keeps observation steps for one trace", () => {
    const rows = [
      entry("a1", "trace-a"),
      entry("a2", "trace-a"),
      entry("b1", "trace-b"),
      entry("b2", "trace-b"),
      entry("c1", "trace-c"),
    ];

    expect(traceGroupedNeighbors(rows, "a2")).toEqual({
      previous: undefined,
      next: rows[2],
    });
    expect(traceGroupedNeighbors(rows, "b1")).toEqual({
      previous: rows[1],
      next: rows[4],
    });
    expect(traceGroupedNeighbors(rows, "c1")).toEqual({
      previous: rows[3],
      next: undefined,
    });

    const oneTrace = [entry("a1", "trace-a"), entry("a2", "trace-a")];
    expect(traceGroupedNeighbors(oneTrace, "a1")).toBeNull();
    expect(traceGroupedNeighbors([entry("t1"), entry("t2")], "t1")).toBeNull();
    expect(traceGroupedNeighbors(rows, "missing")).toBeNull();
  });
});

describe("observationNavigationGroup", () => {
  it("groups by trace unless the list is already root observations", () => {
    expect(observationNavigationGroup("trace-a", [])).toBe("trace-a");
    expect(observationNavigationGroup("trace-a", rootFilter)).toBeUndefined();
    expect(observationNavigationGroup("", [])).toBeUndefined();
    expect(observationNavigationGroup(null, [])).toBeUndefined();
  });
});
