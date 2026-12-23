// @vitest-environment node

import { describe, expect, it } from "vitest";
import type { FilterState } from "@langfuse/shared";
import type { ListEntry } from "@/src/features/navigate-detail-pages/DetailPageListsProvider";
import {
  stepsBetweenTraces,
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

const rootOff: FilterState = [
  {
    column: "isRootObservation",
    type: "boolean",
    operator: "=",
    value: false,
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
      previous: rows[0],
      next: rows[4],
    });
    expect(traceGroupedNeighbors(rows, "c1")).toEqual({
      previous: rows[2],
      next: undefined,
    });

    const oneTrace = [entry("a1", "trace-a"), entry("a2", "trace-a")];
    expect(traceGroupedNeighbors(oneTrace, "a1")).toBeNull();
    expect(traceGroupedNeighbors([entry("t1"), entry("t2")], "t1")).toBeNull();
    expect(traceGroupedNeighbors(rows, "missing")).toBeNull();
  });

  it("steps distinct traces in first-appearance order when rows interleave", () => {
    const rows = [
      entry("a1", "trace-a"),
      entry("b1", "trace-b"),
      entry("a2", "trace-a"),
      entry("b2", "trace-b"),
    ];

    expect(traceGroupedNeighbors(rows, "a1")).toEqual({
      previous: undefined,
      next: rows[1],
    });
    expect(traceGroupedNeighbors(rows, "a2")).toEqual({
      previous: undefined,
      next: rows[1],
    });
    expect(traceGroupedNeighbors(rows, "b1")).toEqual({
      previous: rows[0],
      next: undefined,
    });
    expect(traceGroupedNeighbors(rows, "b2")).toEqual({
      previous: rows[0],
      next: undefined,
    });
  });
});

describe("stepsBetweenTraces", () => {
  it("steps between traces unless the list is already root observations", () => {
    expect(stepsBetweenTraces([])).toBe(true);
    expect(stepsBetweenTraces(rootFilter)).toBe(false);
    expect(stepsBetweenTraces(rootOff)).toBe(true);
  });
});
