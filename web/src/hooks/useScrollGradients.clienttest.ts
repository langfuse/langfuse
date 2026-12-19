import { act, renderHook } from "@testing-library/react";
import { flushSync } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useScrollGradients } from "./useScrollGradients.pure";

class Observer {
  observe() {}
  disconnect() {}
}

function viewportElement() {
  const viewport = document.createElement("div");
  Object.defineProperties(viewport, {
    clientHeight: { configurable: true, value: 100 },
    scrollHeight: { configurable: true, value: 200 },
    scrollTop: { configurable: true, writable: true, value: 0 },
  });
  return viewport;
}

describe("useScrollGradients", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("measures a viewport registered after mount", () => {
    vi.stubGlobal("ResizeObserver", Observer);
    vi.stubGlobal("MutationObserver", Observer);

    const { result } = renderHook(() =>
      useScrollGradients<HTMLDivElement>(true),
    );

    act(() => {
      result.current.register(viewportElement());
    });

    expect(result.current.top).toBe(false);
    expect(result.current.bottom).toBe(true);
  });

  it("keeps measuring through a same-turn callback-ref detach and reattach", async () => {
    const disconnect = vi.fn();
    class TrackingObserver {
      observe() {}
      disconnect = disconnect;
    }
    vi.stubGlobal("ResizeObserver", TrackingObserver);
    vi.stubGlobal("MutationObserver", TrackingObserver);

    const { result } = renderHook(() =>
      useScrollGradients<HTMLDivElement>(true),
    );
    const viewport = viewportElement();

    act(() => {
      result.current.register(viewport);
    });
    expect(result.current.bottom).toBe(true);
    expect(result.current.top).toBe(false);
    disconnect.mockClear();

    await act(async () => {
      flushSync(() => {
        result.current.register(null);
      });
      result.current.register(viewport);
      await Promise.resolve();
    });

    expect(disconnect).not.toHaveBeenCalled();

    viewport.scrollTop = 50;
    act(() => {
      result.current.recompute();
    });

    expect(result.current.top).toBe(true);
    expect(result.current.bottom).toBe(true);
  });
});
