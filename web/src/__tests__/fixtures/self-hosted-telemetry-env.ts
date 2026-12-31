import { env } from "@/src/env.mjs";
import type { env as SharedEnv } from "@langfuse/shared/src/env";

const TELEMETRY_ENV_NAMES = [
  "NEXT_PUBLIC_LANGFUSE_CLOUD_REGION",
  "LANGFUSE_EE_LICENSE_KEY",
  "TELEMETRY_ENABLED",
  "NEXT_PUBLIC_POSTHOG_KEY",
  "NEXT_PUBLIC_POSTHOG_HOST",
] as const;

type TelemetryEnv = Partial<
  Record<(typeof TELEMETRY_ENV_NAMES)[number], string>
>;

/**
 * Sets the env that decides whether self-hosted telemetry is sent and where.
 * The self-hosted plan, and with it the license-key rules, is read from the
 * shared package's env, so both env objects are set together.
 *
 * Pass the test file's own `@langfuse/shared/src/env` import: the server test
 * config gives shared-source aliases only to files that import it, and
 * without them this would set a different copy of the shared env.
 */
export const selfHostedTelemetryEnv = (sharedEnv: typeof SharedEnv) => {
  const originalEnv = Object.fromEntries(
    TELEMETRY_ENV_NAMES.map((name) => [name, env[name]]),
  );
  const originalSharedLicenseKey = sharedEnv.LANGFUSE_EE_LICENSE_KEY;

  return {
    /** Sets every telemetry variable; those not given are unset. */
    set: (values: TelemetryEnv) => {
      Object.assign(
        env,
        Object.fromEntries(
          TELEMETRY_ENV_NAMES.map((name) => [name, values[name]]),
        ),
      );
      sharedEnv.LANGFUSE_EE_LICENSE_KEY = values.LANGFUSE_EE_LICENSE_KEY;
    },
    restore: () => {
      Object.assign(env, originalEnv);
      sharedEnv.LANGFUSE_EE_LICENSE_KEY = originalSharedLicenseKey;
    },
  };
};
