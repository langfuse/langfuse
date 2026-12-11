import type { PrismaClient } from "@langfuse/shared/src/db";
import { describe, expect, it, vi } from "vitest";

import { compileGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import {
  describeGatewayModelPattern,
  toTypedGatewayModelPattern,
} from "@/src/features/ai-gateway/fns/gatewayModelPatterns";
import { getVirtualModelTargetApiFormats } from "@/src/features/ai-gateway/fns/virtualModels/getVirtualModelTargetApiFormats";
import { intersectGatewayApiFormats } from "@/src/features/ai-gateway/fns/virtualModels/intersectGatewayApiFormats";
import { GatewayVirtualModelService } from "@/src/features/ai-gateway/server/virtualModels/gatewayVirtualModelService";
import {
  GatewayVirtualModelConfigSchema,
  GatewayVirtualModelSlugSchema,
  GatewayVirtualModelStepsSchema,
} from "@/src/features/ai-gateway/types/gatewayVirtualModel";

describe("virtual model schemas, API format compatibility, and access policy patterns", () => {
  it("normalizes slug casing and rejects invalid characters", () => {
    expect(GatewayVirtualModelSlugSchema.parse("coding-v2")).toBe("coding-v2");
    expect(GatewayVirtualModelSlugSchema.parse("  Coding-V2 ")).toBe(
      "coding-v2",
    );
    expect(GatewayVirtualModelSlugSchema.safeParse("coding/v2").success).toBe(
      false,
    );
    expect(GatewayVirtualModelSlugSchema.safeParse("-leading").success).toBe(
      false,
    );
  });

  it("enforces max 5 steps, max 5 models per step, and 100% weight sum", () => {
    const valid = GatewayVirtualModelStepsSchema.safeParse([
      {
        strategy: "weighted",
        targets: [
          { connectionId: "conn-1", model: "claude-sonnet-4-5", weight: 70 },
          { connectionId: "conn-2", model: "gpt-5", weight: 30 },
        ],
      },
      {
        strategy: "weighted",
        targets: [{ connectionId: "conn-2", model: "gpt-4.1", weight: 100 }],
      },
    ]);
    expect(valid.success).toBe(true);

    const tooManySteps = GatewayVirtualModelStepsSchema.safeParse(
      Array.from({ length: 6 }, (_, i) => ({
        strategy: "weighted",
        targets: [{ connectionId: "conn-1", model: `m-${i}`, weight: 100 }],
      })),
    );
    expect(tooManySteps.success).toBe(false);

    const tooManyTargets = GatewayVirtualModelStepsSchema.safeParse([
      {
        strategy: "weighted",
        targets: Array.from({ length: 6 }, (_, i) => ({
          connectionId: "conn-1",
          model: `m-${i}`,
          weight: i === 0 ? 50 : 10,
        })),
      },
    ]);
    expect(tooManyTargets.success).toBe(false);

    const badWeights = GatewayVirtualModelStepsSchema.safeParse([
      {
        strategy: "weighted",
        targets: [
          { connectionId: "conn-1", model: "gpt-5", weight: 60 },
          { connectionId: "conn-2", model: "gpt-4.1", weight: 30 },
        ],
      },
    ]);
    expect(badWeights.success).toBe(false);

    const duplicateTarget = GatewayVirtualModelStepsSchema.safeParse([
      {
        strategy: "weighted",
        targets: [
          { connectionId: "conn-1", model: "gpt-5", weight: 50 },
          { connectionId: "conn-1", model: "gpt-5", weight: 50 },
        ],
      },
    ]);
    expect(duplicateTarget.success).toBe(false);
  });

  it("computes shared API formats and rejects incompatible targets on create", async () => {
    expect(
      intersectGatewayApiFormats([
        getVirtualModelTargetApiFormats("OPENAI", "gpt-5"),
        getVirtualModelTargetApiFormats(
          "OPENROUTER",
          "anthropic/claude-sonnet-4-5",
        ),
      ]),
    ).toEqual(["openai.responses", "openai.chat-completions"]);

    expect(
      intersectGatewayApiFormats([
        getVirtualModelTargetApiFormats("ANTHROPIC", "claude-sonnet-4-5"),
        getVirtualModelTargetApiFormats(
          "BEDROCK",
          "us.anthropic.claude-sonnet-4-5",
        ),
      ]),
    ).toEqual(["anthropic.messages"]);

    expect(
      intersectGatewayApiFormats([
        getVirtualModelTargetApiFormats("OPENAI", "gpt-5"),
        getVirtualModelTargetApiFormats("ANTHROPIC", "claude-sonnet-4-5"),
      ]),
    ).toEqual([]);

    expect(
      intersectGatewayApiFormats([
        getVirtualModelTargetApiFormats("OPENAI", "gpt-5"),
        getVirtualModelTargetApiFormats("OPENAI", "text-embedding-3-small"),
      ]),
    ).toEqual([]);

    const prisma = {
      gatewayVirtualModel: {
        count: vi.fn().mockResolvedValue(0),
      },
      gatewayAiConnection: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "conn-openai",
            name: "openai",
            provider: "OPENAI",
            status: "ENABLED",
          },
          {
            id: "conn-anthropic",
            name: "anthropic",
            provider: "ANTHROPIC",
            status: "ENABLED",
          },
        ]),
      },
    } as unknown as PrismaClient;

    await expect(
      new GatewayVirtualModelService(prisma).create({
        organizationId: "org-1",
        slug: "mixed-incompatible",
        steps: [
          {
            strategy: "weighted",
            targets: [
              { connectionId: "conn-openai", model: "gpt-5", weight: 50 },
              {
                connectionId: "conn-anthropic",
                model: "claude-sonnet-4-5",
                weight: 50,
              },
            ],
          },
        ],
        session: { user: { id: "user-1" } } as never,
      }),
    ).rejects.toMatchObject({
      httpCode: 400,
      message:
        "All models in a virtual model must support at least one common API format",
    });
  });

  it("matches route:* and route:<slug> in model access policies and pattern helpers", () => {
    expect(toTypedGatewayModelPattern("route:coding-v2")).toBe(
      "route:coding-v2",
    );
    expect(toTypedGatewayModelPattern("-route:coding-v2")).toBe(
      "-route:coding-v2",
    );
    expect(describeGatewayModelPattern("route:*")).toBe(
      "Include all virtual models",
    );
    expect(describeGatewayModelPattern("-route:coding-v2")).toBe(
      "Exclude virtual model route:coding-v2",
    );

    const matcher = compileGatewayModelAccessPolicies([
      {
        allowedModels: ["route:*", "-route:private"],
        onlyPricedModels: false,
      },
    ]);
    expect(matcher.evaluate("route:coding-v2")).toBe("allowed");
    expect(matcher.evaluate("route:private")).toBe("denied");
    expect(matcher.evaluate("openai:gpt-5")).toBe("denied");
  });

  it("rejects forbidden headers, reserved parameter keys, and out-of-range reliability bounds", () => {
    const valid = GatewayVirtualModelConfigSchema.safeParse({
      overrideParams: { max_tokens: 4096, output_config: { effort: "medium" } },
      dropParams: ["thinking", "service_tier"],
      timeoutMs: 15_000,
      ttftTimeoutMs: 5_000,
      retries: 2,
      headers: {
        set: { "anthropic-beta": "context-1m-2025-08-07" },
        remove: ["x-legacy"],
      },
    });
    expect(valid.success).toBe(true);

    for (const forbidden of [
      "authorization",
      "Authorization",
      "x-api-key",
      "api-key",
      "cf-aig-authorization",
      "x-access-token",
      "x-auth-token",
      "x-goog-api-key",
      "x-amz-security-token",
      "x-amzn-bedrock-guardrailidentifier",
      "openai-organization",
      "openai-project",
      "x-real-ip",
      "langfuse-session-id",
      "x-langfuse-trace-id",
      "host",
      "content-length",
      "content-type",
      "proxy-authorization",
      "metadata-flavor",
      "x-aws-ec2-metadata-token",
      "cookie",
    ]) {
      expect(
        GatewayVirtualModelConfigSchema.safeParse({
          headers: { set: { [forbidden]: "x" } },
        }).success,
      ).toBe(false);
      expect(
        GatewayVirtualModelConfigSchema.safeParse({
          headers: { remove: [forbidden] },
        }).success,
      ).toBe(false);
    }

    expect(
      GatewayVirtualModelConfigSchema.safeParse({
        headers: { set: { "x-custom": "bad\r\nvalue" } },
      }).success,
    ).toBe(false);
    expect(
      GatewayVirtualModelConfigSchema.safeParse({
        headers: { set: { "x-team": "a", "X-Team": "b" } },
      }).success,
    ).toBe(false);

    for (const invalid of [
      { overrideParams: { model: "other" } },
      { overrideParams: { stream: false } },
      { overrideParams: { stream_options: { include_usage: false } } },
      { overrideParams: { messages: [] } },
      { overrideParams: { input: "hijack" } },
      { overrideParams: { prompt: "hijack" } },
      { overrideParams: { constructor: "bad" } },
      { overrideParams: { prototype: "bad" } },
      { overrideParams: { "output_config.effort": "medium" } },
      { overrideParams: { "$.max_tokens": 100 } },
      { dropParams: ["model"] },
      { dropParams: ["stream"] },
      { dropParams: ["stream_options"] },
      { dropParams: ["messages"] },
      { dropParams: ["input"] },
      { dropParams: ["prompt"] },
      { dropParams: ["__proto__"] },
      { dropParams: ["constructor"] },
      { dropParams: ["output_config.effort"] },
      { dropParams: ["tools[*].function.strict"] },
      { timeoutMs: 500 },
      { ttftTimeoutMs: 200_000 },
      { timeoutMs: 5_000, ttftTimeoutMs: 10_000 },
      { retries: 4 },
    ]) {
      expect(GatewayVirtualModelConfigSchema.safeParse(invalid).success).toBe(
        false,
      );
    }
  });

  it("normalizes target configs and rejects virtual models exceeding the aggregate size cap", async () => {
    expect(
      GatewayVirtualModelService.normalizeConfig({
        dropParams: [" thinking ", "thinking", "output_config"],
        retries: 0,
        headers: {
          set: { "Anthropic-Beta": "context-1m-2025-08-07" },
          remove: [" X-Legacy ", "x-legacy"],
        },
      }),
    ).toEqual({
      dropParams: ["thinking", "output_config"],
      headers: {
        set: { "anthropic-beta": "context-1m-2025-08-07" },
        remove: ["x-legacy"],
      },
    });

    const prisma = {
      gatewayVirtualModel: { count: vi.fn().mockResolvedValue(0) },
      gatewayAiConnection: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as PrismaClient;

    // 10 targets each carrying ~14 KB of overrideParams = ~140 KB > 128 KiB cap.
    const largeValue = "a".repeat(14_000);
    const steps = Array.from({ length: 5 }, () => ({
      strategy: "weighted" as const,
      targets: [
        {
          connectionId: "conn-1",
          model: "gpt-5",
          weight: 50,
          config: { overrideParams: { big: largeValue } },
        },
        {
          connectionId: "conn-2",
          model: "gpt-4.1",
          weight: 50,
          config: { overrideParams: { big: largeValue } },
        },
      ],
    }));

    await expect(
      new GatewayVirtualModelService(prisma).create({
        organizationId: "org-1",
        slug: "oversized-config",
        steps,
        session: { user: { id: "user-1" } } as never,
      }),
    ).rejects.toMatchObject({
      httpCode: 400,
      message: expect.stringContaining(
        "Combined request configuration across all targets must be at most",
      ),
    });
  });
});
