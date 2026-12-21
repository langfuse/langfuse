import { signOut } from "next-auth/react";
import posthog from "posthog-js";
import { env } from "@/src/env.mjs";
import { isPostHogClientEnabled } from "@/src/features/posthog-analytics/productAnalyticsAvailability";
import { getSafeRedirectPath, stripBasePath } from "@/src/utils/redirect";
import { clearV4BetaEnabledSentryTag } from "@/src/utils/sentryV4BetaTag";
import { clearAgentNameSnapshots } from "@/src/features/agents/lib/nameSnapshot";

/**
 * Canonical client-side sign-out.
 *
 * Clears session-scoped storage and resets the PostHog identity (so
 * post-logout analytics aren't attributed to the previous user on shared
 * devices), then signs out to the base-path-aware sign-in route.
 *
 * Used by every sign-out entry point — the sidebar NavUser (via AppLayout),
 * the mobile TopbarAccount, and account-switch actions — so cleanup stays in
 * one place.
 */
export const signOutCleanly = async (options?: { targetPath?: string }) => {
  sessionStorage.clear();
  clearAgentNameSnapshots();
  // NextAuth redirecting signOut unloads the page before UserTracking can
  // see `unauthenticated`. Drop the pageload cache here so the sign-in
  // hard load is not tagged with the previous user's v4 state.
  clearV4BetaEnabledSentryTag();
  if (isPostHogClientEnabled()) {
    posthog.reset();
  }
  const params = new URLSearchParams();
  // On preview deployments the sign-in page signs visitors back in
  // automatically; an explicit sign-out must land on the opted-out form or
  // staying signed out via the UI is impossible.
  if (env.NEXT_PUBLIC_PREVIEW_DEMO_AUTO_SIGN_IN === "true") {
    params.set("autoSignIn", "false");
  }
  if (options?.targetPath) {
    const safeTargetPath = stripBasePath(
      getSafeRedirectPath(options.targetPath),
    );
    if (safeTargetPath !== "/") {
      params.set("targetPath", safeTargetPath);
    }
  }
  const query = params.toString();
  await signOut({
    callbackUrl: `${env.NEXT_PUBLIC_BASE_PATH ?? ""}/auth/sign-in${query ? `?${query}` : ""}`,
  });
};
