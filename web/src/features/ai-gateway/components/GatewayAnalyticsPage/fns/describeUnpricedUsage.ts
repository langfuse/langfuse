import type { GatewayUnpricedUsage } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/fns/summarizeUnpricedUsage";

import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";

/** "12 requests (3.4K tokens)" */
export function describeUnpricedUsage(usage: GatewayUnpricedUsage) {
  const requests = `${formatNumber(usage.requests, { minimumFractionDigits: 0, maximumFractionDigits: 0 })} ${usage.requests === 1 ? "request" : "requests"}`;
  return `${requests} (${formatNumber(usage.tokens, { notation: "compact" })} tokens)`;
}
