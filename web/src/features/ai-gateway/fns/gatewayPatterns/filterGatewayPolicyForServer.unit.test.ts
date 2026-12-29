import { describe, expect, it } from "vitest";

import { filterGatewayPolicyForServer } from "@/src/features/ai-gateway/fns/gatewayPatterns/filterGatewayPolicyForServer";
import { isGatewayMcpToolAllowed } from "@/src/features/ai-gateway/fns/gatewayPatterns/isGatewayMcpToolAllowed";

describe("filterGatewayPolicyForServer", () => {
  it("keeps entries for the server, plus source excludes for virtual servers", () => {
    const policy = {
      includes: ["github:*", "bundle:list_*", "search_*", "linear:*"],
      excludes: ["github:delete_*", "*:admin_*", "drop_*", "linear:*"],
    };
    const includes = ["bundle:list_*", "search_*"];
    expect(filterGatewayPolicyForServer(policy, "Bundle")).toEqual({
      includes,
      excludes: ["*:admin_*", "drop_*"],
    });
    expect(filterGatewayPolicyForServer(policy, "Bundle", ["Linear"])).toEqual({
      includes,
      excludes: ["*:admin_*", "drop_*", "linear:*"],
    });
  });

  it.each([
    { includes: [], excludes: [] },
    { includes: ["git:*", "github:", ":list_*"], excludes: [] },
    { includes: ["*"], excludes: ["git*:*"] },
    { includes: ["*"], excludes: ["*"] },
  ])("returns null when no tool of the server is allowed: %j", (policy) => {
    expect(filterGatewayPolicyForServer(policy, "github")).toBeNull();
  });
});

describe("isGatewayMcpToolAllowed", () => {
  const isAllowed = (
    includes: string[],
    excludes: string[],
    slug: string,
    sourceServerName?: string,
  ) => {
    const [serverName = "", toolName = ""] = slug.split(":");
    return isGatewayMcpToolAllowed({
      policy: { includes, excludes },
      serverName,
      sourceServerName: sourceServerName ?? serverName,
      toolName,
    });
  };

  it("checks server and tool name separately, and only the tool name without `:`", () => {
    expect(isAllowed(["*search*"], [], "github:search_code")).toBe(true);
    expect(isAllowed(["*search*"], [], "elasticsearch:drop")).toBe(false);
    expect(isAllowed(["*"], ["git*"], "github:list_issues")).toBe(true);
    expect(isAllowed(["*"], ["delete_*"], "github:Delete_repo")).toBe(false);
  });

  it("applies source excludes to virtual server tools of that source only", () => {
    const viaSource = (source: string) =>
      isAllowed(["*"], ["linear:create_*"], "bundle:create_issue", source);
    expect(viaSource("linear")).toBe(false);
    expect(viaSource("jira")).toBe(true);
    expect(isAllowed(["linear:*"], [], "bundle:get", "linear")).toBe(false);
  });
});
