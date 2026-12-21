import { describe, expect, it } from "vitest";
import { shouldShowReportToc } from "./shouldShowReportToc";

describe("shouldShowReportToc", () => {
  it("hides when there are fewer than 2 items", () => {
    expect(
      shouldShowReportToc({
        itemCount: 0,
        scrollHeight: 2000,
        clientHeight: 800,
        verticalSpanPx: null,
      }),
    ).toBe(false);

    expect(
      shouldShowReportToc({
        itemCount: 1,
        scrollHeight: 2000,
        clientHeight: 800,
        verticalSpanPx: null,
      }),
    ).toBe(false);
  });

  it("hides when the scroll container does not overflow", () => {
    expect(
      shouldShowReportToc({
        itemCount: 5,
        scrollHeight: 800,
        clientHeight: 800,
        verticalSpanPx: 600,
      }),
    ).toBe(false);

    expect(
      shouldShowReportToc({
        itemCount: 5,
        scrollHeight: 802,
        clientHeight: 800,
        verticalSpanPx: 600,
      }),
    ).toBe(false);
  });

  it("shows when there are 3 or more items in a scrollable container", () => {
    expect(
      shouldShowReportToc({
        itemCount: 3,
        scrollHeight: 1200,
        clientHeight: 800,
        verticalSpanPx: 300,
      }),
    ).toBe(true);
  });

  it("shows 2 items only when they are sufficiently far apart vertically", () => {
    // Viewport 800px -> threshold is max(900, 800 * 1.25) = 1000px
    expect(
      shouldShowReportToc({
        itemCount: 2,
        scrollHeight: 1600,
        clientHeight: 800,
        verticalSpanPx: 950,
      }),
    ).toBe(false);

    expect(
      shouldShowReportToc({
        itemCount: 2,
        scrollHeight: 1600,
        clientHeight: 800,
        verticalSpanPx: 1000,
      }),
    ).toBe(true);

    // Smaller viewport 600px -> threshold floors at 900px
    expect(
      shouldShowReportToc({
        itemCount: 2,
        scrollHeight: 1600,
        clientHeight: 600,
        verticalSpanPx: 850,
      }),
    ).toBe(false);

    expect(
      shouldShowReportToc({
        itemCount: 2,
        scrollHeight: 1600,
        clientHeight: 600,
        verticalSpanPx: 900,
      }),
    ).toBe(true);

    expect(
      shouldShowReportToc({
        itemCount: 2,
        scrollHeight: 1600,
        clientHeight: 600,
        verticalSpanPx: null,
      }),
    ).toBe(false);
  });
});
