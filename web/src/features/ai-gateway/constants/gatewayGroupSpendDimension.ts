/**
 * Synthetic dimension field used by the Budgets -> Groups spend chart so
 * selected groups render one total-spend series per group rather than
 * breaking down by individual member user IDs.
 */
export const GATEWAY_GROUP_SPEND_DIMENSION = "aiGatewayGroupId";

/** The filter schema refuses an empty `any of` list, and no key, user, or group has this id. */
export const NO_GATEWAY_SPEND_SUBJECT_ID = "\u0000no-gateway-spend-subject";
