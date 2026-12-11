import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type LockState } from "@/src/features/plan-locks/types";
import { usePlanLockTracking } from "@/src/features/plan-locks/usePlanLockTracking";

const capture = vi.hoisted(() => vi.fn());
vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => capture,
}));

const locked: LockState = {
  kind: "plan",
  liftingPlan: "cloud:team",
  via: "askOwner",
};

const render = (state: LockState) =>
  renderHook(
    ({ state }) =>
      usePlanLockTracking({
        lockId: "sso",
        surface: "banner",
        state,
        plan: "cloud:hobby",
      }),
    { initialProps: { state } },
  );

const shown = {
  lockId: "sso",
  surface: "banner",
  lockKind: "feature",
  plan: "cloud:hobby",
  liftingPlan: "cloud:team",
  nextStep: "ask_owner",
};

describe("usePlanLockTracking", () => {
  beforeEach(() => capture.mockClear());

  it("counts a plan lock once, however often it renders", () => {
    const { rerender } = render(locked);
    rerender({ state: { ...locked } });
    rerender({ state: { ...locked } });
    expect(capture.mock.calls).toEqual([["plan_lock:shown", shown]]);
  });

  it("counts the lock once its usage has loaded, not while it reads open", () => {
    const { rerender } = render({ kind: "open" });
    expect(capture).not.toHaveBeenCalled();
    rerender({ state: locked });
    expect(capture.mock.calls).toEqual([["plan_lock:shown", shown]]);
  });

  it("sends nothing for a role lock", () => {
    const { result } = render({ kind: "role" });
    result.current("upgrade");
    expect(capture).not.toHaveBeenCalled();
  });

  it("reports a click with the lock it was on", () => {
    const { result } = render(locked);
    result.current("docs");
    expect(capture).toHaveBeenLastCalledWith("plan_lock:action_clicked", {
      ...shown,
      action: "docs",
    });
  });
});
