import { describe, expect, it } from "vitest";

import { compileGatewayModelAccessPolicies } from "./compileGatewayModelAccessPolicies";

describe("compileGatewayModelAccessPolicies", () => {
  it("allows every model when no custom default policy exists", () => {
    expect(
      compileGatewayModelAccessPolicies(null).matches("openai:o3-pro"),
    ).toBe(true);
  });

  it("denies every model when policies are empty or exclude-only", () => {
    expect(
      compileGatewayModelAccessPolicies([[]]).matches("openai:gpt-4o-mini"),
    ).toBe(false);
    expect(
      compileGatewayModelAccessPolicies([["-*opus*"]]).matches(
        "openai:gpt-4o-mini",
      ),
    ).toBe(false);
  });

  it("grants the union across matched policies and honors excludes within each policy", () => {
    const defaultPolicy = ["*", "-openai:o3*", "-anthropic:*opus*"];
    const frontierPolicy = ["openai:o3*", "anthropic:*opus*"];
    const defaultOnly = compileGatewayModelAccessPolicies([defaultPolicy]);
    const combined = compileGatewayModelAccessPolicies([
      defaultPolicy,
      frontierPolicy,
    ]);

    expect(defaultOnly.matches("openai:gpt-4o-mini")).toBe(true);
    expect(defaultOnly.matches("openai:o3-pro")).toBe(false);
    expect(combined.matches("openai:o3-pro")).toBe(true);
    expect(combined.matches("anthropic:claude-opus-4-6")).toBe(true);
  });

  it("distinguishes allowed, denied, and needs_price for onlyPricedModels policies", () => {
    const pricedDefault = { allowedModels: ["*"], onlyPricedModels: true };
    const unpricedException = {
      allowedModels: ["openai:o3-preview"],
      onlyPricedModels: false,
    };
    const pricedOnly = compileGatewayModelAccessPolicies([pricedDefault]);
    const withException = compileGatewayModelAccessPolicies([
      pricedDefault,
      unpricedException,
    ]);

    expect(pricedOnly.evaluate("openai:gpt-4o-mini")).toBe("needs_price");
    expect(withException.evaluate("openai:o3-preview")).toBe("allowed");
    expect(
      compileGatewayModelAccessPolicies([
        { allowedModels: ["openai:gpt-4o"], onlyPricedModels: true },
      ]).evaluate("anthropic:claude-opus-4-6"),
    ).toBe("denied");
    expect(pricedOnly.matches("openai:unpriced", { isPriced: false })).toBe(
      false,
    );
    expect(pricedOnly.matches("openai:gpt-4o-mini", { isPriced: true })).toBe(
      true,
    );
  });

  it("merges request options across matching policies by taking the most permissive values", () => {
    const restricted = {
      allowedModels: ["*"],
      onlyPricedModels: false,
      allowFastMode: false,
      maxReasoningLevel: "medium" as const,
    };
    const uncappedAllowsFast = {
      allowedModels: ["openai:*"],
      onlyPricedModels: false,
      allowFastMode: true,
      maxReasoningLevel: null,
    };
    const higherCap = {
      allowedModels: ["openai:gpt-5*"],
      onlyPricedModels: false,
      allowFastMode: false,
      maxReasoningLevel: "high" as const,
    };

    // No cap (`null`) is the highest level; fast mode is allowed if any matching policy allows it.
    const withUncapped = compileGatewayModelAccessPolicies([
      restricted,
      uncappedAllowsFast,
    ]);
    expect(withUncapped.resolveRequestOptions("openai:gpt-5")).toEqual({
      allowFastMode: true,
      maxReasoningLevel: null,
    });
    expect(
      withUncapped.resolveRequestOptions("anthropic:claude-opus-5"),
    ).toEqual({
      allowFastMode: false,
      maxReasoningLevel: "medium",
    });

    // Highest cap wins among matching capped policies.
    const withHigherCap = compileGatewayModelAccessPolicies([
      restricted,
      higherCap,
    ]);
    expect(withHigherCap.resolveRequestOptions("openai:gpt-5")).toEqual({
      allowFastMode: false,
      maxReasoningLevel: "high",
    });
    expect(withHigherCap.resolveRequestOptions("openai:gpt-4o")).toEqual({
      allowFastMode: false,
      maxReasoningLevel: "medium",
    });

    // When no matching policy sets a cap, maxReasoningLevel stays null.
    const allUnset = compileGatewayModelAccessPolicies([uncappedAllowsFast]);
    expect(allUnset.resolveRequestOptions("openai:gpt-5")).toEqual({
      allowFastMode: true,
      maxReasoningLevel: null,
    });

    // Priced-only policies must not contribute request options for unpriced models.
    const pricedPermissive = {
      allowedModels: ["*"],
      onlyPricedModels: true,
      allowFastMode: true,
      maxReasoningLevel: "max" as const,
    };
    const unpricedStrict = {
      allowedModels: ["*"],
      onlyPricedModels: false,
      allowFastMode: false,
      maxReasoningLevel: "low" as const,
    };
    const mixedPricing = compileGatewayModelAccessPolicies([
      pricedPermissive,
      unpricedStrict,
    ]);
    expect(
      mixedPricing.resolveRequestOptions("openai:unpriced", {
        isPriced: false,
      }),
    ).toEqual({
      allowFastMode: false,
      maxReasoningLevel: "low",
    });
    expect(
      mixedPricing.resolveRequestOptions("openai:priced", { isPriced: true }),
    ).toEqual({
      allowFastMode: true,
      maxReasoningLevel: "max",
    });
  });
});
