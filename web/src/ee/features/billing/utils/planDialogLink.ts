import {
  type CloudPlan,
  cloudPlans,
} from "@/src/ee/features/billing/constants/pricingPlans";

/** Where a link into the plan dialog came from; "link" covers anything unknown. */
const PLAN_DIALOG_LINK_SOURCES = ["sidebar", "coupon", "lock", "link"] as const;
export type PlanDialogLinkSource = (typeof PLAN_DIALOG_LINK_SOURCES)[number];

const PLANS_PARAM = "plans";
const SOURCE_PARAM = "source";
const PLAN_PARAM = "plan";

const planSlug = (plan: CloudPlan) => plan.replace("cloud:", "");

/** The query string that opens the plan dialog on the billing page, on the given plan when there is one. */
export const planDialogSearch = (
  source: PlanDialogLinkSource,
  plan?: CloudPlan,
) =>
  `?${PLANS_PARAM}=open&${SOURCE_PARAM}=${source}` +
  (plan ? `&${PLAN_PARAM}=${planSlug(plan)}` : "");

/** The billing page of an organization with its plan dialog open, on the given plan when there is one. */
export const planDialogHref = (
  orgId: string,
  source: PlanDialogLinkSource,
  plan?: CloudPlan,
) => `/organization/${orgId}/settings/billing${planDialogSearch(source, plan)}`;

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

/** The query without the plan dialog's parameters. */
export function withoutPlanDialogParams(query: Query): Query {
  const {
    [PLANS_PARAM]: _plans,
    [SOURCE_PARAM]: _source,
    [PLAN_PARAM]: _plan,
    ...rest
  } = query;
  return rest;
}
