import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { type ReportTocItem } from "../fns/extractReportTocItems";
import { useShouldShowReportToc } from "./useShouldShowReportToc";

const sampleItems: ReportTocItem[] = [
  {
    kind: "heading",
    id: "report-heading-overview",
    text: "Overview",
    level: 2,
    preview: null,
  },
  {
    kind: "heading",
    id: "report-heading-root-cause",
    text: "Root cause",
    level: 3,
    preview: null,
  },
  {
    kind: "cta",
    id: "cta-edit-prompt",
    text: "Update the refund prompt",
    actionKind: "halo",
    preview: null,
  },
];

function createFixture({
  clientHeight,
  scrollHeight,
  items,
  itemSpacingPx = 400,
}: {
  clientHeight: number;
  scrollHeight: number;
  items: ReportTocItem[];
  itemSpacingPx?: number;
}) {
  const container = document.createElement("article");
  Object.defineProperty(container, "clientHeight", {
    configurable: true,
    value: clientHeight,
  });
  Object.defineProperty(container, "scrollHeight", {
    configurable: true,
    value: scrollHeight,
  });

  const sectionTargets = new Map<string, HTMLElement>();
  for (const [index, item] of items.entries()) {
    const el = document.createElement(item.kind === "cta" ? "section" : "h2");
    el.id = item.id;
    el.getBoundingClientRect = () =>
      ({
        top: index * itemSpacingPx,
        bottom: index * itemSpacingPx + 80,
        left: 0,
        right: 800,
        width: 800,
        height: 80,
        x: 0,
        y: index * itemSpacingPx,
        toJSON: () => ({}),
      }) as DOMRect;
    sectionTargets.set(item.id, el);
  }

  return { container, sectionTargets };
}

describe("useShouldShowReportToc", () => {
  it("hides when there are fewer than 2 items or the container does not overflow", () => {
    const singleItem = createFixture({
      clientHeight: 800,
      scrollHeight: 2000,
      items: sampleItems.slice(0, 1),
    });
    const nonScrollable = createFixture({
      clientHeight: 800,
      scrollHeight: 802,
      items: sampleItems,
    });

    const { result: singleResult } = renderHook(() =>
      useShouldShowReportToc(
        { current: singleItem.container },
        { current: singleItem.sectionTargets },
        sampleItems.slice(0, 1),
        "doc-1",
      ),
    );
    const { result: nonScrollableResult } = renderHook(() =>
      useShouldShowReportToc(
        { current: nonScrollable.container },
        { current: nonScrollable.sectionTargets },
        sampleItems,
        "doc-1",
      ),
    );

    expect(singleResult.current).toBe(false);
    expect(nonScrollableResult.current).toBe(false);
  });

  it("shows when there are 3 or more items in a scrollable container", () => {
    const scrollable = createFixture({
      clientHeight: 800,
      scrollHeight: 1200,
      items: sampleItems,
    });

    const { result } = renderHook(() =>
      useShouldShowReportToc(
        { current: scrollable.container },
        { current: scrollable.sectionTargets },
        sampleItems,
        "doc-1",
      ),
    );

    expect(result.current).toBe(true);
  });

  it("shows 2 items only when they are sufficiently far apart vertically", () => {
    const twoItems = sampleItems.slice(0, 2);

    // Viewport 800px -> threshold is max(900, 800 * 1.25) = 1000px
    const closeAt800 = createFixture({
      clientHeight: 800,
      scrollHeight: 1600,
      items: twoItems,
      itemSpacingPx: 950,
    });
    const farAt800 = createFixture({
      clientHeight: 800,
      scrollHeight: 1600,
      items: twoItems,
      itemSpacingPx: 1000,
    });
    // Smaller viewport 600px -> threshold floors at 900px
    const closeAt600 = createFixture({
      clientHeight: 600,
      scrollHeight: 1600,
      items: twoItems,
      itemSpacingPx: 850,
    });
    const farAt600 = createFixture({
      clientHeight: 600,
      scrollHeight: 1600,
      items: twoItems,
      itemSpacingPx: 900,
    });

    expect(
      renderHook(() =>
        useShouldShowReportToc(
          { current: closeAt800.container },
          { current: closeAt800.sectionTargets },
          twoItems,
          "doc-1",
        ),
      ).result.current,
    ).toBe(false);
    expect(
      renderHook(() =>
        useShouldShowReportToc(
          { current: farAt800.container },
          { current: farAt800.sectionTargets },
          twoItems,
          "doc-1",
        ),
      ).result.current,
    ).toBe(true);
    expect(
      renderHook(() =>
        useShouldShowReportToc(
          { current: closeAt600.container },
          { current: closeAt600.sectionTargets },
          twoItems,
          "doc-1",
        ),
      ).result.current,
    ).toBe(false);
    expect(
      renderHook(() =>
        useShouldShowReportToc(
          { current: farAt600.container },
          { current: farAt600.sectionTargets },
          twoItems,
          "doc-1",
        ),
      ).result.current,
    ).toBe(true);
  });
});
