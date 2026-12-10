import { type Plan } from "@langfuse/shared";

import { Button } from "@/src/components/design-system/Button/Button";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { planDialogHref } from "@/src/ee/features/billing/utils/planDialogLink";
import { LinkClicks } from "@/src/features/plan-locks/components/LinkClicks/LinkClicks";
import {
  SUPPORT_HREF,
  TALK_TO_US_HREF,
} from "@/src/features/plan-locks/constants/lockCopy";
import {
  describeLock,
  type LockDescription,
} from "@/src/features/plan-locks/fns/describeLock";
import { withAppLockRef } from "@/src/features/plan-locks/fns/withAppLockRef";
import { type PlanLockAction } from "@/src/features/plan-locks/planLockAnalytics";
import { type LockId, type LockState } from "@/src/features/plan-locks/types";

type LockMessageProps = {
  id: LockId;
  state: LockState;
  plan: Plan;
  organizationId: string | undefined;
  /** Reports a click on the upgrade, sales or docs link to analytics. */
  onActionClick?: (action: PlanLockAction) => void;
};

const actionHref = (
  action: NonNullable<LockDescription["action"]>,
  id: LockId,
  state: LockState,
  organizationId: string | undefined,
) => {
  // An upgrade needs the organization's billing page; without it there is no button.
  if (action.kind === "upgrade")
    return state.kind === "plan" && organizationId
      ? planDialogHref(organizationId, "lock", state.liftingPlan, id)
      : undefined;
  if (action.kind === "contactSupport") return withAppLockRef(SUPPORT_HREF);
  return withAppLockRef(TALK_TO_US_HREF);
};

/** What a lock says: why, with a feature's docs in the sentence, then one full-width way forward. */
export function LockMessage({
  id,
  state,
  plan,
  organizationId,
  onActionClick,
}: LockMessageProps) {
  const { lines, action, learnMore } = describeLock({ id, state, plan });
  const href = action && actionHref(action, id, state, organizationId);
  return (
    <div className="flex w-72 flex-col gap-3 p-3 text-sm">
      <div className="flex flex-col gap-1">
        {lines.map((line, index) => (
          <p key={line}>
            {line}
            {/* The docs ride on the feature's sentence, so the button stays the one action. */}
            {index === 0 && learnMore && (
              <>
                {" "}
                <LinkClicks onLinkClick={() => onActionClick?.("docs")}>
                  <InlineButton
                    text="Learn more"
                    href={withAppLockRef(learnMore)}
                  />
                </LinkClicks>
              </>
            )}
          </p>
        ))}
      </div>
      {action && href && (
        <Button
          text={action.label}
          href={href}
          size="sm"
          variant="primary"
          shouldFill
          onAnalyticsEvent={() => {
            if (action.kind === "upgrade") onActionClick?.("upgrade");
            if (action.kind === "talkToUs") onActionClick?.("talk_to_us");
          }}
        />
      )}
    </div>
  );
}
