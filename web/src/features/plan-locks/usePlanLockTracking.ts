import { type Plan } from "@langfuse/shared";
import { useCallback, useEffect, useMemo } from "react";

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

/**
 * Sends `plan_lock:shown` once per lock and surface when a plan lock renders,
 * and returns the reporter for its clicks. Role locks and open states send nothing.
 */
export function usePlanLockTracking({
  lockId,
  surface,
  state,
  plan,
}: {
  lockId: LockId;
  surface: PlanLockSurface;
  state: LockState;
  plan: Plan;
}): (action: PlanLockAction) => void {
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
    if (properties) capture("plan_lock:shown", properties);
  }, [capture, properties]);

  return useCallback(
    (action: PlanLockAction) => {
      if (properties)
        capture("plan_lock:action_clicked", { ...properties, action });
    },
    [capture, properties],
  );
}
