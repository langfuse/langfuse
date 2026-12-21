import { Lock, Sparkle } from "@langfuse/icons";
import { useRef } from "react";

import {
  ActionButton,
  type ActionButtonProps,
} from "@/src/components/ActionButton";
import { LockMessage } from "@/src/features/plan-locks/components/LockMessage/LockMessage";
import { LockPopover } from "@/src/features/plan-locks/components/LockPopover/LockPopover";
import { useLock } from "@/src/features/plan-locks/hooks";
import { usePlanLockTracking } from "@/src/features/plan-locks/usePlanLockTracking";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { describeLock } from "@/src/features/plan-locks/fns/describeLock";
import { type LockId } from "@/src/features/plan-locks/types";

/** Omit that keeps each member of a union, so the tracking props stay paired. */
type OmitEach<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

type LockedActionButtonProps = OmitEach<
  ActionButtonProps,
  "hasAccess" | "hasEntitlement" | "usageLimit"
> & {
  lock: LockId;
  /** The user's role may do the action. */
  hasAccess: boolean;
  /** The limit's usage; undefined while it loads, or for a feature. */
  used?: number;
  /** The action stays open whatever the plan, e.g. an integration made before a downgrade; a role lock still applies. */
  isAlwaysOpen?: boolean;
  /** Below the limit, shows the usage on hover or focus, e.g. "2 of 3 queues on Core". */
  showUsage?: boolean;
};

/**
 * An ActionButton gated by a plan lock: disabled, with a popover that says why
 * and offers the one way forward.
 */
export function LockedActionButton({
  lock,
  hasAccess,
  used,
  isAlwaysOpen = false,
  showUsage = false,
  disabled = false,
  icon,
  ...buttonProps
}: LockedActionButtonProps) {
  const { state, plan, organizationId } = useLock(lock, { hasAccess, used });
  const isLocked =
    state.kind === "role" ||
    (!isAlwaysOpen && state.kind !== "open" && state.kind !== "usage");
  const usage =
    showUsage && state.kind === "usage"
      ? describeLock({ id: lock, state, plan }).lines[0]
      : undefined;
  const lockRef = useRef<HTMLSpanElement>(null);
  const { onActionClick, onAfterRead } = usePlanLockTracking({
    lockId: lock,
    surface: "button",
    state: isLocked ? state : { kind: "open" },
    plan,
    element: lockRef,
  });

  // A role lock shows a lock; a plan lock shows what upgrading adds.
  const lockedIcon =
    state.kind === "role" ? <Lock size="base" /> : <Sparkle size="base" />;
  const button = isLocked ? (
    <span ref={lockRef} className="inline-flex">
      <LockPopover
        onAfterRead={onAfterRead}
        message={
          <LockMessage
            id={lock}
            state={state}
            plan={plan}
            organizationId={organizationId}
            onActionClick={onActionClick}
          />
        }
      >
        <ActionButton {...buttonProps} disabled icon={lockedIcon} />
      </LockPopover>
    </span>
  ) : (
    <ActionButton {...buttonProps} icon={icon} disabled={disabled} />
  );

  if (!usage) return button;
  return (
    <Tooltip label={usage} delay={300}>
      {({ getTriggerProps }) => (
        <span {...getTriggerProps()} className="inline-flex">
          {button}
        </span>
      )}
    </Tooltip>
  );
}
