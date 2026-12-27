import { act, renderHook } from "@testing-library/react";

vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => vi.fn(),
}));

import { useOpenInAgent } from "./useOpenInAgent";

describe("useOpenInAgent", () => {
  beforeEach(() => localStorage.clear());

  it("remembers the tool before handing its link to the operating system", () => {
    let storedAtOpen: string | null = null;
    vi.spyOn(window, "open").mockImplementation(() => {
      storedAtOpen = localStorage.getItem("langfuse-open-in-agent-tool");
      return null;
    });
    const { result } = renderHook(() => useOpenInAgent("project-a", "setup"));

    act(() => {
      result.current.openInTool("cursor", "cursor://anysphere.cursor-deeplink");
    });

    expect(storedAtOpen).toBe(JSON.stringify("cursor"));
  });
});
