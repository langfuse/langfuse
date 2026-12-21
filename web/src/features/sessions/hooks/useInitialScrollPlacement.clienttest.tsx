import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  useInitialScrollPlacement,
  type InitialScrollPlacement,
} from "./useInitialScrollPlacement";

describe("useInitialScrollPlacement", () => {
  it("stays hidden until the scroll attempt reports the row is in view", () => {
    const decision = { current: "wait" as InitialScrollPlacement };
    const view = renderHook(
      ({ revision }: { revision: number }) =>
        useInitialScrollPlacement({
          targetId: "trace-b",
          revision,
          attempt: () => decision.current,
        }),
      { initialProps: { revision: 0 } },
    );
    expect(view.result.current.isPlaced).toBe(false);
    decision.current = "show";
    view.rerender({ revision: 1 });
    expect(view.result.current.isPlaced).toBe(true);
  });

  it("tells the next attempt that the opened row is already shown", () => {
    const attempt = vi.fn(() => "show" as const);
    const view = renderHook(
      ({ revision }: { revision: number }) =>
        useInitialScrollPlacement({
          targetId: "trace-b",
          revision,
          attempt,
        }),
      { initialProps: { revision: 0 } },
    );
    expect(view.result.current.isPlaced).toBe(true);
    view.rerender({ revision: 1 });
    expect(attempt).toHaveBeenLastCalledWith(false, true);
    expect(view.result.current.isPlaced).toBe(true);
  });

  it("stays hidden after a fallback hide until placement reports show", () => {
    vi.useFakeTimers();
    const decision = { current: "wait" as InitialScrollPlacement };
    const view = renderHook(
      ({ revision }: { revision: number }) =>
        useInitialScrollPlacement({
          targetId: "trace-b",
          revision,
          attempt: () => decision.current,
        }),
      { initialProps: { revision: 0 } },
    );
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(view.result.current.isPlaced).toBe(true);
    decision.current = "hide";
    view.rerender({ revision: 1 });
    expect(view.result.current.isPlaced).toBe(false);
    decision.current = "wait";
    view.rerender({ revision: 2 });
    expect(view.result.current.isPlaced).toBe(false);
    decision.current = "show";
    view.rerender({ revision: 3 });
    expect(view.result.current.isPlaced).toBe(true);
    vi.useRealTimers();
  });

  it("reveals when placement does not finish before the fallback", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() =>
      useInitialScrollPlacement({
        targetId: "trace-b",
        revision: 0,
        attempt: () => "wait",
      }),
    );
    expect(result.current.isPlaced).toBe(false);
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(result.current.isPlaced).toBe(true);
    vi.useRealTimers();
  });
});
