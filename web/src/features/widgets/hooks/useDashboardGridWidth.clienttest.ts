import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDashboardGridWidth } from "./useDashboardGridWidth";

const LARGE_WIDTH_JUMP_PX = 24;
const SCROLLBAR_FLIP_MAX_PX = 48;
const WIDTH_HYSTERESIS_MS = 1000;
const SIDEBAR_JUMP_PX = 156;

let notify: (() => void) | null = null;

class FakeResizeObserver {
  constructor(callback: () => void) {
    notify = callback;
  }
  observe() {}
  disconnect() {
    notify = null;
  }
}

function mount(width: number) {
  const element = { clientWidth: width } as HTMLDivElement;
  const hook = renderHook(() => useDashboardGridWidth());
  act(() => {
    hook.result.current.ref(element);
  });
  return { element, hook };
}

function resize(element: { clientWidth: number }, width: number, at: number) {
  element.clientWidth = width;
  vi.setSystemTime(at);
  act(() => {
    notify?.();
  });
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.useFakeTimers();
  vi.setSystemTime(0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useDashboardGridWidth", () => {
  it("publishes the first width and a sidebar-sized jump immediately", () => {
    const { element, hook } = mount(800);
    expect(hook.result.current.width).toBe(800);
    expect(hook.result.current.rowHeight).toBe(58);

    resize(element, 800 + LARGE_WIDTH_JUMP_PX, 50);
    expect(hook.result.current.width).toBe(800 + LARGE_WIDTH_JUMP_PX);

    resize(element, 800, 80);
    expect(hook.result.current.width).toBe(800);

    const widened = 800 + SIDEBAR_JUMP_PX;
    resize(element, widened, 100);
    expect(hook.result.current.width).toBe(widened);

    resize(element, 800, 140);
    expect(hook.result.current.width).toBe(800);

    resize(element, widened, 180);
    expect(hook.result.current.width).toBe(widened);
  });

  it("holds a scrollbar-sized change for the trailing settle", () => {
    const { element, hook } = mount(1000);
    const narrowed = 1000 - (LARGE_WIDTH_JUMP_PX - 1);

    resize(element, narrowed, 20);
    expect(hook.result.current.width).toBe(1000);

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(hook.result.current.width).toBe(narrowed);
  });

  it("settles a large A-B-A flip on the narrower width", () => {
    const wide = 1000;
    const narrow = wide - SCROLLBAR_FLIP_MAX_PX;
    const { element, hook } = mount(wide);

    resize(element, narrow, 30);
    expect(hook.result.current.width).toBe(narrow);

    resize(element, wide, 240);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(hook.result.current.width).toBe(narrow);

    resize(element, wide, 240 + WIDTH_HYSTERESIS_MS);
    expect(hook.result.current.width).toBe(wide);
  });
});
