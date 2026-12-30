import { describe, expect, it } from "vitest";
import { layoutSessionTracePieces } from "./layoutSessionTracePieces";

describe("layoutSessionTracePieces", () => {
  it("keeps a trace that starts at the same time as the one before it", () => {
    const start = Date.parse("2026-03-14T14:00:00.000Z");
    const { pieces } = layoutSessionTracePieces(
      [
        { id: "first", name: "first", start, end: start + 60_000 },
        { id: "same", name: "same", start, end: start },
      ],
      0,
    );
    const traces = pieces.filter((piece) => piece.trace);
    expect(traces.map((piece) => piece.trace?.id)).toEqual(["first", "same"]);
  });

  it("starts idle time when the last overlapping trace finishes", () => {
    const start = new Date(2026, 2, 14, 14).getTime();
    const minute = 60_000;
    const { pieces } = layoutSessionTracePieces(
      [
        { id: "long", start, end: start + 10 * minute },
        { id: "nested", start: start + 2 * minute, end: start + 3 * minute },
        { id: "next", start: start + 15 * minute, end: start + 16 * minute },
      ],
      0,
    );

    expect(pieces.find((piece) => piece.idle)?.idle).toEqual({
      fromClock: "14:10",
      toClock: "14:15",
      durationLabel: "5m",
      fromPosition: 1,
      toPosition: 3,
    });
  });
});
