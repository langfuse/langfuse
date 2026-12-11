import { type Plan } from "@langfuse/shared";
import { type RefObject, useCallback, useEffect, useMemo } from "react";

import { locks } from "@/src/features/plan-locks/constants/locks";
import {
  type PlanLockAction,
  type PlanLockNextStep,
  type PlanLockProperties,
  type PlanLockSurface,
} from "@/src/features/plan-locks/planLockAnalytics";
import { type LockId, type LockState } from "@/src/features/plan-locks/types";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";

const nextStepOf: Record<
  Extract<LockState, { kind: "plan" }>["via"],
  PlanLockNextStep
> = { upgrade: "upgrade", askOwner: "ask_owner", talkToUs: "talk_to_us" };

/** Whether any part of the element is inside the viewport. */
const isOnScreen = (node: Element) => {
  const { top, bottom, left, right } = node.getBoundingClientRect();
  return (
    bottom > 0 &&
    right > 0 &&
    top < window.innerHeight &&
    left < window.innerWidth
  );
};

/**
 * Sends `plan_lock:shown` once per lock and surface when a plan lock renders, with `isVisible` when `element` is
 * given, and returns the reporters for its clicks and for its message being read. Role locks and open states send
 * nothing.
 */
export function usePlanLockTracking({
  lockId,
  surface,
  state,
  plan,
  element,
}: {
  lockId: LockId;
  surface: PlanLockSurface;
  state: LockState;
  plan: Plan;
  /** The lock on the page, measured once when it's counted. */
  element?: RefObject<Element | null>;
}): {
  onActionClick: (action: PlanLockAction) => void;
  onAfterRead: () => void;
} {
  const capture = usePostHogClientCapture();
  const liftingPlan = state.kind === "plan" ? state.liftingPlan : null;
  const via = state.kind === "plan" ? state.via : null;

  const properties = useMemo((): PlanLockProperties | null => {
    if (liftingPlan === null || via === null) return null;
    return {
      lockId,
      surface,
      lockKind: locks[lockId].kind,
      plan,
      liftingPlan,
      nextStep: nextStepOf[via],
    };
  }, [lockId, surface, plan, liftingPlan, via]);

  useEffect(() => {
    if (!properties) return;
    const node = element?.current;
    capture(
      "plan_lock:shown",
      node ? { ...properties, isVisible: isOnScreen(node) } : properties,
    );
  }, [capture, properties, element]);

  const onActionClick = useCallback(
    (action: PlanLockAction) => {
      if (properties)
        capture("plan_lock:action_clicked", { ...properties, action });
    },
    [capture, properties],
  );
  const onAfterRead = useCallback(() => {
    if (properties) capture("plan_lock:opened", properties);
  }, [capture, properties]);
  return { onActionClick, onAfterRead };
}
