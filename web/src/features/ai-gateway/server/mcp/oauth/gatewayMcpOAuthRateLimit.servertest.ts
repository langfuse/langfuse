import type { NextApiResponse } from "next";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockConsume, mockRedis } = vi.hoisted(() => ({
  mockConsume: vi.fn(),
  mockRedis: { status: "ready", connect: vi.fn(async () => {}) },
}));

vi.mock("rate-limiter-flexible", () => {
  class MockRateLimiterRes {
    constructor(public readonly msBeforeNext: number) {}
  }
  class MockRateLimiterRedis {
    constructor(public readonly opts: Record<string, unknown>) {}
    consume(key: string) {
      return mockConsume(this.opts.keyPrefix, key, this.opts.points);
    }
  }
  return {
    RateLimiterRedis: MockRateLimiterRedis,
    RateLimiterRes: MockRateLimiterRes,
  };
});

vi.mock("@langfuse/shared/src/server", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    createNewRedisInstance: () => mockRedis,
  };
});

import { RateLimiterRes } from "rate-limiter-flexible";
import { env } from "@/src/env.mjs";
import { rejectIfGatewayMcpOAuthRateLimited } from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthRateLimit";

function createFakeRes() {
  const headers = new Map<string, string>();
  let statusCode = 200;
  let jsonBody: unknown = null;
  const res = {
    setHeader: vi.fn((k: string, v: string) => {
      headers.set(k, v);
      return res;
    }),
    status: vi.fn((code: number) => {
      statusCode = code;
      return res;
    }),
    json: vi.fn((body: unknown) => {
      jsonBody = body;
      return res;
    }),
  } as unknown as NextApiResponse;
  return {
    res,
    getStatus: () => statusCode,
    getHeader: (k: string) => headers.get(k),
    getBody: () => jsonBody,
  };
}

describe("rejectIfGatewayMcpOAuthRateLimited", () => {
  const originalEnabled = env.LANGFUSE_RATE_LIMITS_ENABLED;

  beforeEach(() => {
    vi.clearAllMocks();
    (
      env as { LANGFUSE_RATE_LIMITS_ENABLED?: string }
    ).LANGFUSE_RATE_LIMITS_ENABLED = "true";
  });

  it("checks per-user and per-org buckets on /authorize and returns 429 + Retry-After when exceeded", async () => {
    mockConsume.mockResolvedValue(undefined);
    const ok = createFakeRes();
    expect(
      await rejectIfGatewayMcpOAuthRateLimited(ok.res, {
        endpoint: "authorize",
        userId: "u-1",
        orgId: "org-1",
      }),
    ).toBe(false);
    expect(mockConsume).toHaveBeenCalledWith(
      "rate-limit:ai-gateway-mcp-oauth:authorize:user",
      "org-1:u-1",
      10,
    );
    expect(mockConsume).toHaveBeenCalledWith(
      "rate-limit:ai-gateway-mcp-oauth:authorize:org",
      "org-1",
      60,
    );

    mockConsume.mockRejectedValueOnce(new (RateLimiterRes as any)(14_200));
    const limited = createFakeRes();
    expect(
      await rejectIfGatewayMcpOAuthRateLimited(limited.res, {
        endpoint: "authorize",
        userId: "u-1",
        orgId: "org-1",
      }),
    ).toBe(true);
    expect(limited.getStatus()).toBe(429);
    expect(limited.getHeader("Retry-After")).toBe("15");
    expect(limited.getBody()).toEqual({
      error: "Too many OAuth requests. Please retry in 15 seconds.",
    });

    (
      env as { LANGFUSE_RATE_LIMITS_ENABLED?: string }
    ).LANGFUSE_RATE_LIMITS_ENABLED = originalEnabled;
  });

  it("fails open when Redis is unavailable", async () => {
    mockConsume.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    const fake = createFakeRes();
    expect(
      await rejectIfGatewayMcpOAuthRateLimited(fake.res, {
        endpoint: "callback",
        userId: "u-1",
      }),
    ).toBe(false);
    expect(fake.getStatus()).toBe(200);

    (
      env as { LANGFUSE_RATE_LIMITS_ENABLED?: string }
    ).LANGFUSE_RATE_LIMITS_ENABLED = originalEnabled;
  });
});
