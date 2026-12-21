import {
  formatSelectionLabel,
  gestureIntent,
  parseTimeSeriesKey,
  plotXAtTime,
  selectionFromDrag,
  timeAtPlotX,
  timeExtentForKeys,
  type TimeExtent,
} from "./timeRangeSelectionMath.pure";

const extent: TimeExtent = {
  startMs: 0,
  endMs: 1_000,
  startX: 10,
  endX: 110,
};

describe("time range selection", () => {
  it("maps pointer x into the domain and clamps past the plot", () => {
    expect(timeAtPlotX(extent, 10)).toBe(0);
    expect(timeAtPlotX(extent, 60)).toBe(500);
    expect(timeAtPlotX(extent, 110)).toBe(1_000);
    expect(timeAtPlotX(extent, -40)).toBe(0);
    expect(timeAtPlotX(extent, 400)).toBe(1_000);
    expect(plotXAtTime(extent, 500)).toBe(60);
    expect(plotXAtTime(extent, -100)).toBe(10);
    expect(plotXAtTime(extent, 5_000)).toBe(110);
  });

  it("ignores clicks and builds an ordered window from a long enough drag", () => {
    expect(
      selectionFromDrag({
        originX: 10,
        currentX: 19,
        clientSpan: 9,
        extent,
      }),
    ).toBeNull();
    expect(
      selectionFromDrag({
        originX: 80,
        currentX: 20,
        clientSpan: 60,
        extent,
      }),
    ).toEqual({ startMs: 100, endMs: 700 });
  });

  it("does not select when the domain is a single instant", () => {
    expect(
      selectionFromDrag({
        originX: 10,
        currentX: 80,
        clientSpan: 70,
        extent: { startMs: 50, endMs: 50, startX: 10, endX: 110 },
      }),
    ).toBeNull();
  });

  it("treats a horizontal drag as selection and a vertical drag as scrolling", () => {
    expect(gestureIntent(0, 0)).toBe("pending");
    expect(gestureIntent(6, 4)).toBe("pending");
    expect(gestureIntent(14, 4)).toBe("select");
    expect(gestureIntent(-18, 6)).toBe("select");
    expect(gestureIntent(4, 16)).toBe("scroll");
    expect(gestureIntent(10, 10)).toBe("select");
  });

  it("reads time-series bucket keys and rejects category labels", () => {
    expect(parseTimeSeriesKey("2026-07-01T15:04:00.000Z")).toBe(
      Date.UTC(2026, 6, 1, 15, 4),
    );
    expect(parseTimeSeriesKey("2026-07-01 15:04:00")).toBe(
      Date.UTC(2026, 6, 1, 15, 4),
    );
    expect(parseTimeSeriesKey("2026-07-01")).toBe(Date.UTC(2026, 6, 1));
    expect(parseTimeSeriesKey("gpt-4")).toBeNull();
    expect(parseTimeSeriesKey("20241230")).toBeNull();
  });

  it("builds a bar extent only for ascending timestamps", () => {
    expect(
      timeExtentForKeys(
        ["2026-07-01T00:00:00Z", "2026-07-02T00:00:00Z"],
        (index) => index * 100,
        40,
      ),
    ).toEqual({
      startMs: Date.UTC(2026, 6, 1),
      endMs: Date.UTC(2026, 6, 2),
      startX: 20,
      endX: 120,
    });
    expect(
      timeExtentForKeys(["latency", "cost"], (index) => index, 10),
    ).toBeNull();
    expect(
      timeExtentForKeys(
        ["2026-07-02T00:00:00Z", "2026-07-01T00:00:00Z"],
        (index) => index * 10,
        4,
      ),
    ).toBeNull();
  });

  it("formats a same-day range with one date and a longer range with both", () => {
    expect(
      formatSelectionLabel(
        Date.UTC(2026, 6, 1, 15, 4),
        Date.UTC(2026, 6, 1, 18, 30),
        "UTC",
      ),
    ).toBe("Jul 1, 3:04 PM – 6:30 PM");
    expect(
      formatSelectionLabel(
        Date.UTC(2026, 6, 3, 9, 12),
        Date.UTC(2026, 6, 1, 15, 4),
        "UTC",
      ),
    ).toBe("Jul 1, 3:04 PM – Jul 3, 9:12 AM");
  });
});
