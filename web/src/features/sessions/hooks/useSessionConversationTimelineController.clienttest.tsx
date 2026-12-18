import { act, fireEvent, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSessionConversationTimelineController } from "./useSessionConversationTimelineController";
import { type EventSessionTrace } from "@/src/features/sessions/sessionDetailPageTypes";
import { getScrollSpyAnchor } from "@/src/hooks/useVirtualizedScrollSpy";

const { feedRef, virtualizer } = vi.hoisted(() => ({
  feedRef: { current: null as HTMLDivElement | null },
  virtualizer: {
    scrollOffset: 0,
    getTotalSize: (): number => 10_000,
    getOffsetForIndex: (index: number) => [index * 100],
    get measurementsCache() {
      return Array.from({ length: 100 }, (_, index) => ({
        start: index * 100,
      }));
    },
    getVirtualItems: () => [
      { index: 0, start: 0, end: 100 },
      { index: 1, start: 100, end: 200 },
      { index: 2, start: 200, end: 10_000 },
    ],
  },
}));

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: () => virtualizer,
}));
vi.mock("@/src/hooks/useElementSize.pure", () => ({
  useElementSize: () => [feedRef, { height: 500 }],
}));

const trace = {
  id: "trace",
  name: "Trace",
  timestamp: new Date(0),
  environment: "production",
  userId: null,
  observationCount: 1,
  latencyMs: 1000,
  scores: [],
} satisfies EventSessionTrace;

beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockReturnValue({
      matches: true,
      media: "(prefers-reduced-motion: reduce)",
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  );
});

afterEach(() => {
  feedRef.current = null;
  virtualizer.scrollOffset = 0;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

function createMeasuredFeed() {
  const feed = document.createElement("div");
  feedRef.current = feed;
  Object.defineProperty(feed, "clientHeight", {
    value: 500,
    configurable: true,
  });
  feed.getBoundingClientRect = () => new DOMRect(0, 200, 100, 500);
  feed.scrollTo = vi.fn((options?: ScrollToOptions | number) => {
    if (typeof options !== "object") return;
    feed.scrollTop = options.top ?? 0;
    virtualizer.scrollOffset = feed.scrollTop;
  });
  return feed;
}

function appendMeasuredRow(
  feed: HTMLDivElement,
  itemId: string,
  rowId: string,
  top: number,
) {
  const entry = document.createElement("div");
  entry.dataset.sessionTraceId = trace.id;
  entry.dataset.sessionItemId = itemId;
  const row = document.createElement("div");
  row.dataset.sessionTranscriptRowId = rowId;
  row.getBoundingClientRect = () =>
    new DOMRect(0, 200 + top - feed.scrollTop, 100, 100);
  entry.append(row);
  feed.append(entry);
  return row;
}

describe("useSessionConversationTimelineController", () => {
  it("highlights the whole tool group for group selection, but only the row for individual selection", () => {
    const feed = createMeasuredFeed();
    const row = appendMeasuredRow(feed, "trace:0", "0:0", 700);
    const entry = row.parentElement!;
    const group = document.createElement("div");
    group.dataset.sessionToolGroupId = "0:0";
    group.getBoundingClientRect = () =>
      new DOMRect(0, 200 + 700 - feed.scrollTop, 100, 200);
    const secondRow = document.createElement("div");
    secondRow.dataset.sessionTranscriptRowId = "0:1";
    group.append(row, secondRow);
    entry.append(group);
    const { result } = renderHook(() =>
      useSessionConversationTimelineController([{ trace, itemId: "trace:0" }]),
    );
    act(() => result.current.onSelect(0, undefined, "0:0", "0:0"));
    expect(feed.scrollTop).toBe(600);
    expect(group).toHaveAttribute("data-session-navigation-highlight");
    expect(row).not.toHaveAttribute("data-session-navigation-highlight");
    expect(secondRow).not.toHaveAttribute("data-session-navigation-highlight");
    act(() => result.current.onSelect(0, undefined, "0:0"));
    expect(group).not.toHaveAttribute("data-session-navigation-highlight");
    expect(row).toHaveAttribute("data-session-navigation-highlight");
    expect(secondRow).not.toHaveAttribute("data-session-navigation-highlight");
  });

  it.each(["message", "tool", "thread"] as const)(
    "highlights the %s as it enters the viewport, restarts on repeat selection, and clears on expiry or unmount",
    async (targetType) => {
      vi.useFakeTimers({
        toFake: [
          "setTimeout",
          "clearTimeout",
          "requestAnimationFrame",
          "cancelAnimationFrame",
          "performance",
        ],
      });
      vi.mocked(window.matchMedia).mockReturnValue({
        ...window.matchMedia("(prefers-reduced-motion: reduce)"),
        matches: false,
      });
      const feed = createMeasuredFeed();
      const row = appendMeasuredRow(feed, "trace:0", "0:0", 700);
      row.dataset.sessionObservationId = "tool";
      const target = targetType === "thread" ? row.parentElement! : row;
      row.parentElement!.getBoundingClientRect = () =>
        new DOMRect(0, 200 - feed.scrollTop, 100, 800);
      const { result, unmount } = renderHook(() =>
        useSessionConversationTimelineController([
          { trace, itemId: "trace:0" },
        ]),
      );
      const observationId = targetType === "tool" ? "tool" : undefined;
      const rowId = targetType === "message" ? "0:0" : undefined;
      act(() => result.current.onSelect(0, observationId, rowId));
      if (targetType !== "thread") {
        expect(target).not.toHaveAttribute("data-session-navigation-highlight");
      }
      await act(async () => await vi.advanceTimersByTimeAsync(96));
      expect(feed.querySelector("[data-session-navigation-highlight]")).toBe(
        target,
      );
      if (targetType !== "thread") {
        expect(feed.scrollTop).toBeLessThan(600);
      }
      act(() => result.current.onSelect(0, observationId, rowId));
      await act(async () => await vi.advanceTimersByTimeAsync(900));
      expect(target).toHaveAttribute("data-session-navigation-highlight");
      await act(async () => await vi.advanceTimersByTimeAsync(650));
      expect(target).not.toHaveAttribute("data-session-navigation-highlight");
      act(() => result.current.onSelect(0, observationId, rowId));
      expect(target).toHaveAttribute("data-session-navigation-highlight");
      unmount();
      expect(target).not.toHaveAttribute("data-session-navigation-highlight");
    },
  );

  it.each([
    { initialTop: 0, frameMs: 16 },
    { initialTop: 9_500, frameMs: 16 },
    { initialTop: 0, frameMs: 600 },
  ])(
    "smoothly approaches a distant unmounted entry from $initialTop px with $frameMs ms frames and integer scroll positions",
    async ({ initialTop, frameMs }) => {
      vi.useFakeTimers({
        toFake: [
          "setTimeout",
          "clearTimeout",
          "requestAnimationFrame",
          "cancelAnimationFrame",
          "performance",
        ],
      });
      if (frameMs > 16) {
        vi.spyOn(window, "requestAnimationFrame").mockImplementation(
          (callback) =>
            window.setTimeout(() => callback(performance.now()), frameMs),
        );
        vi.spyOn(window, "cancelAnimationFrame").mockImplementation((frame) =>
          window.clearTimeout(frame),
        );
      }
      vi.mocked(window.matchMedia).mockReturnValue({
        ...window.matchMedia("(prefers-reduced-motion: reduce)"),
        matches: false,
      });
      const feed = createMeasuredFeed();
      feed.scrollTop = initialTop;
      feed.scrollTo = vi.fn((options?: ScrollToOptions | number) => {
        if (typeof options !== "object") return;
        feed.scrollTop = Math.round(options.top ?? 0);
        virtualizer.scrollOffset = feed.scrollTop;
      });
      const traces = Array.from({ length: 80 }, (_, index) => ({
        trace,
        itemId: `trace:${index}`,
      }));
      const { result, rerender } = renderHook(() =>
        useSessionConversationTimelineController(traces),
      );
      act(() => result.current.onSelect(79, undefined, "79:0"));
      expect(feed.scrollTop).toBe(initialTop);
      await act(
        async () => await vi.advanceTimersByTimeAsync(Math.max(64, frameMs)),
      );
      expect(feed.scrollTop).toBeGreaterThan(Math.min(initialTop, 7_800));
      expect(feed.scrollTop).toBeLessThan(Math.max(initialTop, 7_800));
      expect(result.current.activeItemId).toBe("trace:79");

      const row = appendMeasuredRow(feed, "trace:79", "79:0", 8_500);
      await act(async () => await vi.advanceTimersByTimeAsync(64));
      row.getBoundingClientRect = () =>
        new DOMRect(0, 200 + 8_800 - feed.scrollTop, 100, 100);
      await act(async () => await vi.advanceTimersByTimeAsync(3_500));
      expect(feed.scrollTop).toBe(8_700);
      virtualizer.scrollOffset = 0;
      rerender();
      expect(result.current.activeItemId).toBe("trace:1");
    },
  );

  it("aligns rows with 20% of the scroll viewport in offset containers with reduced motion", () => {
    const feed = createMeasuredFeed();
    feed.scrollTop = 100;
    appendMeasuredRow(feed, "trace:0", "0:0", 700);
    const { result } = renderHook(() =>
      useSessionConversationTimelineController([{ trace, itemId: "trace:0" }]),
    );
    act(() => result.current.onSelect(0, undefined, "0:0"));
    expect(feed.scrollTop).toBe(600);
  });

  it("corrects navigation and recomputes the scroll-spy anchor when the viewport resizes", async () => {
    const feed = createMeasuredFeed();
    appendMeasuredRow(feed, "trace:2", "2:0", 140);
    const { result, rerender } = renderHook(() =>
      useSessionConversationTimelineController([
        { trace, itemId: "trace:0" },
        { trace, itemId: "trace:2" },
      ]),
    );
    act(() => result.current.onSelect(1, undefined, "2:0"));
    expect(result.current.activeItemId).toBe("trace:2");
    expect(feed.scrollTop).toBe(40);
    Object.defineProperty(feed, "clientHeight", { value: 300 });
    rerender();
    await waitFor(() => expect(feed.scrollTop).toBe(80));
    await act(
      async () =>
        await new Promise((resolve) => window.setTimeout(resolve, 300)),
    );
    virtualizer.scrollOffset = 0;
    rerender();
    expect(result.current.activeItemId).toBe("trace:0");
  });

  it("keeps an unreachable boundary entry selected until scrolling past the buffer and releases it on resize", async () => {
    const feed = createMeasuredFeed();
    Object.defineProperty(feed, "clientHeight", {
      value: 800,
      configurable: true,
    });
    appendMeasuredRow(feed, "trace:0", "0:0", 0);
    const { result, rerender } = renderHook(() =>
      useSessionConversationTimelineController([
        { trace, itemId: "trace:0" },
        { trace, itemId: "trace:2" },
      ]),
    );
    act(() => result.current.onSelect(0));
    await act(
      async () =>
        await new Promise((resolve) => window.setTimeout(resolve, 300)),
    );
    fireEvent.wheel(feed);
    expect(result.current.activeItemId).toBe("trace:0");
    feed.scrollTop = 80;
    fireEvent.scroll(feed);
    expect(result.current.activeItemId).toBe("trace:0");
    feed.scrollTop = 81;
    fireEvent.scroll(feed);
    expect(result.current.activeItemId).toBe("trace:2");
    feed.scrollTop = 0;
    act(() => result.current.onSelect(0));
    await act(
      async () =>
        await new Promise((resolve) => window.setTimeout(resolve, 300)),
    );
    expect(result.current.activeItemId).toBe("trace:0");
    Object.defineProperty(feed, "clientHeight", { value: 300 });
    feed.scrollTop = 100;
    virtualizer.scrollOffset = 100;
    rerender();
    expect(result.current.activeItemId).toBe("trace:2");
  });

  it("uses content starts rather than clamped scroll offsets at the natural bottom", () => {
    const feed = createMeasuredFeed();
    appendMeasuredRow(feed, "trace:2", "2:0", 9_750);
    vi.spyOn(virtualizer, "getOffsetForIndex").mockReturnValue([9_500]);
    vi.spyOn(virtualizer, "measurementsCache", "get").mockReturnValue([
      { start: 0 },
      { start: 9_700 },
      { start: 10_000 },
    ]);
    const { result } = renderHook(() =>
      useSessionConversationTimelineController([
        { trace, itemId: "trace:0" },
        { trace, itemId: "trace:2" },
      ]),
    );
    act(() => result.current.onSelect(1));
    expect(
      getScrollSpyAnchor({
        scrollOffset: feed.scrollTop,
        viewportHeight: 500,
        totalSize: 10_000,
        endTransitionRatio: 0.2,
        viewportInset: 100,
      }),
    ).toBeCloseTo(9_700);
  });

  it("lets the latest click win when an earlier row mounts later", async () => {
    const feed = createMeasuredFeed();
    const { result } = renderHook(() =>
      useSessionConversationTimelineController([
        { trace, itemId: "trace:0" },
        { trace, itemId: "trace:2" },
      ]),
    );
    act(() => result.current.onSelect(0, "generation", "0:0"));
    appendMeasuredRow(feed, "trace:2", "2:0", 150);
    act(() => result.current.onSelect(1, undefined, "2:0"));
    appendMeasuredRow(feed, "trace:0", "0:0", 40);
    await waitFor(() => expect(feed.scrollTop).toBe(50));
    await act(
      async () =>
        await new Promise((resolve) => window.setTimeout(resolve, 180)),
    );
    expect(feed.scrollTop).toBe(50);
    expect(result.current.activeItemId).toBe("trace:2");
  });

  it("corrects a target when mounted content changes its measured position", async () => {
    const feed = createMeasuredFeed();
    const row = appendMeasuredRow(feed, "trace:2", "2:0", 120);
    const { result } = renderHook(() =>
      useSessionConversationTimelineController([
        { trace, itemId: "trace:0" },
        { trace, itemId: "trace:2" },
      ]),
    );
    act(() => result.current.onSelect(1, undefined, "2:0"));
    expect(feed.scrollTop).toBe(20);
    row.getBoundingClientRect = () =>
      new DOMRect(0, 200 + 170 - feed.scrollTop, 100, 100);
    await waitFor(() => expect(feed.scrollTop).toBe(70));
  });

  it("reconciles a loading placeholder that splits into threads", async () => {
    const feed = createMeasuredFeed();
    const { result, rerender } = renderHook(
      ({ loaded }) =>
        useSessionConversationTimelineController(
          loaded
            ? [
                { trace, itemId: "trace:0" },
                { trace, itemId: "trace:2" },
              ]
            : [{ trace }],
        ),
      { initialProps: { loaded: false } },
    );
    act(() => result.current.onSelect(0));
    appendMeasuredRow(feed, "trace:0", "0:0", 10);
    rerender({ loaded: true });
    await waitFor(() => expect(result.current.activeItemId).toBe("trace:0"));
    expect(feed.scrollTop).toBe(0);
  });

  it.each(["wheel", "touchstart", "pointerdown", "keydown"])(
    "cancels animation and delayed row navigation on %s intent",
    async (eventType) => {
      vi.useFakeTimers({
        toFake: [
          "setTimeout",
          "clearTimeout",
          "requestAnimationFrame",
          "cancelAnimationFrame",
          "performance",
        ],
      });
      vi.mocked(window.matchMedia).mockReturnValue({
        ...window.matchMedia("(prefers-reduced-motion: reduce)"),
        matches: false,
      });
      const feed = createMeasuredFeed();
      const { result } = renderHook(() =>
        useSessionConversationTimelineController(
          Array.from({ length: 21 }, (_, index) => ({
            trace,
            itemId: `trace:${index}`,
          })),
        ),
      );
      act(() => result.current.onSelect(20, undefined, "20:1"));
      await act(async () => await vi.advanceTimersByTimeAsync(64));
      expect(feed.scrollTop).toBeGreaterThan(0);
      expect(feed.scrollTop).toBeLessThan(1_900);
      fireEvent(
        feed,
        eventType === "keydown"
          ? new KeyboardEvent("keydown", { key: "PageUp" })
          : new Event(eventType),
      );
      const stoppedTop = feed.scrollTop;
      vi.mocked(feed.scrollTo).mockClear();
      appendMeasuredRow(feed, "trace:20", "20:1", 2_500);
      await act(async () => await vi.advanceTimersByTimeAsync(500));
      expect(feed.scrollTop).toBe(stoppedTop);
      expect(feed.scrollTo).not.toHaveBeenCalled();
      expect(
        feed.querySelector("[data-session-navigation-highlight]"),
      ).toBeNull();
    },
  );

  it("expires a missing row request without scrolling when it eventually mounts", async () => {
    vi.useFakeTimers();
    const feed = createMeasuredFeed();
    const { result } = renderHook(() =>
      useSessionConversationTimelineController([
        { trace, itemId: "trace:0" },
        { trace, itemId: "trace:2" },
      ]),
    );
    act(() => result.current.onSelect(1, undefined, "2:0"));
    await act(async () => await vi.advanceTimersByTimeAsync(5_001));
    vi.mocked(feed.scrollTo).mockClear();
    appendMeasuredRow(feed, "trace:2", "2:0", 150);
    await act(async () => await vi.advanceTimersByTimeAsync(100));
    expect(feed.scrollTo).not.toHaveBeenCalled();
  });

  it("retains only a fitting-list fallback and discards it when scrolling becomes possible", async () => {
    const feed = createMeasuredFeed();
    appendMeasuredRow(feed, "trace:4", "4:0", 200);
    const totalSize = vi
      .spyOn(virtualizer, "getTotalSize")
      .mockReturnValue(400);
    const { result, rerender } = renderHook(() =>
      useSessionConversationTimelineController([
        { trace, itemId: "trace:0" },
        { trace, itemId: "trace:2" },
        { trace, itemId: "trace:4" },
      ]),
    );
    act(() => result.current.onSelect(2));
    expect(result.current.activeItemId).toBe("trace:4");
    await act(
      async () =>
        await new Promise((resolve) => window.setTimeout(resolve, 300)),
    );
    expect(result.current.activeItemId).toBe("trace:4");
    totalSize.mockReturnValue(10_000);
    rerender();
    expect(result.current.activeItemId).toBe("trace:2");
  });

  it("selects the exact thread item when observations repeat", () => {
    const feed = createMeasuredFeed();
    for (const [index, itemId] of ["trace:0", "trace:2"].entries()) {
      const item = document.createElement("div");
      item.dataset.sessionTraceId = trace.id;
      item.dataset.sessionItemId = itemId;
      const row = document.createElement("div");
      row.dataset.sessionObservationId = "generation";
      row.getBoundingClientRect = () =>
        new DOMRect(0, 200 + 400 + index * 300 - feed.scrollTop, 100, 100);
      item.append(row);
      feed.append(item);
    }
    const { result } = renderHook(() =>
      useSessionConversationTimelineController([
        { trace, itemId: "trace:0" },
        { trace, itemId: "trace:2" },
      ]),
    );
    act(() => result.current.onSelect(1, "generation"));
    expect(result.current.activeItemId).toBe("trace:2");
    expect(feed.scrollTop).toBe(600);
  });
  it("jumps to the open trace immediately when motion is allowed", async () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({
        matches: false,
        media: "(prefers-reduced-motion: reduce)",
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }),
    );
    const feed = createMeasuredFeed();
    const traces = ["trace-0", "trace-1", "trace-2", "trace-3", "trace-b"].map(
      (id) => ({
        trace: { ...trace, id },
        itemId: id,
      }),
    );
    renderHook(() =>
      useSessionConversationTimelineController(traces, undefined, "trace-b"),
    );
    expect(feed.scrollTop).toBe(300);
    expect(feed.scrollTo).toHaveBeenCalledWith({
      top: 300,
      behavior: "instant",
    });
  });

  it("does not highlight the trace placed on open, and still highlights an explicit jump", async () => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "performance",
      ],
    });
    const feed = createMeasuredFeed();
    const traces = ["trace-0", "trace-1", "trace-b"].map((id) => ({
      trace: { ...trace, id },
      itemId: id,
    }));
    const entry = document.createElement("div");
    entry.dataset.sessionTraceId = "trace-b";
    entry.dataset.sessionItemId = "trace-b";
    entry.getBoundingClientRect = () =>
      new DOMRect(0, 200 + 400 - feed.scrollTop, 100, 120);
    feed.append(entry);
    const { result } = renderHook(() =>
      useSessionConversationTimelineController(traces, undefined, "trace-b"),
    );
    expect(feed.scrollTop).not.toBe(0);
    expect(feed.querySelector("[data-session-navigation-highlight]")).toBe(
      null,
    );

    act(() => result.current.onSelect(2));
    expect(entry).toHaveAttribute("data-session-navigation-highlight");
    await act(async () => await vi.advanceTimersByTimeAsync(1_500));
    expect(entry).not.toHaveAttribute("data-session-navigation-highlight");
  });

  it("leaves space under the last turn instead of flushing it to the bottom", () => {
    const feed = createMeasuredFeed();
    vi.spyOn(virtualizer, "getTotalSize").mockReturnValue(2_216);
    vi.spyOn(virtualizer, "measurementsCache", "get").mockReturnValue([
      { start: 16 },
      { start: 1_800 },
    ]);
    const traces = ["trace-a", "trace-b"].map((id) => ({
      trace: { ...trace, id },
      itemId: id,
    }));
    const { result } = renderHook(() =>
      useSessionConversationTimelineController(traces),
    );
    act(() =>
      result.current.onSelect(1, undefined, undefined, undefined, "instant"),
    );
    expect(feed.scrollTop).toBe(1_716);
    expect(
      getScrollSpyAnchor({
        scrollOffset: feed.scrollTop,
        viewportHeight: 500,
        totalSize: 2_216,
        endTransitionRatio: 0.2,
        viewportInset: 100,
      }),
    ).toBeGreaterThanOrEqual(1_800);
  });

  it("scrolls once to the trace that was open when session messages mount", async () => {
    const feed = createMeasuredFeed();
    const traces = ["trace-0", "trace-1", "trace-2", "trace-3", "trace-b"].map(
      (id) => ({
        trace: { ...trace, id },
        itemId: id,
      }),
    );
    for (const item of traces) {
      const entry = document.createElement("div");
      entry.dataset.sessionTraceId = item.trace.id;
      entry.dataset.sessionItemId = item.itemId;
      entry.getBoundingClientRect = () =>
        new DOMRect(0, 200 + 400 - feed.scrollTop, 100, 120);
      feed.append(entry);
    }
    const view = renderHook(
      ({ items }: { items: { trace: typeof trace; itemId: string }[] }) =>
        useSessionConversationTimelineController(items, undefined, "trace-b"),
      { initialProps: { items: traces.slice(0, 4) } },
    );
    expect(feed.scrollTop).toBe(0);
    view.rerender({ items: traces });
    expect(feed.scrollTop).toBe(300);
    await act(
      async () =>
        await new Promise((resolve) => window.setTimeout(resolve, 300)),
    );
    feed.scrollTop = 40;
    virtualizer.scrollOffset = 40;
    view.rerender({
      items: [
        ...traces,
        { trace: { ...trace, id: "trace-c" }, itemId: "trace-c" },
      ],
    });
    expect(feed.scrollTop).toBe(40);
  });

  it("does not jump again when the selected trace changes after entry", async () => {
    const feed = createMeasuredFeed();
    const traces = ["trace-0", "trace-1", "trace-2", "trace-3", "trace-b"].map(
      (id) => ({
        trace: { ...trace, id },
        itemId: id,
      }),
    );
    for (const item of traces) {
      const entry = document.createElement("div");
      entry.dataset.sessionTraceId = item.trace.id;
      entry.dataset.sessionItemId = item.itemId;
      entry.getBoundingClientRect = () =>
        new DOMRect(0, 200 + 400 - feed.scrollTop, 100, 120);
      feed.append(entry);
    }
    const view = renderHook(
      ({ id }: { id: string }) =>
        useSessionConversationTimelineController(traces, undefined, id),
      { initialProps: { id: "trace-b" } },
    );
    expect(feed.scrollTop).toBe(300);
    await waitFor(() => expect(view.result.current.entrySettled).toBe(true));
    view.rerender({ id: "trace-0" });
    expect(feed.scrollTop).toBe(300);
    expect(view.result.current.entrySettled).toBe(true);
  });

  it("keeps the opened turn padded after its row grows", () => {
    const feed = createMeasuredFeed();
    const traces = ["trace-a", "trace-b"].map((id) => ({
      trace: { ...trace, id },
      itemId: id,
    }));
    let measurements = [{ start: 16 }, { start: 400 }];
    vi.spyOn(virtualizer, "getTotalSize").mockImplementation(
      () => measurements[measurements.length - 1]!.start + 80,
    );
    vi.spyOn(virtualizer, "measurementsCache", "get").mockImplementation(
      () => measurements,
    );
    const view = renderHook(
      ({ items }: { items: { trace: typeof trace; itemId: string }[] }) =>
        useSessionConversationTimelineController(items, undefined, "trace-b"),
      { initialProps: { items: traces } },
    );
    expect(feed.scrollTop).toBe(0);
    measurements = [{ start: 16 }, { start: 1_800 }];
    view.rerender({ items: traces.map((item) => ({ ...item })) });
    expect(feed.scrollTop).toBe(1_380);
  });

  it("stays unrevealed until the opened turn can be positioned", async () => {
    const feed = createMeasuredFeed();
    const traces = ["trace-0", "trace-1", "trace-2", "trace-3", "trace-b"].map(
      (id) => ({
        trace: { ...trace, id },
        itemId: id,
      }),
    );
    for (const item of traces) {
      const entry = document.createElement("div");
      entry.dataset.sessionTraceId = item.trace.id;
      entry.dataset.sessionItemId = item.itemId;
      entry.getBoundingClientRect = () =>
        new DOMRect(0, 200 + 400 - feed.scrollTop, 100, 120);
      feed.append(entry);
    }
    const view = renderHook(
      ({ ready }: { ready: boolean }) =>
        useSessionConversationTimelineController(
          traces,
          undefined,
          "trace-b",
          ready,
        ),
      { initialProps: { ready: false } },
    );
    expect(view.result.current.entrySettled).toBe(false);
    expect(feed.scrollTop).toBe(0);
    view.rerender({ ready: true });
    expect(feed.scrollTop).toBe(300);
    expect(view.result.current.entrySettled).toBe(false);
    await waitFor(() => expect(view.result.current.entrySettled).toBe(true));
    expect(feed.scrollTop).toBe(300);
  });

  it("reveals at the top when there is no opened turn", () => {
    const feed = createMeasuredFeed();
    const { result } = renderHook(() =>
      useSessionConversationTimelineController(
        [{ trace }],
        undefined,
        undefined,
        true,
      ),
    );
    expect(result.current.entrySettled).toBe(true);
    expect(feed.scrollTop).toBe(0);
  });

  it("stays revealed when the feed never mounts", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() =>
      useSessionConversationTimelineController(
        [{ trace: { ...trace, id: "trace-b" }, itemId: "trace-b" }],
        undefined,
        "trace-b",
        true,
      ),
    );
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(result.current.entrySettled).toBe(true);
  });

  it("reveals after the fallback timeout when positioning never finishes", () => {
    vi.useFakeTimers();
    createMeasuredFeed();
    const { result } = renderHook(() =>
      useSessionConversationTimelineController([], undefined, "missing", false),
    );
    expect(result.current.entrySettled).toBe(false);
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(result.current.entrySettled).toBe(true);
  });

  it("hides the feed again when a slow load finishes after the fallback reveal", () => {
    vi.useFakeTimers();
    const feed = createMeasuredFeed();
    const traces = ["trace-0", "trace-b"].map((id) => ({
      trace: { ...trace, id },
      itemId: id,
    }));
    for (const item of traces) {
      const entry = document.createElement("div");
      entry.dataset.sessionTraceId = item.trace.id;
      entry.dataset.sessionItemId = item.itemId;
      entry.getBoundingClientRect = () =>
        new DOMRect(0, 200 + 400 - feed.scrollTop, 100, 120);
      feed.append(entry);
    }
    const view = renderHook(
      ({ ready }: { ready: boolean }) =>
        useSessionConversationTimelineController(
          traces,
          undefined,
          "trace-b",
          ready,
        ),
      { initialProps: { ready: false } },
    );
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(view.result.current.entrySettled).toBe(true);
    expect(feed.scrollTop).toBe(0);
    view.rerender({ ready: true });
    expect(feed.scrollTop).toBe(20);
  });

  it("reveals the feed when a turn is chosen during the entry skeleton", () => {
    const feed = createMeasuredFeed();
    const traces = ["trace-0", "trace-b"].map((id) => ({
      trace: { ...trace, id },
      itemId: id,
    }));
    const view = renderHook(
      ({ ready }: { ready: boolean }) =>
        useSessionConversationTimelineController(
          traces,
          undefined,
          "trace-b",
          ready,
        ),
      { initialProps: { ready: false } },
    );
    expect(view.result.current.entrySettled).toBe(false);
    act(() => {
      view.result.current.onSelect(0);
    });
    expect(view.result.current.entrySettled).toBe(true);
    const chosenTop = feed.scrollTop;
    view.rerender({ ready: true });
    expect(feed.scrollTop).toBe(chosenTop);
    expect(view.result.current.entrySettled).toBe(true);
  });

  it("keeps a scroll the user made during the fallback reveal", () => {
    vi.useFakeTimers();
    const feed = createMeasuredFeed();
    const traces = ["trace-0", "trace-b"].map((id) => ({
      trace: { ...trace, id },
      itemId: id,
    }));
    const view = renderHook(
      ({ ready }: { ready: boolean }) =>
        useSessionConversationTimelineController(
          traces,
          undefined,
          "trace-b",
          ready,
        ),
      { initialProps: { ready: false } },
    );
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    feed.scrollTop = 40;
    view.rerender({ ready: true });
    expect(feed.scrollTop).toBe(40);
    expect(view.result.current.entrySettled).toBe(true);
  });

  it("does not jump after a wheel during the fallback reveal", () => {
    vi.useFakeTimers();
    const feed = createMeasuredFeed();
    const traces = ["trace-0", "trace-b"].map((id) => ({
      trace: { ...trace, id },
      itemId: id,
    }));
    for (const item of traces) {
      const entry = document.createElement("div");
      entry.dataset.sessionTraceId = item.trace.id;
      entry.dataset.sessionItemId = item.itemId;
      entry.getBoundingClientRect = () =>
        new DOMRect(0, 200 + 400 - feed.scrollTop, 100, 120);
      feed.append(entry);
    }
    const view = renderHook(
      ({ ready }: { ready: boolean }) =>
        useSessionConversationTimelineController(
          traces,
          undefined,
          "trace-b",
          ready,
        ),
      { initialProps: { ready: false } },
    );
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    feed.dispatchEvent(new WheelEvent("wheel"));
    view.rerender({ ready: true });
    expect(feed.scrollTop).toBe(0);
  });

  it("does not move the feed when the opened turn grows after it is revealed", async () => {
    const feed = createMeasuredFeed();
    const traces = ["trace-a", "trace-b"].map((id) => ({
      trace: { ...trace, id },
      itemId: id,
    }));
    for (const item of traces) {
      const entry = document.createElement("div");
      entry.dataset.sessionTraceId = item.trace.id;
      entry.dataset.sessionItemId = item.itemId;
      entry.getBoundingClientRect = () =>
        new DOMRect(0, 200 + 400 - feed.scrollTop, 100, 120);
      feed.append(entry);
    }
    let measurements = [{ start: 16 }, { start: 400 }];
    vi.spyOn(virtualizer, "getTotalSize").mockImplementation(
      () => measurements[measurements.length - 1]!.start + 80,
    );
    vi.spyOn(virtualizer, "measurementsCache", "get").mockImplementation(
      () => measurements,
    );
    const view = renderHook(
      ({ items }: { items: { trace: typeof trace; itemId: string }[] }) =>
        useSessionConversationTimelineController(items, undefined, "trace-b"),
      { initialProps: { items: traces } },
    );
    await waitFor(() => expect(view.result.current.entrySettled).toBe(true));
    const placed = feed.scrollTop;
    measurements = [{ start: 16 }, { start: 1_800 }];
    view.rerender({ items: traces.map((item) => ({ ...item })) });
    expect(feed.scrollTop).toBe(placed);
  });

  it("scrolls to the exact row when multiple rows share an observation", () => {
    const feed = document.createElement("div");
    Object.defineProperty(feed, "clientHeight", { value: 500 });
    const traceElement = document.createElement("div");
    traceElement.dataset.sessionTraceId = trace.id;
    feed.append(traceElement);
    feedRef.current = feed;
    feed.scrollTo = vi.fn();
    for (const [index, rowId] of ["0:0", "0:1", "0:2"].entries()) {
      const row = document.createElement("div");
      row.dataset.sessionObservationId = "generation";
      row.dataset.sessionTranscriptRowId = rowId;
      row.getBoundingClientRect = () => new DOMRect(0, index * 100, 100, 0);
      traceElement.append(row);
    }

    const { result } = renderHook(() =>
      useSessionConversationTimelineController([{ trace }]),
    );
    act(() => result.current.onSelect(0, "generation", "0:2"));
    expect(result.current.activeItemId).toBe("trace");
    expect(feed.scrollTo).toHaveBeenCalledWith({
      top: 100,
      behavior: "instant",
    });
  });
});
