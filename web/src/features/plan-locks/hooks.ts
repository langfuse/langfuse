import { type Plan } from "@langfuse/shared";
import { useSession } from "next-auth/react";
import { usePlan } from "@/src/features/entitlements/hooks";
import { locks } from "@/src/features/plan-locks/constants/locks";
import { resolveLock } from "@/src/features/plan-locks/fns/resolveLock";
import { planCopyName } from "@/src/features/plan-locks/fns/planCopyName";
import { requestedHistoryDays } from "@/src/features/plan-locks/fns/requestedHistoryDays";
import { TIME_RANGES } from "@/src/utils/date-range-utils";
import { type LockId, type LockState } from "@/src/features/plan-locks/types";
import { hasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";

/**
 * How a plan-gated action reads for the signed-in user on the current page.
 * `hasAccess` is whether their role may do the action; `used` is the limit's
 * usage (undefined while loading, or for a feature).
 */
export const useLock = (
  id: LockId,
  { hasAccess, used }: { hasAccess: boolean; used?: number },
): { state: LockState; plan: Plan; organizationId: string | undefined } => {
  const session = useSession();
  const plan = usePlan() ?? "oss";
  const { organization } = useQueryProjectOrOrganization();
  const organizationId = organization?.id;
  const canBill =
    organizationId !== undefined &&
    hasOrganizationAccess({
      session: session.data,
      organizationId,
      scope: "langfuseCloudBilling:CRUD",
    });
  const state = resolveLock({
    rule: locks[id],
    plan,
    canAct: hasAccess,
    canBill,
    hasManualPlan: Boolean(organization?.cloudConfig?.plan),
    used,
  });
  return { state, plan, organizationId };
};

const MINUTES_PER_DAY = 24 * 60;

/**
 * For the time range picker: the plan that lifts a preset longer than the
 * current plan's data history, e.g. "Core" for "Past 90 days" on Hobby; null
 * for presets within it.
 */
export const usePresetLockedOn = (): ((presetKey: string) => string | null) => {
  const plan = usePlan() ?? "oss";
  return (presetKey) => {
    const minutes =
      TIME_RANGES[presetKey as keyof typeof TIME_RANGES]?.minutes ?? null;
    if (minutes === null) return null;
    const state = resolveLock({
      rule: locks["data-history"],
      plan,
      canAct: true,
      canBill: true,
      used: minutes / MINUTES_PER_DAY,
    });
    return state.kind === "plan" ? planCopyName(state.liftingPlan) : null;
  };
};

/**
 * For the time range picker's footer: the data-history lock of the shortest
 * preset past the plan's history, e.g. "Past 90 days" on Hobby; null when
 * every preset is open.
 */
export const usePresetsFooterLock = () => {
  const presetLockedOn = usePresetLockedOn();
  const firstLocked = Object.entries(TIME_RANGES)
    .map(([key, range]) => ({ key, minutes: range.minutes }))
    .filter(
      (range): range is { key: string; minutes: number } =>
        typeof range.minutes === "number",
    )
    .sort((a, b) => a.minutes - b.minutes)
    .find((range) => presetLockedOn(range.key) !== null);
  const { state, plan, organizationId } = useLock("data-history", {
    hasAccess: true,
    used: firstLocked ? firstLocked.minutes / MINUTES_PER_DAY : undefined,
  });
  return state.kind === "plan" ? { state, plan, organizationId } : null;
};

/** The data-history lock when a page's range starts before the plan's history, else null. */
export const useDataHistoryLock = (from: Date | undefined) => {
  const requestedDays =
    from === undefined ? undefined : requestedHistoryDays(from, new Date());
  const { state, plan, organizationId } = useLock("data-history", {
    hasAccess: true,
    used: requestedDays,
  });
  return state.kind === "plan" ? { state, plan, organizationId } : null;
};
