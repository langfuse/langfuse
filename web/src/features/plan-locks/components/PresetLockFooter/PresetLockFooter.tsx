import { type Plan } from "@langfuse/shared";

import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { planDialogHref } from "@/src/ee/features/billing/utils/planDialogLink";
import { LinkClicks } from "@/src/features/plan-locks/components/LinkClicks/LinkClicks";
import { TALK_TO_US_HREF } from "@/src/features/plan-locks/constants/lockCopy";
import { locks } from "@/src/features/plan-locks/constants/locks";
import { planCopyName } from "@/src/features/plan-locks/fns/planCopyName";
import { planLimit } from "@/src/features/plan-locks/fns/planLimit";
import { withAppLockRef } from "@/src/features/plan-locks/fns/withAppLockRef";
import { type LockState } from "@/src/features/plan-locks/types";
import { usePlanLockTracking } from "@/src/features/plan-locks/usePlanLockTracking";

type PresetLockFooterProps = {
  state: Extract<LockState, { kind: "plan" }>;
  plan: Plan;
  organizationId: string | undefined;
};

/** Under the date range presets: how far back the plan reads, and the one way forward. */
export function PresetLockFooter({
  state,
  plan,
  organizationId,
}: PresetLockFooterProps) {
  const { onActionClick: trackAction } = usePlanLockTracking({
    lockId: "data-history",
    surface: "date_picker",
    state,
    plan,
  });
  const rule = locks["data-history"];
  const lifting = planCopyName(state.liftingPlan);
  const keeps = `${planCopyName(plan)} keeps ${planLimit(plan, rule)} days.`;
  return (
    // w-0 min-w-full: wraps to the presets' width instead of widening the menu.
    <div className="text-muted-foreground -mx-1 mt-1 -mb-1 flex w-0 min-w-full flex-wrap items-baseline gap-x-2 gap-y-1 border-t px-3 py-2 text-xs">
      <span>
        {state.via === "askOwner" ? `${keeps} Ask an owner to upgrade.` : keeps}
      </span>
      {state.via === "upgrade" && organizationId && (
        <LinkClicks onLinkClick={() => trackAction("upgrade")}>
          <InlineButton
            text={`Upgrade to ${lifting}`}
            href={planDialogHref(
              organizationId,
              "lock",
              state.liftingPlan,
              "data-history",
            )}
          />
        </LinkClicks>
      )}
      {state.via === "talkToUs" && (
        <LinkClicks onLinkClick={() => trackAction("talk_to_us")}>
          <InlineButton
            text="Talk to sales"
            href={withAppLockRef(TALK_TO_US_HREF)}
          />
        </LinkClicks>
      )}
    </div>
  );
}
