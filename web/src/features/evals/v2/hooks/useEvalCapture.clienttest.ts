import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useEvalCapture } from "./useEvalCapture";

const mocks = vi.hoisted(() => ({
  posthogCapture: vi.fn(),
  route: { projectId: "project-a", orgId: "org-a" },
}));

vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => mocks.posthogCapture,
}));

vi.mock("@/src/features/projects/hooks", () => ({
  useQueryProject: () => ({
    project: { id: mocks.route.projectId },
    organization: { id: mocks.route.orgId },
  }),
}));

describe("useEvalCapture", () => {
  it("sends the current project ids through a callback kept from an earlier render", () => {
    const { result, rerender } = renderHook(() => useEvalCapture());
    const firstCapture = result.current;

    mocks.route = { projectId: "project-b", orgId: "org-b" };
    rerender();
    firstCapture("evaluators:test", { evaluatorType: "CODE" });

    expect(mocks.posthogCapture).toHaveBeenCalledWith(
      "evaluators:test",
      { evaluatorType: "CODE", projectId: "project-b", orgId: "org-b" },
      undefined,
    );
  });
});
