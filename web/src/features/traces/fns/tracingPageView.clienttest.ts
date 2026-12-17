import { describe, expect, it } from "vitest";

import { tracingPageView } from "./tracingPageView";

describe("tracingPageView", () => {
  it("renders the placeholder while the first-trace check has no answer yet", () => {
    expect(
      tracingPageView({
        isPending: true,
        hasTracingConfigured: undefined,
        isWaitOver: false,
      }),
    ).toBe("checking");
  });

  it("renders the onboarding early once the check has run past the wait", () => {
    expect(
      tracingPageView({
        isPending: true,
        hasTracingConfigured: undefined,
        isWaitOver: true,
      }),
    ).toBe("earlyOnboarding");
  });

  it("renders the onboarding, not the table, when the project has no traces", () => {
    expect(
      tracingPageView({
        isPending: false,
        hasTracingConfigured: false,
        isWaitOver: true,
      }),
    ).toBe("onboarding");
  });

  it("renders the onboarding when the first-trace check failed", () => {
    expect(
      tracingPageView({
        isPending: false,
        hasTracingConfigured: undefined,
        isWaitOver: false,
      }),
    ).toBe("onboarding");
  });

  it("renders the table when the project has traces, even after an early onboarding", () => {
    expect(
      tracingPageView({
        isPending: false,
        hasTracingConfigured: true,
        isWaitOver: true,
      }),
    ).toBe("table");
  });
});
