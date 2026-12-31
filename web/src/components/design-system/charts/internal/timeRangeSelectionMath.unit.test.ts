import {
  formatSelectionLabel,
  gestureIntent,
  plotXAtTime,
  selectionFromDrag,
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
    expect(
      selectionFromDrag({
        originX: 10,
        currentX: 60,
        clientSpan: 50,
        extent,
      }),
    ).toEqual({ startMs: 0, endMs: 500 });
    expect(
      selectionFromDrag({
        originX: -40,
        currentX: 400,
        clientSpan: 440,
        extent,
      }),
    ).toEqual({ startMs: 0, endMs: 1_000 });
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

  it("builds a bar extent only for ascending timestamps", () => {
    expect(
      timeExtentForKeys(
        ["2026-07-01T00:00:00Z", "2026-07-02T00:00:00Z"],
        (index) => index * 100,
        40,
      ),
    ).toEqual({
      startMs: Date.UTC(2026, 6, 1),
      endMs: Date.UTC(2026, 6, 3),
      startX: 0,
      endX: 140,
    });
    expect(
      timeExtentForKeys(
        [
          "2026-07-01T00:00:00Z",
          "2026-07-02T00:00:00Z",
          "2026-07-04T00:00:00Z",
        ],
        (index) => index * 100,
        40,
      ),
    ).toEqual({
      startMs: Date.UTC(2026, 6, 1),
      endMs: Date.UTC(2026, 6, 5),
      startX: 0,
      endX: 240,
    });
    expect(
      timeExtentForKeys(
        ["2026-07-01 15:04:00", "2026-07-01 18:30:00"],
        (index) => index * 100,
        40,
      ),
    ).toEqual({
      startMs: Date.UTC(2026, 6, 1, 15, 4),
      endMs: Date.UTC(2026, 6, 1, 21, 56),
      startX: 0,
      endX: 140,
    });
    expect(
      timeExtentForKeys(["latency", "cost"], (index) => index, 10),
    ).toBeNull();
    expect(
      timeExtentForKeys(["2026-07-01", "20241230"], (index) => index, 10),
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

  it("shows both years when a selection crosses a local year boundary", () => {
    expect(
      formatSelectionLabel(
        Date.UTC(2026, 6, 1, 15, 4),
        Date.UTC(2025, 6, 1, 15, 4),
        "UTC",
      ),
    ).toBe("Jul 1, 2025, 3:04 PM – Jul 1, 2026, 3:04 PM");
    expect(
      formatSelectionLabel(
        Date.UTC(2025, 0, 1, 7, 30),
        Date.UTC(2025, 0, 1, 8, 30),
        "America/Los_Angeles",
      ),
    ).toBe("Dec 31, 2024, 11:30 PM – Jan 1, 2025, 12:30 AM");
  });
});
