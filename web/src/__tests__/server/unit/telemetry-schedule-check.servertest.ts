import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockQueryRaw, mockLoggerError } = vi.hoisted(() => ({
  mockQueryRaw: vi.fn(),
  mockLoggerError: vi.fn(),
}));

vi.mock("@langfuse/shared/src/db", () => ({
  Prisma: { raw: (value: string) => value },
  prisma: { $queryRaw: mockQueryRaw },
}));

vi.mock("@langfuse/shared/src/server", () => ({
  logger: { error: mockLoggerError, warn: vi.fn(), info: vi.fn() },
  getSelfHostedInstancePlanServerSide: () => null,
}));

vi.mock("@langfuse/shared", () => ({
  hasEntitlementBasedOnPlan: () => false,
}));

vi.mock("@/src/env.mjs", () => ({
  env: { TELEMETRY_ENABLED: undefined },
}));

vi.mock("@/src/features/posthog-analytics/ServerPosthog", () => ({
  ServerPosthog: vi.fn(),
}));

vi.mock("@/src/constants/VERSION", () => ({ VERSION: "v1.0.0" }));

import {
  resetTelemetryScheduleCheck,
  telemetry,
} from "@/src/features/telemetry";

const FIVE_MINUTES_MS = 5 * 60 * 1000;

describe("telemetry() schedule check", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CI", "");
    resetTelemetryScheduleCheck();
    mockQueryRaw.mockReset();
    mockLoggerError.mockReset();
    // the job is not due
    mockQueryRaw.mockResolvedValue([{ status: false }]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("queries cron_jobs once for repeated calls within the interval", async () => {
    await telemetry();
    await telemetry();
    await telemetry();

    expect(mockQueryRaw).toHaveBeenCalledTimes(1);
  });

  it("queries cron_jobs once for concurrent calls", async () => {
    await Promise.all([telemetry(), telemetry(), telemetry()]);

    expect(mockQueryRaw).toHaveBeenCalledTimes(1);
  });

  it("queries again once the interval has passed", async () => {
    await telemetry();

    vi.advanceTimersByTime(FIVE_MINUTES_MS - 1);
    await telemetry();
    expect(mockQueryRaw).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    await telemetry();
    expect(mockQueryRaw).toHaveBeenCalledTimes(2);
  });

  it("does not retry a failed check before the interval has passed", async () => {
    mockQueryRaw.mockRejectedValueOnce(new Error("pool timeout"));

    await telemetry();
    await telemetry();

    expect(mockQueryRaw).toHaveBeenCalledTimes(1);
    expect(mockLoggerError).toHaveBeenCalledTimes(1);
  });
});
