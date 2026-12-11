import { type ComponentProps, type ReactNode } from "react";

import { LockedPage } from "@/src/features/plan-locks/components/LockedPage/LockedPage";
import { useLock } from "@/src/features/plan-locks/hooks";
import { type LockId } from "@/src/features/plan-locks/types";

/**
 * A page the plan doesn't open: on Cloud, the lock card naming the plan that
 * has it; elsewhere, `children` (the instance's own licence message).
 */
export function PlanLockedPage({
  lock,
  size,
  children,
}: {
  lock: LockId;
  size?: ComponentProps<typeof LockedPage>["size"];
  children: ReactNode;
}) {
  const { state, plan, organizationId } = useLock(lock, { hasAccess: true });
  if (state.kind !== "plan") return children;
  return (
    <LockedPage
      id={lock}
      state={state}
      plan={plan}
      organizationId={organizationId}
      size={size}
    />
  );
}
