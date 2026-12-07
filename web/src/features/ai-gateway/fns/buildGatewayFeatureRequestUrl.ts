const GITHUB_NEW_ISSUE_URL = "https://github.com/langfuse/langfuse/issues/new";

const GATEWAY_REQUEST_TEMPLATE = "ai-gateway-request.yml";

export type GatewayFeatureRequestKind = "provider" | "guardrail";

const FEATURE_REQUEST_PREFILL: Record<
  GatewayFeatureRequestKind,
  { title: string; category: string }
> = {
  provider: {
    title: "feat(ai-gateway): support new provider: ",
    category: "Provider",
  },
  guardrail: {
    title: "feat(ai-gateway): support new guardrail: ",
    category: "Guardrail",
  },
};

/** Prefilled GitHub issue-form URL for requesting a new AI Gateway provider or guardrail. */
export function buildGatewayFeatureRequestUrl(kind: GatewayFeatureRequestKind) {
  const prefill = FEATURE_REQUEST_PREFILL[kind];
  const params = new URLSearchParams({
    template: GATEWAY_REQUEST_TEMPLATE,
    title: prefill.title,
    category: prefill.category,
  });

  return `${GITHUB_NEW_ISSUE_URL}?${params.toString()}`;
}
