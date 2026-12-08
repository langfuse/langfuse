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

  it("matches router:* and router:<slug> in model access policies and pattern helpers", () => {
    expect(toTypedGatewayModelPattern("router:coding-v2")).toBe(
      "router:coding-v2",
    );
    expect(toTypedGatewayModelPattern("-router:coding-v2")).toBe(
      "-router:coding-v2",
    );
    expect(describeGatewayModelPattern("router:*")).toBe(
      "Include all virtual models",
    );
    expect(describeGatewayModelPattern("-router:coding-v2")).toBe(
      "Exclude virtual model router:coding-v2",
    );

    const matcher = compileGatewayModelAccessPolicies([
      {
        allowedModels: ["router:*", "-router:private"],
        onlyPricedModels: false,
      },
    ]);
    expect(matcher.evaluate("router:coding-v2")).toBe("allowed");
    expect(matcher.evaluate("router:private")).toBe("denied");
    expect(matcher.evaluate("openai:gpt-5")).toBe("denied");
  });
});
