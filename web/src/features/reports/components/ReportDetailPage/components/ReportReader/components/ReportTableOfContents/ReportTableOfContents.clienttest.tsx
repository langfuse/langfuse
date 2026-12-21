import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { type ReportTocItem } from "../../fns/extractReportTocItems";
import { useIsScrollable } from "../../hooks/useIsScrollable";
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
}: {
  clientHeight: number;
  scrollHeight: number;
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

  for (const [index, item] of sampleItems.entries()) {
    const el = document.createElement(item.kind === "cta" ? "section" : "h2");
    el.id = item.id;
    el.getBoundingClientRect = () =>
      ({
        top: index * 400,
        bottom: index * 400 + 80,
        left: 0,
        right: 800,
        width: 800,
        height: 80,
        x: 0,
        y: index * 400,
        toJSON: () => ({}),
      }) as DOMRect;
    container.appendChild(el);
  }

  return container;
}

describe("ReportTableOfContents", () => {
  it("reports non-scrollable containers as not scrollable so the reader hides the TOC", () => {
    const nonScrollable = createScrollContainer({
      clientHeight: 800,
      scrollHeight: 600,
    });
    const scrollable = createScrollContainer({
      clientHeight: 600,
      scrollHeight: 1400,
    });

    const { result: hiddenResult } = renderHook(() =>
      useIsScrollable({ current: nonScrollable }, "doc-1"),
    );
    const { result: visibleResult } = renderHook(() =>
      useIsScrollable({ current: scrollable }, "doc-1"),
    );

    expect(hiddenResult.current).toBe(false);
    expect(visibleResult.current).toBe(true);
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
