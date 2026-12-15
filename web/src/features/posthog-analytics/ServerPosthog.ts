import { env } from "@/src/env.mjs";
import { isProductAnalyticsAvailable } from "@/src/features/posthog-analytics/productAnalyticsAvailability";
import { PostHog } from "posthog-node";

/**
 * Langfuse's own PostHog project for self-hosted instance telemetry. A
 * self-hosted deployment's NEXT_PUBLIC_POSTHOG_* configures its own product
 * analytics and must not redirect instance telemetry.
 */
export const SELF_HOSTED_TELEMETRY_POSTHOG_CONFIG = {
  apiKey: "phc_zkMwFajk8ehObUlMth0D7DtPItFnxETi3lmSvyQDrwB",
  host: "https://eu.posthog.com",
} as const;

export class ServerPosthog {
  private posthog: PostHog | null;
  private optOut: Promise<void> | undefined;

  /**
   * Without a config, the client uses NEXT_PUBLIC_POSTHOG_* and falls back to
   * the telemetry project unless TELEMETRY_ENABLED=false.
   */
  constructor(config?: { apiKey: string; host: string }) {
    const telemetryEnabled = env.TELEMETRY_ENABLED !== "false";

    const apiKey =
      config?.apiKey ??
      env.NEXT_PUBLIC_POSTHOG_KEY ??
      (telemetryEnabled ? SELF_HOSTED_TELEMETRY_POSTHOG_CONFIG.apiKey : null);
    const host =
      config?.host ??
      env.NEXT_PUBLIC_POSTHOG_HOST ??
      (telemetryEnabled ? SELF_HOSTED_TELEMETRY_POSTHOG_CONFIG.host : null);

    if (apiKey && host) {
      this.posthog = new PostHog(apiKey, { host });
      if (process.env.NODE_ENV === "development") this.posthog.debug();
      // Unlike the browser SDK, posthog-node disable() is a local opt-out:
      // capture becomes a no-op and nothing is sent. HIPAA uses this instead
      // of skipping construction. The flag flips synchronously; the promise is
      // kept so the constructor does not float it.
      if (!isProductAnalyticsAvailable()) {
        this.optOut = this.posthog.disable();
      }
    } else {
      this.posthog = null;
    }
  }

  capture(...args: Parameters<PostHog["capture"]>) {
    this.posthog?.capture(...args);
  }

  async shutdown() {
    await this.optOut;
    await this.posthog?.shutdown();
  }

  async flush() {
    await this.posthog?.flush();
  }
}

let sharedServerPosthog: ServerPosthog | undefined;

/**
 * The process's shared client for callers that only capture. It sends in the
 * background and is never shut down, so a capture never waits on PostHog.
 */
export const getServerPosthog = (): ServerPosthog => {
  if (!sharedServerPosthog) {
    sharedServerPosthog = new ServerPosthog();
  }
  return sharedServerPosthog;
};
