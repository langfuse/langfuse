import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { type ReportTocItem } from "../../fns/extractReportTocItems";
import { useShouldShowReportToc } from "../../hooks/useShouldShowReportToc";
import { ReportTableOfContents } from "./ReportTableOfContents";

const sampleItems: ReportTocItem[] = [
  {
    kind: "heading",
    id: "report-heading-overview",
    text: "Overview",
    level: 2,
    preview: "Summary of production latency changes.",
  },
  {
    kind: "heading",
    id: "report-heading-root-cause",
    text: "Root cause",
    level: 3,
    preview: "Terminal not_found responses were retried.",
  },
  {
    kind: "cta",
    id: "cta-edit-prompt",
    text: "Update the refund prompt",
    actionKind: "halo",
    preview: "Draft support/refund-v2 and add an evaluator.",
  },
];

function createScrollContainer({
  clientHeight,
  scrollHeight,
  items = sampleItems,
  itemSpacingPx = 400,
}: {
  clientHeight: number;
  scrollHeight: number;
  items?: ReportTocItem[];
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
  container.scrollTo = vi.fn();
  container.getBoundingClientRect = () =>
    ({
      top: 0,
      bottom: clientHeight,
      left: 0,
      right: 800,
      width: 800,
      height: clientHeight,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;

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
    container.appendChild(el);
  }

  return container;
}

describe("ReportTableOfContents", () => {
  it("evaluates scrollability and two-item spacing through useShouldShowReportToc", () => {
    const nonScrollable = createScrollContainer({
      clientHeight: 800,
      scrollHeight: 600,
    });
    const scrollableThreeItems = createScrollContainer({
      clientHeight: 600,
      scrollHeight: 1400,
    });
    const twoItems = sampleItems.slice(0, 2);
    const twoCloseItems = createScrollContainer({
      clientHeight: 800,
      scrollHeight: 1600,
      items: twoItems,
      itemSpacingPx: 400,
    });
    const twoFarItems = createScrollContainer({
      clientHeight: 800,
      scrollHeight: 2000,
      items: twoItems,
      itemSpacingPx: 1100,
    });

    const { result: hiddenNonScrollable } = renderHook(() =>
      useShouldShowReportToc({ current: nonScrollable }, sampleItems, "doc-1"),
    );
    const { result: visibleThree } = renderHook(() =>
      useShouldShowReportToc(
        { current: scrollableThreeItems },
        sampleItems,
        "doc-1",
      ),
    );
    const { result: hiddenTwoClose } = renderHook(() =>
      useShouldShowReportToc({ current: twoCloseItems }, twoItems, "doc-1"),
    );
    const { result: visibleTwoFar } = renderHook(() =>
      useShouldShowReportToc({ current: twoFarItems }, twoItems, "doc-1"),
    );

    expect(hiddenNonScrollable.current).toBe(false);
    expect(visibleThree.current).toBe(true);
    expect(hiddenTwoClose.current).toBe(false);
    expect(visibleTwoFar.current).toBe(true);
  });

  it("shows floating preview on hover and scrolls to CTA sections on click", () => {
    const container = createScrollContainer({
      clientHeight: 600,
      scrollHeight: 1400,
    });

    render(
      <ReportTableOfContents
        items={sampleItems}
        scrollContainerRef={{ current: container }}
      />,
    );

    const ctaLink = screen.getByRole("link", {
      name: "Update the refund prompt",
    });
    const ctaBar = ctaLink.querySelector("[data-toc-kind='cta']");
    expect(ctaBar).not.toBeNull();

    fireEvent.mouseEnter(ctaLink);
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent("Ask Halo");
    expect(tooltip).toHaveTextContent("Update the refund prompt");
    expect(tooltip).toHaveTextContent(
      "Draft support/refund-v2 and add an evaluator.",
    );

    fireEvent.click(ctaLink);
    expect(ctaLink).toHaveAttribute("aria-current", "location");
    expect(container.scrollTo).toHaveBeenCalledWith({
      top: 776,
      behavior: "smooth",
    });

    fireEvent.mouseLeave(
      screen.getByRole("navigation", { name: "Table of contents" }),
    );
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
