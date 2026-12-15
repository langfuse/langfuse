import { type Plan } from "@langfuse/shared";

import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { LinkClicks } from "@/src/features/plan-locks/components/LinkClicks/LinkClicks";
import { planDialogHref } from "@/src/ee/features/billing/utils/planDialogLink";
import { TALK_TO_US_HREF } from "@/src/features/plan-locks/constants/lockCopy";
import { describeLock } from "@/src/features/plan-locks/fns/describeLock";
import { withAppLockRef } from "@/src/features/plan-locks/fns/withAppLockRef";
import { type LockState } from "@/src/features/plan-locks/types";
import { usePlanLockTracking } from "@/src/features/plan-locks/usePlanLockTracking";

type DataHistoryNoteProps = {
  state: Extract<LockState, { kind: "plan" }>;
  plan: Plan;
  organizationId: string | undefined;
};

/** One line above a page's charts when its range was cut to the plan's history: what is shown, and the plan that keeps more. */
export function DataHistoryNote({
  state,
  plan,
  organizationId,
}: DataHistoryNoteProps) {
  const { lines, action } = describeLock({ id: "data-history", state, plan });
  const { onActionClick: trackAction } = usePlanLockTracking({
    lockId: "data-history",
    surface: "history_note",
    state,
    plan,
  });
  return (
    <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 px-1 pb-2 text-sm">
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
      {action?.kind === "upgrade" && organizationId && (
        <LinkClicks onLinkClick={() => trackAction("upgrade")}>
          <InlineButton
            text={action.label}
            href={planDialogHref(
              organizationId,
              "lock",
              state.liftingPlan,
              "data-history",
            )}
          />
        </LinkClicks>
      )}
      {action?.kind === "talkToUs" && (
        <LinkClicks onLinkClick={() => trackAction("talk_to_us")}>
          <InlineButton
            text={action.label}
            href={withAppLockRef(TALK_TO_US_HREF)}
          />
        </LinkClicks>
      )}
    </div>
  );
}
