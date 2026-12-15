import type { TypedFilter } from "@langfuse/shared/query";

/**
 * The ingestion project can also receive SDK traffic; only observations
 * ingestion attributed to a gateway key count as gateway usage.
 */
export const GATEWAY_TRAFFIC_FILTER: TypedFilter<"observations", "v2"> = {
  column: "aiGatewayKeyId",
  operator: "is not null",
  value: "",
  type: "null",
};
