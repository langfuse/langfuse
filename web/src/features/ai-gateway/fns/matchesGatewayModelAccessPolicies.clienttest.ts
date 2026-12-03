import { describe, expect, it } from "vitest";

import { matchesGatewayModelAccessPolicies } from "./matchesGatewayModelAccessPolicies";

describe("matchesGatewayModelAccessPolicies", () => {
  it("allows every model when no custom default policy exists", () => {
    expect(matchesGatewayModelAccessPolicies(null, "openai:o3-pro")).toBe(true);
  });

  it("denies every model when policies are empty or exclude-only", () => {
    expect(matchesGatewayModelAccessPolicies([[]], "openai:gpt-4o-mini")).toBe(
      false,
    );
    expect(
      matchesGatewayModelAccessPolicies([["-*opus*"]], "openai:gpt-4o-mini"),
    ).toBe(false);
  });

  it("grants the union across matched policies and honors excludes within each policy", () => {
    const defaultPolicy = ["*", "-openai:o3*", "-anthropic:*opus*"];
    const frontierPolicy = ["openai:o3*", "anthropic:*opus*"];

    expect(
      matchesGatewayModelAccessPolicies([defaultPolicy], "openai:gpt-4o-mini"),
    ).toBe(true);
    expect(
      matchesGatewayModelAccessPolicies([defaultPolicy], "openai:o3-pro"),
    ).toBe(false);
    expect(
      matchesGatewayModelAccessPolicies(
        [defaultPolicy, frontierPolicy],
        "openai:o3-pro",
      ),
    ).toBe(true);
    expect(
      matchesGatewayModelAccessPolicies(
        [defaultPolicy, frontierPolicy],
        "anthropic:claude-opus-4-6",
      ),
    ).toBe(true);
  });
});
