import { getReplay } from "@sentry/nextjs";
import { hasAgentIdentityInUrl } from "@/src/features/posthog-analytics/agentsTelemetryPrivacy";

/**
 * The recorder's raw page-URL events have no supported redaction hook. Drop the
 * pending buffer before navigating to an identity URL. Replay stays stopped for
 * this document: the SDK's start methods override its sampling decision.
 */
export function stopReplayForAgentNavigation(url: string): void {
  if (hasAgentIdentityInUrl(url)) getReplay()?.stop({ flush: false });
}
