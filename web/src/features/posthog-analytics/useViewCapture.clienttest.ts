import { renderHook } from "@testing-library/react";
import { vi } from "vitest";

import { useViewCapture } from "./useViewCapture";

describe("useViewCapture", () => {
  it("runs once per key per mount, even when a key leaves and returns", () => {
    const onView = vi.fn();
    const { rerender } = renderHook(
      ({ keys }) => useViewCapture(keys, onView),
      { initialProps: { keys: null as readonly string[] | null } },
    );
    expect(onView).not.toHaveBeenCalled();

    rerender({ keys: ["a", "b"] });
    rerender({ keys: ["b"] });
    rerender({ keys: ["a", "b", "c"] });

    expect(onView.mock.calls).toEqual([["a"], ["b"], ["c"]]);
  });
});
