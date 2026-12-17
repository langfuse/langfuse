import {
  API_SCOPE_NAMES,
  apiScopeActions,
  groupScopes,
  MCP_SCOPES,
  presetLevel,
  scopesForLevels,
} from "@/src/features/oauth/scopes";

describe("OAuth scopes", () => {
  it("never grant a token membership, API key or project settings actions, and read only keeps no write scope", () => {
    const actions = apiScopeActions(API_SCOPE_NAMES);
    expect(
      actions.filter(
        (action) =>
          /^(apiKeys|projectMembers|projectGroups|project):/.test(action) &&
          action !== "project:read",
      ),
    ).toEqual([]);
    const groups = groupScopes(MCP_SCOPES);
    const allRead = Object.fromEntries(
      groups.map((g) => [g.key, presetLevel(g, "read")]),
    );
    expect(
      scopesForLevels(groups, allRead).every((scope) =>
        scope.endsWith(":read"),
      ),
    ).toBe(true);
  });

  it("groups requested scopes per resource, offering only the levels asked for", () => {
    const groups = groupScopes([
      "prompts:read",
      "prompts:write",
      "traces:read",
      "skills:write",
      "gateway:invoke",
    ]);
    expect(groups.map((g) => g.key)).toEqual([
      "traces",
      "prompts",
      "skills",
      "gateway",
    ]);
    const byKey = Object.fromEntries(groups.map((g) => [g.key, g]));
    expect(byKey.prompts!.scopes).toEqual({
      read: "prompts:read",
      write: "prompts:write",
    });
    expect(byKey.traces!.scopes).toEqual({ read: "traces:read" });
    expect(byKey.skills!.scopes).toEqual({ write: "skills:write" });
    expect(byKey.gateway!.scopes).toEqual({ allow: "gateway:invoke" });
    // "Read" for all never grants a write.
    expect(presetLevel(byKey.skills!, "read")).toBe("none");
    expect(presetLevel(byKey.traces!, "write")).toBe("read");
  });

  it("turns per-resource picks into scopes, keeping the read scope with a write", () => {
    const groups = groupScopes(MCP_SCOPES);
    expect(groups).toHaveLength(17);
    expect(
      scopesForLevels(groups, {
        prompts: "write",
        traces: "read",
        datasets: "none",
      }).sort(),
    ).toEqual(["prompts:read", "prompts:write", "traces:read"]);
    const allRead = Object.fromEntries(
      groups.map((g) => [g.key, presetLevel(g, "read")]),
    );
    expect(scopesForLevels(groups, allRead).sort()).toEqual(
      MCP_SCOPES.filter((scope) => !scope.endsWith(":write")).sort(),
    );
  });
});
