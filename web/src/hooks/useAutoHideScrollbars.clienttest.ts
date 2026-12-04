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

  it("marks a scrollbar-visible element while it scrolls and shortly after", () => {
    const scroller = document.createElement("div");
    scroller.className = "scrollbar-visible";
    const other = document.createElement("div");
    document.body.append(scroller, other);
    renderHook(() => useAutoHideScrollbars());

    scroller.dispatchEvent(new Event("scroll"));
    other.dispatchEvent(new Event("scroll"));
    expect(scroller.hasAttribute("data-scrolling")).toBe(true);
    expect(other.hasAttribute("data-scrolling")).toBe(false);

    vi.advanceTimersByTime(SCROLLBAR_HIDE_DELAY_MS - 1);
    scroller.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(SCROLLBAR_HIDE_DELAY_MS - 1);
    expect(scroller.hasAttribute("data-scrolling")).toBe(true);

    vi.advanceTimersByTime(1);
    expect(scroller.hasAttribute("data-scrolling")).toBe(false);
  });
});
