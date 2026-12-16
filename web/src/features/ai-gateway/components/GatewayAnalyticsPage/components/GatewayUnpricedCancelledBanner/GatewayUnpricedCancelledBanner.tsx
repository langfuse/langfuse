import { ArrowUpRight } from "@langfuse/icons";

import {
  Banner,
  type BannerAction,
} from "@/src/components/design-system/Banner/Banner";
import { GATEWAY_UNPRICED_CANCELLED_WINDOW_DAYS } from "@/src/features/ai-gateway/constants/gatewayUnpricedCancelled";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";

export type GatewayUnpricedCancelledBannerProps = {
  count: number;
  tracesHref?: string | null;
};

export function GatewayUnpricedCancelledBanner({
  count,
  tracesHref,
}: GatewayUnpricedCancelledBannerProps) {
  const actions: BannerAction[] | undefined = tracesHref
    ? [{ text: "View traces", href: tracesHref, icon: ArrowUpRight }]
    : undefined;

  return (
    <Banner
      variant="warning"
      title="Cancelled unpriced requests estimated at $0"
      actions={actions}
    >
      {describeUnpricedCancelled(count)}
    </Banner>
  );
}

function describeUnpricedCancelled(count: number) {
  if (count === 1) {
    return `1 spend-limited request on an unpriced model was cancelled mid-stream in the last ${GATEWAY_UNPRICED_CANCELLED_WINDOW_DAYS} days before the provider reported a cost, so it was estimated at $0.`;
  }

  return `${formatNumber(count, { minimumFractionDigits: 0, maximumFractionDigits: 0 })} spend-limited requests on unpriced models were cancelled mid-stream in the last ${GATEWAY_UNPRICED_CANCELLED_WINDOW_DAYS} days before the provider reported a cost, so they were estimated at $0.`;
}
