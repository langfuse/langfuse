import { afterEach, describe, expect, it, vi } from "vitest";

import {
  analyticsScope,
  setAnalyticsProjects,
} from "@/src/features/posthog-analytics/analyticsScope";

describe("analyticsScope", () => {
  afterEach(() => setAnalyticsProjects([]));

  it("names a project page's project and, once the session is known, its organization", () => {
    expect(analyticsScope("/project/p1/traces")).toEqual({ projectId: "p1" });
    setAnalyticsProjects([{ id: "o1", projects: [{ id: "p1" }] }]);
    expect(analyticsScope("/project/p1/traces")).toEqual({
      organizationId: "o1",
      projectId: "p1",
    });
  });

  it("names an organization page's organization", () => {
    expect(analyticsScope("/organization/o2/settings/billing")).toEqual({
      organizationId: "o2",
    });
  });

  it("names neither outside a project or organization", () => {
    setAnalyticsProjects([{ id: "o1", projects: [{ id: "p1" }] }]);
    expect(analyticsScope("/")).toEqual({});
    expect(analyticsScope("/setup")).toEqual({});
  });

  it("names neither during a server render, where there is no window", () => {
    vi.stubGlobal("window", undefined);
    try {
      expect(analyticsScope()).toEqual({});
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("forgets the projects when the user signs out", () => {
    setAnalyticsProjects([{ id: "o1", projects: [{ id: "p1" }] }]);
    setAnalyticsProjects([]);
    expect(analyticsScope("/project/p1")).toEqual({ projectId: "p1" });
  });
});
