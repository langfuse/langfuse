import { describe, expect, it } from "vitest";

import { compileGatewayMcpAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayMcpAccessPolicies";

describe("compileGatewayMcpAccessPolicies", () => {
  it("fails closed when no policies match or policies only contain exclusions", () => {
    const empty = compileGatewayMcpAccessPolicies([]);
    expect(empty.matches("github:list_issues", { isReadOnly: true })).toBe(
      false,
    );
    expect(empty.evaluate("github:list_issues")).toBe("denied");
    expect(empty.canMatchServer("github")).toBe(false);

    const excludeOnly = compileGatewayMcpAccessPolicies([
      { patterns: ["-*:delete_*"], readOnlyOnly: false },
    ]);
    expect(
      excludeOnly.matches("github:list_issues", { isReadOnly: true }),
    ).toBe(false);
    expect(excludeOnly.canMatchServer("github")).toBe(false);
  });

  it("evaluates wildcards, exclusions, and readOnlyOnly across unioned policies", () => {
    const matcher = compileGatewayMcpAccessPolicies([
      {
        patterns: ["linear:*", "notion:*", "internal-docs:*", "-*:delete_*"],
        readOnlyOnly: true,
      },
      {
        patterns: ["linear:create_issue"],
        readOnlyOnly: false,
      },
    ]);

    expect(matcher.canMatchServer("linear")).toBe(true);
    expect(matcher.canMatchServer("notion")).toBe(true);
    expect(matcher.canMatchServer("github")).toBe(false);

    expect(matcher.evaluate("linear:list_issues")).toBe("requires_read_only");
    expect(matcher.evaluate("linear:create_issue")).toBe("allowed");
    expect(matcher.evaluate("linear:delete_issue")).toBe("denied");
    expect(matcher.evaluate("github:list_issues")).toBe("denied");

    expect(matcher.matches("linear:list_issues", { isReadOnly: true })).toBe(
      true,
    );
    expect(matcher.matches("linear:list_issues", { isReadOnly: false })).toBe(
      false,
    );
    expect(matcher.matches("linear:create_issue", { isReadOnly: false })).toBe(
      true,
    );
    expect(matcher.matches("linear:delete_issue", { isReadOnly: true })).toBe(
      false,
    );
  });

  it("blocks an entire server when excluded by -<server>:*", () => {
    const matcher = compileGatewayMcpAccessPolicies([
      { patterns: ["*", "-github:*"], readOnlyOnly: false },
    ]);

    expect(matcher.canMatchServer("linear")).toBe(true);
    expect(matcher.canMatchServer("github")).toBe(false);
    expect(matcher.matches("github:list_issues")).toBe(false);
    expect(matcher.matches("linear:list_issues")).toBe(true);
  });
});
