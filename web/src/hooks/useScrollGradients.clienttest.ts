import { act, renderHook } from "@testing-library/react";
import { flushSync } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useScrollGradients } from "./useScrollGradients";

class Observer {
  observe() {}
  disconnect() {}
}

function viewportElement() {
  const viewport = document.createElement("div");
  Object.defineProperties(viewport, {
    clientHeight: { configurable: true, value: 100 },
    scrollHeight: { configurable: true, value: 200 },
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

  it("does not tear down observers when React detaches and reattaches the same node", async () => {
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
    disconnect.mockClear();

    await act(async () => {
      flushSync(() => {
        result.current.register(null);
      });
      result.current.register(viewport);
    });

    expect(disconnect).not.toHaveBeenCalled();
    expect(result.current.bottom).toBe(true);
  });
});
