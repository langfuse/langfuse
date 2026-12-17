import { act, renderHook } from "@testing-library/react";

import { useInAppAgentLayoutMode } from "./useInAppAgentLayoutMode";

const routerMock = vi.hoisted(() => {
  const listeners = new Map<string, Set<() => void>>();

  return {
    push: vi.fn(),
    replace: vi.fn(),
    events: {
      on: (event: string, listener: () => void) => {
        const set = listeners.get(event) ?? new Set<() => void>();
        set.add(listener);
        listeners.set(event, set);
      },
      off: (event: string, listener: () => void) => {
        listeners.get(event)?.delete(listener);
      },
    },
    emit(event: string) {
      listeners.get(event)?.forEach((listener) => {
        listener();
      });
    },
    reset() {
      listeners.clear();
      this.push.mockReset();
      this.replace.mockReset();
    },
  };
});

vi.mock("next/router", () => ({
  useRouter: () => routerMock,
}));

describe("useInAppAgentLayoutMode", () => {
  beforeEach(() => {
    routerMock.reset();
  });

  it("toggles full-page mode without changing the browser URL or history", () => {
    const pushStateSpy = vi.spyOn(window.history, "pushState");
    const replaceStateSpy = vi.spyOn(window.history, "replaceState");
    const initialHref = window.location.href;

    const { result } = renderHook(() => useInAppAgentLayoutMode());
    expect(result.current.layoutMode).toBe("dock-right");

    act(() => {
      result.current.setLayoutMode("full");
    });
    expect(result.current.layoutMode).toBe("full");

    act(() => {
      result.current.leaveFullPage();
    });
    expect(result.current.layoutMode).toBe("dock-right");

    expect(window.location.href).toBe(initialHref);
    expect(routerMock.push).not.toHaveBeenCalled();
    expect(routerMock.replace).not.toHaveBeenCalled();
    expect(pushStateSpy).not.toHaveBeenCalled();
    expect(replaceStateSpy).not.toHaveBeenCalled();

    pushStateSpy.mockRestore();
    replaceStateSpy.mockRestore();
  });

  it("leaves full-page mode when a route transition starts", () => {
    const { result } = renderHook(() => useInAppAgentLayoutMode());

    act(() => {
      result.current.setLayoutMode("full");
    });
    expect(result.current.layoutMode).toBe("full");

    act(() => {
      routerMock.emit("routeChangeStart");
    });
    expect(result.current.layoutMode).toBe("dock-right");
  });
});
