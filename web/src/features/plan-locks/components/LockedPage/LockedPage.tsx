import { type Plan } from "@langfuse/shared";

import { Card } from "@/src/components/design-system/Card/Card";
import { UpgradePrompt } from "@/src/features/plan-locks/components/UpgradePrompt/UpgradePrompt";
import { LockMessage } from "@/src/features/plan-locks/components/LockMessage/LockMessage";
import { describePageLock } from "@/src/features/plan-locks/fns/describePageLock";
import { type LockId, type LockState } from "@/src/features/plan-locks/types";
import { usePlanLockTracking } from "@/src/features/plan-locks/usePlanLockTracking";

type LockedPageProps = {
  id: LockId;
  state: LockState;
  plan: Plan;
  organizationId: string | undefined;
  /** "banner" under the page's or section's own heading (the default), "section" for a card among other content. */
  size?: "section" | "banner";
};

/** A settings page or section the plan doesn't open: what the feature gives, the plan that has it, and the way forward. */
export function LockedPage({ size = "banner", ...props }: LockedPageProps) {
  const { onActionClick: trackAction } = usePlanLockTracking({
    lockId: props.id,
    surface: size,
    state: props.state,
    plan: props.plan,
  });
  const { state } = props;
  const prompt =
    state.kind === "plan"
      ? describePageLock({
          id: props.id,
          state,
          organizationId: props.organizationId,
        })
      : null;
  if (prompt && state.kind === "plan")
    return (
      <UpgradePrompt
        size={size}
        {...prompt}
        onNextStepClick={() =>
          trackAction(state.via === "talkToUs" ? "talk_to_us" : "upgrade")
        }
        onLearnMoreClick={() => trackAction("docs")}
      />
    );
  return (
    // The design system's Card has no width variant; the wrapper keeps it to the message's width.
    <div className="w-fit">
      <Card>
        <LockMessage {...props} onActionClick={trackAction} />
      </Card>
    </div>
  );
}
