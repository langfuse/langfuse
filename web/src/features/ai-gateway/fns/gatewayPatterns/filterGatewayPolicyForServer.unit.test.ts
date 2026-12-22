import { describe, expect, it } from "vitest";

import { filterGatewayMcpToolsByPolicy } from "@/src/features/ai-gateway/fns/gatewayPatterns/filterGatewayMcpToolsByPolicy";
import { filterGatewayPolicyForServer } from "@/src/features/ai-gateway/fns/gatewayPatterns/filterGatewayPolicyForServer";

describe("filterGatewayPolicyForServer", () => {
  it("keeps only entries for the server and spells out its name", () => {
    expect(
      filterGatewayPolicyForServer(
        {
          includes: ["github:*", "linear:list_*", "*:search_*", "slack:post"],
          excludes: ["github:delete_*", "*:admin_*", "drop_*", "lin*:a:b"],
        },
        "Linear",
      ),
    ).toEqual({
      includes: ["linear:list_*", "linear:search_*"],
      excludes: ["linear:admin_*", "linear:drop_*", "linear:a:b"],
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

describe("filterGatewayMcpToolsByPolicy", () => {
  const allowed = (
    policy: { includes: string[]; excludes: string[] },
    serverName: string,
    tools: string[],
    sourceServerName = serverName,
  ) =>
    filterGatewayMcpToolsByPolicy({
      policy,
      serverName,
      sourceServerName,
      tools,
    });

  it("checks server and tool name separately, and only the tool name without `:`", () => {
    const tools = ["search_code", "Delete_repo", "ns:delete_repo"];
    expect(
      allowed({ includes: ["*search*"], excludes: [] }, "search", tools),
    ).toEqual(["search_code"]);
    expect(
      allowed(
        { includes: ["*"], excludes: ["git*", "delete_*"] },
        "github",
        tools,
      ),
    ).toEqual(["search_code", "ns:delete_repo"]);
    expect(
      allowed({ includes: ["*"], excludes: ["*:delete_*"] }, "github", tools),
    ).toEqual(["search_code", "ns:delete_repo"]);
  });

  it("matches virtual server tools without the source prefix and keeps source excludes per source", () => {
    const tools = ["create_issue", "list__issues"];
    const viaSource = (
      source: string,
      includes: string[],
      excludes: string[],
    ) => allowed({ includes, excludes }, "bundle", tools, source);

    expect(viaSource("linear", ["bundle:create_*"], [])).toEqual([
      "create_issue",
    ]);
    expect(viaSource("linear", ["*"], ["bundle:list__*"])).toEqual([
      "create_issue",
    ]);
    expect(viaSource("linear", ["*"], ["linear:create_issue"])).toEqual([
      "list__issues",
    ]);
    expect(viaSource("jira", ["*"], ["linear:create_issue"])).toEqual(tools);
    expect(viaSource("linear", ["*"], ["linear:*"])).toEqual([]);
  });
});
