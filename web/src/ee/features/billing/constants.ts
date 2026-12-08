export const MAX_EVENTS_FREE_PLAN = 50_000;

/**
 * Query parameter ClickHouse Billing checkout returns to the billing page with.
 * CHB has a single return URL for a completed and an abandoned checkout, so it
 * marks that the user came back from checkout, not that they paid.
 */
export const CHB_CHECKOUT_RETURN_QUERY = {
  key: "checkout",
  value: "return",
} as const;

/**
 * Query parameter that marks an immediate ClickHouse Billing plan change still
 * waiting for the gateway's webhook; its value is the plan changed to.
 */
export const CHB_PLAN_CHANGE_QUERY_KEY = "plan_change";

/** Anchor of the spend alerts section on the billing page. */
export const SPEND_ALERTS_SECTION_ID = "spend-alerts";
