import { ArrowUpRight } from "@langfuse/icons";

import {
  buildGatewayFeatureRequestUrl,
  type GatewayFeatureRequestKind,
} from "@/src/features/ai-gateway/fns/buildGatewayFeatureRequestUrl";

const REQUEST_ARIA_LABELS: Record<GatewayFeatureRequestKind, string> = {
  provider: "Request new provider",
  guardrail: "Request new guardrail",
};

export type GatewayRequestNewLinkProps = {
  kind: GatewayFeatureRequestKind;
};

/** Opens a prefilled GitHub feature-request issue for a new AI Gateway provider or guardrail. */
export function GatewayRequestNewLink({ kind }: GatewayRequestNewLinkProps) {
  return (
    <a
      href={buildGatewayFeatureRequestUrl(kind)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={REQUEST_ARIA_LABELS[kind]}
      className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex shrink-0 items-center gap-1 rounded-sm text-xs whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
    >
      Request new
      <ArrowUpRight size="sm" aria-hidden />
    </a>
  );
}
