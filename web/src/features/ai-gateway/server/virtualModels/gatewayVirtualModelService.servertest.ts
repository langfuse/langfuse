import { describe, expect, it } from "vitest";

import {
  describeGatewayModelPattern,
  toTypedGatewayModelPattern,
} from "@/src/features/ai-gateway/fns/gatewayModelPatterns";
import { compileGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import {
  GatewayVirtualModelSlugSchema,
  GatewayVirtualModelStepsSchema,
} from "@/src/features/ai-gateway/types/gatewayVirtualModel";

describe("virtual model schemas and access policy patterns", () => {
  it("validates slug format and rejects uppercase or invalid characters", () => {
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

  it("matches router/* and router/<slug> in model access policies and pattern helpers", () => {
    expect(toTypedGatewayModelPattern("router/coding-v2")).toBe(
      "router/coding-v2",
    );
    expect(toTypedGatewayModelPattern("-router/coding-v2")).toBe(
      "-router/coding-v2",
    );
    expect(describeGatewayModelPattern("router/*")).toBe(
      "Include all virtual models",
    );
    expect(describeGatewayModelPattern("-router/coding-v2")).toBe(
      "Exclude virtual model router/coding-v2",
    );

    const matcher = compileGatewayModelAccessPolicies([
      {
        allowedModels: ["router/*", "-router/private"],
        onlyPricedModels: false,
      },
    ]);
    expect(matcher.evaluate("router/coding-v2")).toBe("allowed");
    expect(matcher.evaluate("router/private")).toBe("denied");
    expect(matcher.evaluate("openai:gpt-5")).toBe("denied");
  });
});
