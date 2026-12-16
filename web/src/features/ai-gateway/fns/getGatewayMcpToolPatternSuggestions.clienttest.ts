import { describe, expect, it } from "vitest";

import { getGatewayMcpToolPatternSuggestions } from "@/src/features/ai-gateway/fns/getGatewayMcpToolPatternSuggestions";
import type { GatewayMcpAccessCatalog } from "@/src/features/ai-gateway/types/gatewayMcpAccessPolicy";

const CATALOG: GatewayMcpAccessCatalog = {
  servers: [
    {
      id: "srv-github",
      name: "github",
      tools: [
        { name: "list_issues", type: "read_only" },
        { name: "create_issue", type: "write" },
        { name: "delete_issue", type: "destructive" },
      ],
      toolsUnavailable: false,
      unavailableReason: null,
    },
    {
      id: "srv-notion",
      name: "notion",
      tools: [],
      toolsUnavailable: true,
      unavailableReason: "Sign in with OAuth in the Connect tab.",
    },
  ],
};

describe("getGatewayMcpToolPatternSuggestions", () => {
  it("suggests All tools, every server including unavailable ones, and sample tools when empty", () => {
    const suggestions = getGatewayMcpToolPatternSuggestions("", CATALOG, []);
    expect(suggestions.map((s) => s.pattern)).toEqual([
      null,
      "github:*",
      "notion:*",
      "github:list_issues",
      "github:create_issue",
      "github:delete_issue",
    ]);
  });

  it("offers exclude server patterns for `-` and preserves custom wildcard exclusions", () => {
    expect(
      getGatewayMcpToolPatternSuggestions("-", CATALOG, ["*"]).map(
        (s) => s.pattern,
      ),
    ).toEqual(["-github:*", "-notion:*"]);

    const customExclude = getGatewayMcpToolPatternSuggestions(
      "-*:delete_*",
      CATALOG,
      ["*"],
    );
    expect(customExclude[0]).toEqual({
      kind: "typed-pattern",
      pattern: "-*:delete_*",
    });
  });

  it("still allows typing patterns for servers whose tools could not be listed", () => {
    const suggestions = getGatewayMcpToolPatternSuggestions(
      "notion:search_*",
      CATALOG,
      [],
    );
    expect(suggestions[0]).toEqual({
      kind: "typed-pattern",
      pattern: "notion:search_*",
    });
  });
});
