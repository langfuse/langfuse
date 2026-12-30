import type { GatewaySpendLimitScope as GatewaySpendLimitScopeColumn } from "@langfuse/shared/src/db";

/** Scopes that have their own organization-level default budget row. Groups without a budget inherit `USER_DEFAULT`. */
export type GatewayDefaultSpendLimitTarget = "API_KEY" | "USER";

/** The scope of the organization's default limit for keys or for users without a limit of their own. */
export const GATEWAY_DEFAULT_SPEND_LIMIT_SCOPES = {
  API_KEY: "API_KEY_DEFAULT",
  USER: "USER_DEFAULT",
} as const satisfies Record<
  GatewayDefaultSpendLimitTarget,
  GatewaySpendLimitScopeColumn
>;

/**
 * Joins a default or group limit's id and the key or user it applies to into
 * the limit id resolve sends. The gateway keys its counters by that id, so each
 * key or user counts its own spend separately.
 */
export const GATEWAY_DEFAULT_SPEND_LIMIT_ID_SEPARATOR = ":";
