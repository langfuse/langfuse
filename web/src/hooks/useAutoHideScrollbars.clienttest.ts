import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SCROLLBAR_HIDE_DELAY_MS,
  useAutoHideScrollbars,
} from "./useAutoHideScrollbars";

describe("useAutoHideScrollbars", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it("marks what scrolls while it scrolls and shortly after", () => {
    const scroller = document.createElement("div");
    const other = document.createElement("div");
    document.body.append(scroller, other);
    renderHook(() => useAutoHideScrollbars());

    scroller.dispatchEvent(new Event("scroll"));
    expect(scroller.hasAttribute("data-scrolling")).toBe(true);
    expect(other.hasAttribute("data-scrolling")).toBe(false);

    vi.advanceTimersByTime(SCROLLBAR_HIDE_DELAY_MS - 1);
    scroller.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(SCROLLBAR_HIDE_DELAY_MS - 1);
    expect(scroller.hasAttribute("data-scrolling")).toBe(true);

    vi.advanceTimersByTime(1);
    expect(scroller.hasAttribute("data-scrolling")).toBe(false);

    // A viewport scroll marks the root elements that style its scrollbar.
    document.dispatchEvent(new Event("scroll"));
    expect(document.documentElement.hasAttribute("data-scrolling")).toBe(true);
    expect(document.body.hasAttribute("data-scrolling")).toBe(true);

    vi.advanceTimersByTime(SCROLLBAR_HIDE_DELAY_MS);
    expect(document.documentElement.hasAttribute("data-scrolling")).toBe(false);
    expect(document.body.hasAttribute("data-scrolling")).toBe(false);
  });
});
