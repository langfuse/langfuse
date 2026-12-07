const GITHUB_NEW_ISSUE_URL = "https://github.com/langfuse/langfuse/issues/new";

const GATEWAY_FEATURE_REQUEST_LABELS = ["feature", "feat-ai-gateway"] as const;

export type GatewayFeatureRequestKind = "provider" | "guardrail";

const FEATURE_REQUEST_PREFILL: Record<
  GatewayFeatureRequestKind,
  { title: string; body: string }
> = {
  provider: {
    title: "feat(ai-gateway): support new provider: ",
    body: [
      "### Provider",
      "<!-- Name of the provider and link to its API documentation -->",
      "",
      "### Use case",
      "<!-- Which models or capabilities would you like to route through the AI Gateway? -->",
    ].join("\n"),
  },
  guardrail: {
    title: "feat(ai-gateway): support new guardrail: ",
    body: [
      "### Guardrail type or provider",
      "<!-- Name of the guardrail type or third-party provider, and link to its documentation if applicable -->",
      "",
      "### Use case",
      "<!-- What should this guardrail detect or enforce (e.g. block, redact, log)? -->",
    ].join("\n"),
  },
};

/** Prefilled GitHub new-issue URL for requesting a new AI Gateway provider or guardrail. */
export function buildGatewayFeatureRequestUrl(kind: GatewayFeatureRequestKind) {
  const prefill = FEATURE_REQUEST_PREFILL[kind];
  const params = new URLSearchParams({
    title: prefill.title,
    body: prefill.body,
    labels: GATEWAY_FEATURE_REQUEST_LABELS.join(","),
  });

  return `${GITHUB_NEW_ISSUE_URL}?${params.toString()}`;
}
