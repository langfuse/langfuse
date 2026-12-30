import { describe, expect, it } from "vitest";
import type { Observation } from "../../domain/observations";
import { orderObservations } from "./ordering";

describe("orderObservations", () => {
  const observation = (
    id: string,
    startSecond: number,
    parentObservationId: string | null = null,
  ) =>
    ({
      id,
      parentObservationId,
      startTime: new Date(Date.UTC(2026, 0, 1, 12, 0, startSecond)),
    }) as Observation;

  it("walks the tree depth first with roots and siblings by start time", () => {
    // Span A starts first, but its generation starts after span B's.
    const ordered = orderObservations([
      observation("g2", 2, "B"),
      observation("B", 1),
      observation("g1", 5, "A"),
      observation("A", 0),
    ]);
    expect(ordered.map(({ id, nestingLevel }) => [id, nestingLevel])).toEqual([
      ["A", 0],
      ["g1", 1],
      ["B", 0],
      ["g2", 1],
    ]);
  });

  it("keeps the earliest row per id and roots rows without a known parent", () => {
    const ordered = orderObservations([
      observation("x", 3),
      observation("x", 1),
      observation("orphan", 2, "missing"),
    ]);
    expect(ordered.map(({ nestingLevel }) => nestingLevel)).toEqual([0, 0]);
    expect(
      ordered.map(({ id, startTime }) => [id, startTime.getUTCSeconds()]),
    ).toEqual([
      ["x", 1],
      ["orphan", 2],
    ]);
  });

  it("keeps rows that share ids across traces under their own trace's parents", () => {
    const inTrace = (traceId: string, row: Observation) => ({
      ...row,
      traceId,
    });
    // "span" exists only in the first trace, so the second trace's tool is a root.
    const ordered = orderObservations([
      inTrace("t2", observation("gen", 11, "root")),
      inTrace("t1", observation("gen", 2, "span")),
      inTrace("t2", observation("tool", 12, "span")),
      inTrace("t1", observation("span", 1, "root")),
      inTrace("t2", observation("root", 10)),
      inTrace("t1", observation("root", 0)),
    ]);
    expect(
      ordered.map(({ traceId, id, nestingLevel }) => [
        traceId,
        id,
        nestingLevel,
      ]),
    ).toEqual([
      ["t1", "root", 0],
      ["t1", "span", 1],
      ["t1", "gen", 2],
      ["t2", "root", 0],
      ["t2", "gen", 1],
      ["t2", "tool", 0],
    ]);
  });
});
