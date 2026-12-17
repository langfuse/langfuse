import { type Plan } from "@langfuse/shared";
import { type CloudPlan } from "@/src/ee/features/billing/constants/pricingPlans";
import { planCopyName } from "@/src/features/plan-locks/fns/planCopyName";
import {
  type FeatureCopy,
  type LimitCopy,
  lockCopy,
} from "@/src/features/plan-locks/constants/lockCopy";
import { planLimit } from "@/src/features/plan-locks/fns/planLimit";
import { locks } from "@/src/features/plan-locks/constants/locks";
import { type LockId, type LockState } from "@/src/features/plan-locks/types";

/** What a lock says: its sentences, the one way forward, and the feature's docs. */
export type LockDescription = {
  lines: string[];
  action?: {
    kind: "upgrade" | "talkToUs" | "contactSupport";
    label: string;
  };
  /** The feature's docs; features only, a limit's sentence says it all. */
  learnMore?: string;
};

/** Plans without a history limit are sold as 3 years of history. */
const ADVERTISED_FULL_HISTORY = "3 years";

const TALK_TO_SALES = "Talk to sales";

const noun = (copy: LimitCopy, count: number) =>
  count === 1 ? copy.noun[0] : copy.noun[1];

/** "your only queue", "all 2 alerts". */
const usedUp = (copy: LimitCopy, max: number) =>
  max === 1 ? `your only ${noun(copy, 1)}` : `all ${max} ${noun(copy, max)}`;

/** What the lifting plan adds: "3 queues", "unlimited seats", "90 days". */
const gainOn = (id: LockId, copy: LimitCopy, liftingPlan: CloudPlan) => {
  const rule = locks[id];
  if (rule.kind !== "limit") return "";
  const next = planLimit(liftingPlan, rule);
  if (id === "data-history")
    return next === Infinity ? ADVERTISED_FULL_HISTORY : `${next} days`;
  return next === Infinity
    ? `unlimited ${copy.noun[1]}`
    : `${next} ${noun(copy, next)}`;
};

const article = (planName: string) => (/^[AEIOU]/.test(planName) ? "an" : "a");

type PlanState = Extract<LockState, { kind: "plan" }>;

/** "upgrade to Core for 3 queues", "ask an owner to upgrade to Core", "talk to sales". */
const wayForward = (state: PlanState, gain: string) => {
  const lifting = planCopyName(state.liftingPlan);
  if (state.via === "askOwner") return `ask an owner to upgrade to ${lifting}`;
  if (state.via === "talkToUs")
    return state.liftingPlan === "cloud:enterprise" && gain
      ? `talk to sales about Enterprise for ${gain}`
      : "talk to sales";
  return gain ? `upgrade to ${lifting} for ${gain}` : `upgrade to ${lifting}`;
};

const actionOf = (state: PlanState): LockDescription["action"] => {
  if (state.via === "upgrade")
    return {
      kind: "upgrade",
      label: `Upgrade to ${planCopyName(state.liftingPlan)}`,
    };
  if (state.via === "talkToUs")
    return { kind: "talkToUs", label: TALK_TO_SALES };
  return undefined;
};

const describeLimit = (
  id: LockId,
  copy: LimitCopy,
  state: PlanState,
  plan: Plan,
  max: number,
): string => {
  const planName = planCopyName(plan);
  const gain = gainOn(id, copy, state.liftingPlan);
  if (id === "data-history")
    return `${planName} keeps ${max} days of history, so this shows the last ${max} days. To see further back, ${wayForward(state, gain)}.`;
  return `You've used ${usedUp(copy, max)} on ${planName}. To ${copy.more}, ${wayForward(state, gain)}.`;
};

const describeFeature = (copy: FeatureCopy, state: PlanState): string[] => {
  const lifting = planCopyName(state.liftingPlan);
  const verb = copy.isPlural ? "are" : "is";
  const lines = [
    `${copy.label} ${verb} ${article(lifting)} ${lifting} feature. ${copy.value}.`,
  ];
  return state.via === "askOwner"
    ? [...lines, "Only an owner can upgrade."]
    : lines;
};

const describePlanLock = (
  id: LockId,
  state: PlanState,
  plan: Plan,
): LockDescription => {
  const copy: FeatureCopy | LimitCopy = lockCopy[id];
  const action = actionOf(state);
  if ("noun" in copy)
    return {
      lines: [describeLimit(id, copy, state, plan, state.limit?.max ?? 0)],
      action,
    };
  return {
    lines: describeFeature(copy, state),
    action,
    learnMore: copy.docsHref,
  };
};

/** The words a lock is shown with, for one user on one plan. */
export function describeLock({
  id,
  state,
  plan,
}: {
  id: LockId;
  state: LockState;
  plan: Plan;
}): LockDescription {
  const copy = lockCopy[id];
  switch (state.kind) {
    case "open":
      return { lines: [] };
    case "usage":
      if (!("noun" in copy)) return { lines: [] };
      return {
        lines: [
          `${state.used} of ${state.max} ${noun(copy, state.max)} on ${planCopyName(plan)}`,
        ],
      };
    case "role":
      return {
        lines: [
          `Your role can't ${copy.action}. Ask an admin to change your role.`,
        ],
      };
    case "unavailable":
      if (state.limit && "noun" in copy)
        return {
          lines: [
            `You've used ${usedUp(copy, state.limit.max)} on ${planCopyName(plan)}. To ${copy.more}, contact support.`,
          ],
          action: { kind: "contactSupport", label: "Contact support" },
        };
      return { lines: ["This feature is not available in your current plan."] };
    case "plan":
      return describePlanLock(id, state, plan);
  }
}
