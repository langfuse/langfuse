import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { env } from "@/src/env.mjs";
import { SELF_HOSTED_TELEMETRY_POSTHOG_CONFIG } from "@/src/features/posthog-analytics/ServerPosthog";
import {
  isSelfHostedTelemetryEnabled,
  startTelemetryScheduler,
  telemetry,
  TELEMETRY_CRON_JOB_NAME,
} from "@/src/features/telemetry";
import { prisma } from "@langfuse/shared/src/db";
import { env as sharedEnv } from "@langfuse/shared/src/env";

/**
 * Self-hosted instance telemetry across deployment modes, through the real
 * telemetry job. `isSelfHostedTelemetryEnabled` alone decides whether it
 * sends; when it does, it reports to Langfuse's telemetry project whatever
 * TELEMETRY_ENABLED or the deployment's own NEXT_PUBLIC_POSTHOG_* say.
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
    mode: "self-hosted with an unrecognized license key, TELEMETRY_ENABLED=false",
    env: {
      LANGFUSE_EE_LICENSE_KEY: "not-a-license",
      TELEMETRY_ENABLED: "false",
    },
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
let originalJob: Awaited<ReturnType<typeof prisma.cronJobs.findUnique>>;

const setEnv = (values: Record<string, string | undefined>) => {
  Object.assign(
    env,
    Object.fromEntries(ENV_NAMES.map((name) => [name, values[name]])),
  );
  // The self-hosted plan, and with it the opt-out entitlement, is read from
  // the shared package's env.
  sharedEnv.LANGFUSE_EE_LICENSE_KEY = values.LANGFUSE_EE_LICENSE_KEY;
};

const deleteTelemetryJob = () =>
  prisma.cronJobs.deleteMany({ where: { name: TELEMETRY_CRON_JOB_NAME } });

describe("self-hosted telemetry deployment modes", () => {
  beforeAll(async () => {
    originalJob = await prisma.cronJobs.findUnique({
      where: { name: TELEMETRY_CRON_JOB_NAME },
    });
  });

  beforeEach(async () => {
    postHogConstructor.mockClear();
    captureMock.mockClear();
    // The job only runs in production and outside CI.
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CI", "");
    await deleteTelemetryJob();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    Object.assign(env, originalEnv);
    sharedEnv.LANGFUSE_EE_LICENSE_KEY = originalSharedLicenseKey;
  });

  afterAll(async () => {
    await deleteTelemetryJob();
    if (originalJob) await prisma.cronJobs.create({ data: originalJob });
  });

  it.each(modes)("$mode", async ({ env: modeEnv, sendsTelemetry }) => {
    setEnv(modeEnv);

    expect(isSelfHostedTelemetryEnabled()).toBe(sendsTelemetry);
    await telemetry();

    const job = await prisma.cronJobs.findUnique({
      where: { name: TELEMETRY_CRON_JOB_NAME },
    });
    if (!sendsTelemetry) {
      expect(captureMock).not.toHaveBeenCalled();
      expect(job).toBeNull();
      return;
    }

    expect(postHogConstructor).toHaveBeenCalledWith(
      SELF_HOSTED_TELEMETRY_POSTHOG_CONFIG.apiKey,
      { host: SELF_HOSTED_TELEMETRY_POSTHOG_CONFIG.host },
    );
    expect(captureMock).toHaveBeenCalledWith(
      expect.objectContaining({
        distinctId: `docker:${job?.state}`,
        event: "telemetry",
      }),
    );
  });

  it("checks for a due job after startup, without any request", async () => {
    setEnv({});
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval"] });
    try {
      startTelemetryScheduler();
      expect(captureMock).not.toHaveBeenCalled();

      vi.advanceTimersByTime(60_000);
      await vi.waitFor(() =>
        expect(captureMock).toHaveBeenCalledWith(
          expect.objectContaining({ event: "telemetry" }),
        ),
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
