import type { NextApiRequest, NextApiResponse } from "next";
import { createMocks } from "node-mocks-http";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockTelemetry,
  mockRunHealthCheck,
  mockRunMiddleware,
  mockIsSigtermReceived,
} = vi.hoisted(() => ({
  mockTelemetry: vi.fn(),
  mockRunHealthCheck: vi.fn(),
  mockRunMiddleware: vi.fn(),
  mockIsSigtermReceived: vi.fn(),
}));

vi.mock("@/src/features/telemetry", () => ({
  telemetry: mockTelemetry,
}));

vi.mock("@/src/features/public-api/server/health-service", () => ({
  runHealthCheck: mockRunHealthCheck,
}));

vi.mock("@/src/features/public-api/server/cors", () => ({
  cors: vi.fn(),
  runMiddleware: mockRunMiddleware,
}));

vi.mock("@/src/features/public-api/server/clickHouseRequestTags", () => ({
  clickHouseRouteForRequest: vi.fn(() => "UNKNOWN /api/public/health"),
}));

vi.mock("@/src/utils/shutdown", () => ({
  isSigtermReceived: mockIsSigtermReceived,
}));

vi.mock("@/src/constants/VERSION", () => ({
  VERSION: "v1.0.0",
}));

vi.mock("@langfuse/shared/src/server", () => ({
  contextWithLangfuseProps: vi.fn(() => ({})),
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
  },
  traceException: vi.fn(),
}));

vi.mock("@opentelemetry/api", () => ({
  context: {
    with: (_ctx: unknown, fn: () => unknown) => fn(),
  },
}));

import healthHandler from "@/src/pages/api/public/health";
import readyHandler from "@/src/pages/api/public/ready";

const hangingTelemetry = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  mockTelemetry.mockReturnValue(promise);
  return { promise, resolve: () => resolve() };
};

const settleOrTimeout = async (handlerDone: Promise<unknown>, ms = 200) =>
  Promise.race([
    handlerDone.then(() => "handler" as const),
    new Promise<"timeout">((resolve) =>
      setTimeout(() => resolve("timeout"), ms),
    ),
  ]);

describe("/api/public/health and /api/public/ready telemetry", () => {
  beforeEach(() => {
    mockTelemetry.mockReset();
    mockRunHealthCheck.mockReset();
    mockRunMiddleware.mockReset();
    mockIsSigtermReceived.mockReset();

    mockTelemetry.mockResolvedValue(undefined);
    mockRunMiddleware.mockResolvedValue(undefined);
    mockIsSigtermReceived.mockReturnValue(false);
    mockRunHealthCheck.mockResolvedValue({
      isHealthy: true,
      status: "OK",
      version: "1.0.0",
    });
  });

  it("answers /api/public/health without waiting for telemetry()", async () => {
    const { promise, resolve } = hangingTelemetry();
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "GET",
    });

    const outcome = await settleOrTimeout(healthHandler(req, res));

    expect(outcome).toBe("handler");
    expect(res._getStatusCode()).toBe(200);
    expect(JSON.parse(res._getData())).toMatchObject({
      status: "OK",
      version: "1.0.0",
    });
    expect(mockTelemetry).toHaveBeenCalledTimes(1);
    expect(mockRunHealthCheck).toHaveBeenCalledTimes(1);

    resolve();
    await promise;
  });

  it("answers /api/public/ready without waiting for telemetry()", async () => {
    const { promise, resolve } = hangingTelemetry();
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "GET",
    });

    const outcome = await settleOrTimeout(readyHandler(req, res));

    expect(outcome).toBe("handler");
    expect(res._getStatusCode()).toBe(200);
    expect(JSON.parse(res._getData())).toMatchObject({
      status: "OK",
    });
    expect(mockTelemetry).toHaveBeenCalledTimes(1);

    resolve();
    await promise;
  });
});
