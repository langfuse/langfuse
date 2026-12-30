import {
  type CloudPlan,
  cloudPlans,
} from "@/src/ee/features/billing/constants/pricingPlans";
import { locks } from "@/src/features/plan-locks/constants/locks";
import { type LockId } from "@/src/features/plan-locks/types";

/** Where a link into the plan dialog came from; "link" covers anything unknown. */
const PLAN_DIALOG_LINK_SOURCES = ["sidebar", "coupon", "lock", "link"] as const;
export type PlanDialogLinkSource = (typeof PLAN_DIALOG_LINK_SOURCES)[number];

/** Where the plan picker was opened from: a link's source, or the billing page's own button. */
export const PLAN_PICKER_SOURCES = [
  ...PLAN_DIALOG_LINK_SOURCES,
  "billing_page",
] as const;
export type PlanPickerSource = (typeof PLAN_PICKER_SOURCES)[number];

/** How the plan picker was reached, carried to the checkout and plan-change events. */
export type PlanPickerEntry = {
  source: PlanPickerSource;
  lockId: LockId | null;
};

const PLANS_PARAM = "plans";
const SOURCE_PARAM = "source";
const PLAN_PARAM = "plan";
const LOCK_PARAM = "lock";

const planSlug = (plan: CloudPlan) => plan.replace("cloud:", "");

/** The query string that opens the plan dialog on the billing page, on the given plan and naming the lock it came from when there are. */
export const planDialogSearch = (
  source: PlanDialogLinkSource,
  plan?: CloudPlan,
  lockId?: LockId,
) =>
  `?${PLANS_PARAM}=open&${SOURCE_PARAM}=${source}` +
  (plan ? `&${PLAN_PARAM}=${planSlug(plan)}` : "") +
  (lockId ? `&${LOCK_PARAM}=${lockId}` : "");

/** The billing page of an organization with its plan dialog open, on the given plan when there is one. */
export const planDialogHref = (
  orgId: string,
  source: PlanDialogLinkSource,
  plan?: CloudPlan,
  lockId?: LockId,
) =>
  `/organization/${orgId}/settings/billing${planDialogSearch(source, plan, lockId)}`;

type Query = Record<string, string | string[] | undefined>;

/** The source of a link that asks for the plan dialog, or null when the query asks for nothing. */
export function planDialogSourceFromQuery(
  query: Query,
): PlanDialogLinkSource | null {
  if (query[PLANS_PARAM] !== "open") return null;
  const source = query[SOURCE_PARAM];
  return PLAN_DIALOG_LINK_SOURCES.find((known) => known === source) ?? "link";
}

/** The plan a link asks the plan dialog to open on, or null when it names none or an unknown one. */
export function planFromQuery(query: Query): CloudPlan | null {
  const slug = query[PLAN_PARAM];
  return cloudPlans.find((plan) => planSlug(plan) === slug) ?? null;
}

/** The lock a link into the plan dialog came from, or null when it names none or an unknown one. */
export function lockFromQuery(query: Query): LockId | null {
  const id = query[LOCK_PARAM];
  return typeof id === "string" && Object.hasOwn(locks, id)
    ? (id as LockId)
    : null;
}

/** The query without the plan dialog's parameters. */
export function withoutPlanDialogParams(query: Query): Query {
  const {
    [PLANS_PARAM]: _plans,
    [SOURCE_PARAM]: _source,
    [PLAN_PARAM]: _plan,
    [LOCK_PARAM]: _lock,
    ...rest
  } = query;
  return rest;
}
