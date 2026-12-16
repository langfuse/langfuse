import { type Plan } from "@langfuse/shared";
import { type CloudPlan } from "@/src/ee/features/billing/constants/pricingPlans";
import { type LockId } from "@/src/features/plan-locks/types";

// Plan locks: shown -> opened -> clicked -> plan picker opened (source "lock",
// with the lock) -> checkout. Metadata only: lock and plan ids, enums. Never
// names, emails or what the user typed; the capture hook adds the page's
// organization and project ids to every event.

/** Where a lock was shown. */
export type PlanLockSurface =
  | "button"
  | "section"
  | "banner"
  | "date_picker"
  | "history_note"
  | "invite";

/** What the lock offers the user who sees it. */
export type PlanLockNextStep = "upgrade" | "ask_owner" | "talk_to_us";

/** What the user clicked on a lock. */
export type PlanLockAction = "upgrade" | "talk_to_us" | "docs";

export type PlanLockProperties = {
  lockId: LockId;
  surface: PlanLockSurface;
  /** A missing feature, or a limit reached. */
  lockKind: "feature" | "limit";
  plan: Plan;
  liftingPlan: CloudPlan;
  nextStep: PlanLockNextStep;
};

export type PlanLockEventMap = {
  /** `isVisible`: on screen when it rendered, rather than further down the page; only where the lock is measured. */
  "plan_lock:shown": PlanLockProperties & { isVisible?: boolean };
  /** Its message stayed open long enough to read. */
  "plan_lock:opened": PlanLockProperties;
  "plan_lock:action_clicked": PlanLockProperties & { action: PlanLockAction };
};
