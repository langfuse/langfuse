import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  INITIAL_SCROLL_PLACEMENT_TIMEOUT_MS,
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
      vi.advanceTimersByTime(INITIAL_SCROLL_PLACEMENT_TIMEOUT_MS);
    });
    expect(result.current.isPlaced).toBe(true);
    vi.useRealTimers();
  });
});
