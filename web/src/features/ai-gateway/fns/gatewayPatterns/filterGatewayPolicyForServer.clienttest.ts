import { describe, expect, it } from "vitest";

import { filterGatewayPolicyForServer } from "@/src/features/ai-gateway/fns/gatewayPatterns/filterGatewayPolicyForServer";

describe("filterGatewayPolicyForServer", () => {
  it("keeps only patterns that can match the requested server", () => {
    expect(
      filterGatewayPolicyForServer(
        {
          includes: ["github:*", "linear:list_*", "*:search_*", "slack:post"],
          excludes: ["github:delete_*", "*:admin_*", "slack:delete_*"],
        },
        "linear",
      ),
    ).toEqual({
      includes: ["linear:list_*", "*:search_*"],
      excludes: ["*:admin_*"],
    });
  });

  it("returns null when no include can match the server", () => {
    expect(
      filterGatewayPolicyForServer(
        { includes: ["github:*"], excludes: [] },
        "linear",
      ),
    ).toBeNull();
    expect(
      filterGatewayPolicyForServer(
        { includes: ["github:list_*"], excludes: [] },
        "github-enterprise",
      ),
    ).toBeNull();
    expect(
      filterGatewayPolicyForServer({ includes: [], excludes: [] }, "github"),
    ).toBeNull();
  });

  it("returns null when an exclude covers the entire server", () => {
    expect(
      filterGatewayPolicyForServer(
        { includes: ["*"], excludes: ["github:*"] },
        "github",
      ),
    ).toBeNull();
    expect(
      filterGatewayPolicyForServer(
        { includes: ["*"], excludes: ["github:*"] },
        "linear",
      ),
    ).toEqual({ includes: ["*"], excludes: [] });
    expect(
      filterGatewayPolicyForServer(
        { includes: ["*"], excludes: ["github:delete_*"] },
        "github",
      ),
    ).toEqual({ includes: ["*"], excludes: ["github:delete_*"] });
    expect(
      filterGatewayPolicyForServer(
        { includes: ["*"], excludes: ["*"] },
        "github",
      ),
    ).toBeNull();
    expect(
      filterGatewayPolicyForServer(
        { includes: ["*"], excludes: ["git*"] },
        "github",
      ),
    ).toBeNull();
  });

  it("conservatively keeps wildcard-prefix patterns that could span colons in tool names", () => {
    expect(
      filterGatewayPolicyForServer(
        { includes: ["*ns:tool"], excludes: [] },
        "linear",
      ),
    ).toEqual({ includes: ["*ns:tool"], excludes: [] });
  });

  it("carries over source excludes of any glob shape onto virtual server tools", () => {
    expect(
      filterGatewayPolicyForServer(
        {
          includes: ["*"],
          excludes: ["linear*delete*", "sentry:*", "github:create_*"],
        },
        "support-tools",
        [
          { serverName: "linear", tools: ["list_issues", "delete_issue"] },
          { serverName: "sentry", tools: ["search_issues"] },
          { serverName: "github", tools: ["list_repos", "create_issue"] },
        ],
      ),
    ).toEqual({
      includes: ["*"],
      excludes: [
        "support-tools:linear__delete_issue",
        "support-tools:sentry__search_issues",
        "support-tools:github__create_issue",
      ],
    });
  });
});
