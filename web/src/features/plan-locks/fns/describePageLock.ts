import { type ComponentProps } from "react";

import { type UpgradePrompt } from "@/src/features/plan-locks/components/UpgradePrompt/UpgradePrompt";
import { planDialogHref } from "@/src/ee/features/billing/utils/planDialogLink";
import {
  type FeatureCopy,
  lockCopy,
  TALK_TO_US_HREF,
} from "@/src/features/plan-locks/constants/lockCopy";
import { planCopyName } from "@/src/features/plan-locks/fns/planCopyName";
import { withAppLockRef } from "@/src/features/plan-locks/fns/withAppLockRef";
import { type LockId, type LockState } from "@/src/features/plan-locks/types";

type PageLockCopy = Omit<ComponentProps<typeof UpgradePrompt>, "size">;

const nextStepOf = (
  id: LockId,
  state: Extract<LockState, { kind: "plan" }>,
  organizationId: string | undefined,
): PageLockCopy["nextStep"] => {
  const lifting = planCopyName(state.liftingPlan);
  if (state.via === "talkToUs")
    return {
      type: "link",
      text: "Talk to sales",
      href: withAppLockRef(TALK_TO_US_HREF),
    };
  if (state.via === "upgrade" && organizationId)
    return {
      type: "link",
      text: `Upgrade to ${lifting}`,
      href: planDialogHref(organizationId, "lock", state.liftingPlan, id),
    };
  return { type: "note", text: `Ask an owner to upgrade to ${lifting}.` };
};

/** What a locked page or section shows for a feature the plan doesn't include. */
export function describePageLock({
  id,
  state,
  organizationId,
}: {
  id: LockId;
  state: Extract<LockState, { kind: "plan" }>;
  organizationId: string | undefined;
}): PageLockCopy | null {
  const copy: FeatureCopy | object = lockCopy[id];
  if (!("title" in copy)) return null;
  return {
    icon: copy.icon,
    title: copy.title,
    description: copy.description,
    nextStep: nextStepOf(id, state, organizationId),
    learnMore: { text: "Learn more", href: withAppLockRef(copy.docsHref) },
  };
}
