// Langfuse Cloud only

export const CHB_ACTIVATION_POLL_INTERVAL_MS = 3_000;
// The webhook usually attaches the plan 20-30s after the user is back, so
// 90s of polling covers it with margin before the banner hands over to the
// user.
export const CHB_ACTIVATION_MAX_POLLS = 30;

export type ChbCheckoutActivationState =
  | "activating"
  | "activated"
  | "unconfirmed";

type ChbBillingBlock =
  | { attachedPlanId?: string | null; paymentStatus?: string | null }
  | null
  | undefined;

/**
 * Whether the organization's ClickHouse Billing plan is attached and paid. The
 * webhook also stores a plan whose first payment is pending or failed, and
 * such a plan does not lift a free-tier ingestion suspension yet.
 */
export const isChbPlanActive = (chb: ChbBillingBlock) =>
  Boolean(chb?.attachedPlanId) && chb?.paymentStatus === "active";

/**
 * What the billing page tells a user who is back from ClickHouse Billing
 * checkout. Success is confirmed only to a visit that waited for it: null
 * when the plan was already active before this visit polled, as on a reload
 * or a bookmarked return URL.
 */
export const resolveChbCheckoutActivationState = ({
  chb,
  polls,
  isPolling,
}: {
  chb: ChbBillingBlock;
  polls: number;
  isPolling: boolean;
}): ChbCheckoutActivationState | null => {
  if (isChbPlanActive(chb)) return polls > 0 || isPolling ? "activated" : null;
  return polls >= CHB_ACTIVATION_MAX_POLLS ? "unconfirmed" : "activating";
};
