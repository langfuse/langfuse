import type { CloudRegionName } from "@/src/features/organizations/cloudRegions";

export type GatewayFeedbackMode = "hidden" | "feedback-form" | "book-call";

/**
 * Non-HIPAA Langfuse Cloud opens the full feedback modal (quick note + call
 * booking). Self-hosted deployments cannot submit notes to Langfuse's Slack
 * intake, so they link straight to booking a call. HIPAA and custom support
 * deployments hide the card.
 */
export function getGatewayFeedbackMode({
  isLangfuseCloud,
  region,
  hasCustomSupportHref,
}: {
  isLangfuseCloud: boolean;
  region: CloudRegionName | undefined;
  hasCustomSupportHref: boolean;
}): GatewayFeedbackMode {
  if (hasCustomSupportHref || region === "HIPAA") return "hidden";
  if (isLangfuseCloud) return "feedback-form";
  return "book-call";
}
