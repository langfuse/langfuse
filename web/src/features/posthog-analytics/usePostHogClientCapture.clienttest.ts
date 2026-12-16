import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setAnalyticsProjects } from "@/src/features/posthog-analytics/analyticsScope";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";

const posthogCapture = vi.hoisted(() => vi.fn());
vi.mock("posthog-js/react", () => ({
  usePostHog: () => ({ capture: posthogCapture }),
}));

describe("usePostHogClientCapture", () => {
  afterEach(() => {
    setAnalyticsProjects([]);
    window.history.replaceState(null, "", "/");
    posthogCapture.mockClear();
  });

  it("adds the page's organization and project to an event", () => {
    setAnalyticsProjects([{ id: "o1", projects: [{ id: "p1" }] }]);
    window.history.replaceState(null, "", "/project/p1/traces");
    const { result } = renderHook(() => usePostHogClientCapture());
    result.current("table:filter_builder_open", { tableName: "traces" });
    expect(posthogCapture).toHaveBeenCalledWith(
      "table:filter_builder_open",
      { organizationId: "o1", projectId: "p1", tableName: "traces" },
      undefined,
    );
  });

  it("keeps an event's own project over the page's", () => {
    window.history.replaceState(null, "", "/project/p1/playground");
    const { result } = renderHook(() => usePostHogClientCapture());
    result.current("playground:save_to_new_prompt_button_click", {
      projectId: "p2",
    });
    expect(posthogCapture).toHaveBeenCalledWith(
      "playground:save_to_new_prompt_button_click",
      { projectId: "p2" },
      undefined,
    );
  });

  it("fills a project the event leaves empty from the page", () => {
    window.history.replaceState(null, "", "/project/p1/playground");
    const { result } = renderHook(() => usePostHogClientCapture());
    result.current("playground:save_to_new_prompt_button_click", {
      projectId: undefined,
    });
    expect(posthogCapture).toHaveBeenCalledWith(
      "playground:save_to_new_prompt_button_click",
      { projectId: "p1" },
      undefined,
    );
  });
});
