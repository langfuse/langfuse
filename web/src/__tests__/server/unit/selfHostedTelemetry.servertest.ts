import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "@/src/env.mjs";
import { SELF_HOSTED_TELEMETRY_POSTHOG_CONFIG } from "@/src/features/posthog-analytics/ServerPosthog";
import {
  createSelfHostedTelemetryPosthog,
  isSelfHostedTelemetryEnabled,
} from "@/src/features/telemetry";
import { env as sharedEnv } from "@langfuse/shared/src/env";

/**
 * Self-hosted instance telemetry across deployment modes. Whether the job runs
 * is decided by `isSelfHostedTelemetryEnabled`; when it runs, it always
 * reports to Langfuse's telemetry project, whatever TELEMETRY_ENABLED or the
 * deployment's own NEXT_PUBLIC_POSTHOG_* say.
 */

const { postHogConstructor, captureMock } = vi.hoisted(() => ({
  postHogConstructor: vi.fn(),
  captureMock: vi.fn(),
}));

vi.mock("posthog-node", () => ({
  PostHog: class {
    constructor(...args: unknown[]) {
      postHogConstructor(...args);
    }
    capture = captureMock;
    disable = vi.fn().mockResolvedValue(undefined);
    shutdown = vi.fn().mockResolvedValue(undefined);
    flush = vi.fn().mockResolvedValue(undefined);
    debug = vi.fn();
  },
}));

const CUSTOMER_POSTHOG = {
  NEXT_PUBLIC_POSTHOG_KEY: "phc_customer",
  NEXT_PUBLIC_POSTHOG_HOST: "https://posthog.customer.example",
};

const modes: Array<{
  mode: string;
  env: Record<string, string | undefined>;
  sendsTelemetry: boolean;
}> = [
  {
    mode: "Langfuse Cloud",
    env: { NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "EU", ...CUSTOMER_POSTHOG },
    sendsTelemetry: false,
  },
  {
    mode: "Langfuse Cloud with a license key",
    env: {
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "US",
      LANGFUSE_EE_LICENSE_KEY: "langfuse_ee_test",
    },
    sendsTelemetry: false,
  },
  { mode: "self-hosted OSS, default", env: {}, sendsTelemetry: true },
  {
    mode: "self-hosted OSS with its own PostHog",
    env: CUSTOMER_POSTHOG,
    sendsTelemetry: true,
  },
  {
    mode: "self-hosted OSS, TELEMETRY_ENABLED=false",
    env: { TELEMETRY_ENABLED: "false", ...CUSTOMER_POSTHOG },
    sendsTelemetry: false,
  },
  {
    mode: "self-hosted EE, TELEMETRY_ENABLED=false",
    env: {
      LANGFUSE_EE_LICENSE_KEY: "langfuse_ee_test",
      TELEMETRY_ENABLED: "false",
    },
    sendsTelemetry: true,
  },
  {
    mode: "self-hosted EE with its own PostHog, TELEMETRY_ENABLED=false",
    env: {
      LANGFUSE_EE_LICENSE_KEY: "langfuse_pro_test",
      TELEMETRY_ENABLED: "false",
      ...CUSTOMER_POSTHOG,
    },
    sendsTelemetry: true,
  },
  {
    mode: "self-hosted with the telemetry opt-out entitlement",
    env: { LANGFUSE_EE_LICENSE_KEY: "lf_gov_test", TELEMETRY_ENABLED: "true" },
    sendsTelemetry: false,
  },
];

const ENV_NAMES = [
  "NEXT_PUBLIC_LANGFUSE_CLOUD_REGION",
  "LANGFUSE_EE_LICENSE_KEY",
  "TELEMETRY_ENABLED",
  "NEXT_PUBLIC_POSTHOG_KEY",
  "NEXT_PUBLIC_POSTHOG_HOST",
] as const;
const originalEnv = Object.fromEntries(
  ENV_NAMES.map((name) => [name, env[name]]),
);
const originalSharedLicenseKey = sharedEnv.LANGFUSE_EE_LICENSE_KEY;

const setEnv = (values: Record<string, string | undefined>) => {
  Object.assign(
    env,
    Object.fromEntries(ENV_NAMES.map((name) => [name, values[name]])),
  );
  // The self-hosted plan, and with it the opt-out entitlement, is read from
  // the shared package's env.
  sharedEnv.LANGFUSE_EE_LICENSE_KEY = values.LANGFUSE_EE_LICENSE_KEY;
};

describe("self-hosted telemetry deployment modes", () => {
  beforeEach(() => {
    postHogConstructor.mockClear();
    captureMock.mockClear();
  });

  afterEach(() => {
    Object.assign(env, originalEnv);
    sharedEnv.LANGFUSE_EE_LICENSE_KEY = originalSharedLicenseKey;
  });

  it.each(modes)("$mode", ({ env: modeEnv, sendsTelemetry }) => {
    setEnv(modeEnv);

    expect(isSelfHostedTelemetryEnabled()).toBe(sendsTelemetry);
    if (!sendsTelemetry) return;

    const event = { distinctId: "docker:instance", event: "telemetry" };
    createSelfHostedTelemetryPosthog().capture(event);

    expect(postHogConstructor).toHaveBeenCalledWith(
      SELF_HOSTED_TELEMETRY_POSTHOG_CONFIG.apiKey,
      { host: SELF_HOSTED_TELEMETRY_POSTHOG_CONFIG.host },
    );
    expect(captureMock).toHaveBeenCalledWith(event);
  });
});
