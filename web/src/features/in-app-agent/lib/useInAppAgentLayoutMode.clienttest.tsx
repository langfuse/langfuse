import { act, renderHook } from "@testing-library/react";

import { useInAppAgentLayoutMode } from "./useInAppAgentLayoutMode";

type Query = Record<string, string>;

// The slice of the Next router the hook drives: an entry stack with shallow
// push/replace and Back.
const router = vi.hoisted(() => {
  const state = {
    entries: [{ projectId: "project-1" }] as Record<string, string>[],
    value: {} as {
      pathname: string;
      query: Record<string, string>;
      push: (url: { query: Record<string, string> }) => Promise<boolean>;
      replace: (url: { query: Record<string, string> }) => Promise<boolean>;
      back: () => void;
    },
    sync() {
      state.value = {
        pathname: "/project/[projectId]/traces",
        query: state.entries[state.entries.length - 1] ?? {},
        push: (url) => {
          state.entries.push(url.query);
          state.sync();
          return Promise.resolve(true);
        },
        replace: (url) => {
          state.entries[state.entries.length - 1] = url.query;
          state.sync();
          return Promise.resolve(true);
        },
        back: () => {
          state.entries.pop();
          state.sync();
        },
      };
    },
  };
  state.sync();
  return state;
});

vi.mock("next/router", () => ({
  useRouter: () => router.value,
}));

function navigate(entries: Query[]) {
  router.entries = entries;
  router.sync();
}

// Entering settles once the router resolves its push.
async function enterFullPage(result: {
  current: ReturnType<typeof useInAppAgentLayoutMode>;
}) {
  await act(async () => {
    result.current.setLayoutMode("full");
  });
}

describe("useInAppAgentLayoutMode", () => {
  beforeEach(() => {
    navigate([{ projectId: "project-1" }]);
  });

  it("keeps full page in the URL and leaves it on Back or any navigation", async () => {
    const { result, rerender } = renderHook(() => useInAppAgentLayoutMode());
    expect(result.current.layoutMode).toBe("dock-right");

    await enterFullPage(result);
    rerender();
    expect(result.current.layoutMode).toBe("full");
    expect(router.entries).toEqual([
      { projectId: "project-1" },
      { projectId: "project-1", halo: "full" },
    ]);

    // Browser Back pops the entry that entering full page pushed.
    act(() => {
      router.value.back();
    });
    rerender();
    expect(result.current.layoutMode).toBe("dock-right");

    // Docking pops that entry too, instead of stacking a second one.
    await enterFullPage(result);
    rerender();
    act(() => {
      result.current.setLayoutMode("dock-right");
    });
    rerender();
    expect(result.current.layoutMode).toBe("dock-right");
    expect(router.entries).toEqual([{ projectId: "project-1" }]);

    // A link or nav item leads to a URL without the marker.
    await enterFullPage(result);
    rerender();
    act(() => {
      navigate([...router.entries, { projectId: "project-1", peek: "t" }]);
    });
    rerender();
    expect(result.current.layoutMode).toBe("dock-right");
  });

  it("pushes one history entry when asked twice before the URL updates", () => {
    const { result } = renderHook(() => useInAppAgentLayoutMode());

    // Both calls see the URL from before the first push landed.
    act(() => {
      result.current.setLayoutMode("full");
      result.current.setLayoutMode("full");
    });
    expect(router.entries).toEqual([
      { projectId: "project-1" },
      { projectId: "project-1", halo: "full" },
    ]);
  });

  it("is full page at once, before the marker reaches the URL", async () => {
    let landMarker = () => {};
    router.value.push = (url) =>
      new Promise((resolve) => {
        landMarker = () => {
          router.entries.push(url.query);
          router.sync();
          resolve(true);
        };
      });
    const { result, rerender } = renderHook(() => useInAppAgentLayoutMode());

    act(() => {
      result.current.setLayoutMode("full");
    });
    expect(result.current.layoutMode).toBe("full");
    expect(router.entries).toEqual([{ projectId: "project-1" }]);

    await act(async () => {
      landMarker();
    });
    rerender();
    expect(result.current.layoutMode).toBe("full");
  });

  it("pops the marker's entry when full page is left before it landed", async () => {
    let landMarker = () => {};
    router.value.push = (url) =>
      new Promise((resolve) => {
        landMarker = () => {
          router.entries.push(url.query);
          router.sync();
          resolve(true);
        };
      });
    const { result, rerender } = renderHook(() => useInAppAgentLayoutMode());

    act(() => {
      result.current.setLayoutMode("full");
    });
    act(() => {
      result.current.setLayoutMode("dock-right");
    });
    expect(result.current.layoutMode).toBe("dock-right");

    await act(async () => {
      landMarker();
    });
    rerender();
    expect(result.current.layoutMode).toBe("dock-right");
    expect(router.entries).toEqual([{ projectId: "project-1" }]);
  });

  it("does not go Back when another navigation cancelled the marker", async () => {
    // Next resolves a push to false when a later navigation cancels it.
    let cancelMarker = () => {};
    router.value.push = () =>
      new Promise((resolve) => {
        cancelMarker = () => {
          router.entries.push({ projectId: "project-1", peek: "t" });
          router.sync();
          resolve(false);
        };
      });
    const { result, rerender } = renderHook(() => useInAppAgentLayoutMode());

    act(() => {
      result.current.setLayoutMode("full");
    });
    act(() => {
      result.current.setLayoutMode("dock-right");
    });
    await act(async () => {
      cancelMarker();
    });
    rerender();
    expect(router.entries).toEqual([
      { projectId: "project-1" },
      { projectId: "project-1", peek: "t" },
    ]);
  });

  it("does not bring full page back on a reload", async () => {
    // A reload keeps the URL and drops everything else.
    navigate([
      { projectId: "project-1" },
      { projectId: "project-1", halo: "full" },
    ]);
    const { result, rerender } = renderHook(() => useInAppAgentLayoutMode());
    expect(result.current.layoutMode).toBe("dock-right");

    // Asking again reuses the marker; docking then removes it in place.
    await enterFullPage(result);
    rerender();
    expect(result.current.layoutMode).toBe("full");
    act(() => {
      result.current.setLayoutMode("dock-right");
    });
    rerender();
    expect(router.entries).toEqual([
      { projectId: "project-1" },
      { projectId: "project-1" },
    ]);
  });
});
