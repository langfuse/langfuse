import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";

/** A budget amount or spend in USD, with cents only when there are any. */
export function formatGatewayBudgetUsd(value: number) {
  return formatUsd(value, 0, 2);
}
