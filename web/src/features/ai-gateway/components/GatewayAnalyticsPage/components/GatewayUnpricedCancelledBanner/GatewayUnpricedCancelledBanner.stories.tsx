import preview from "@/.storybook/preview";
import { GatewayUnpricedCancelledBanner } from "./GatewayUnpricedCancelledBanner";

const TRACES_HREF =
  "/project/proj-1/traces?filter=metadata%3BstringObject%3Blangfuse.gateway.spend.uncharged_reason%3B%3D%3Bunpriced_cancelled&dateRange=7d";

const meta = preview.meta({
  component: GatewayUnpricedCancelledBanner,
});

export const MultipleRequests = meta.story({
  args: {
    count: 12,
    tracesHref: TRACES_HREF,
  },
});

export const SingleRequest = meta.story({
  args: {
    count: 1,
    tracesHref: TRACES_HREF,
  },
});

export const WithoutTracesAccess = meta.story({
  args: {
    count: 4,
    tracesHref: null,
  },
});
