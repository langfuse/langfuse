const GITHUB_NEW_DISCUSSION_URL =
  "https://github.com/orgs/langfuse/discussions/new";

const DISCUSSION_CATEGORY = "ideas";

export type GatewayFeatureRequestKind = "provider" | "guardrail";

const FEATURE_REQUEST_TITLES: Record<GatewayFeatureRequestKind, string> = {
  provider: "feat(ai-gateway): support new provider: ",
  guardrail: "feat(ai-gateway): support new guardrail: ",
};

/** Prefilled GitHub Discussion URL for requesting a new AI Gateway provider or guardrail. */
export function buildGatewayFeatureRequestUrl(kind: GatewayFeatureRequestKind) {
  const params = new URLSearchParams({
    category: DISCUSSION_CATEGORY,
    title: FEATURE_REQUEST_TITLES[kind],
  });

  return `${GITHUB_NEW_DISCUSSION_URL}?${params.toString()}`;
}
