import {
  API_SCOPE_NAMES,
  apiScopeActions,
  MCP_SCOPES,
  offersReadOnly,
  scopesForAccessLevel,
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
    expect(
      scopesForAccessLevel(MCP_SCOPES, "read").every((scope) =>
        scope.endsWith(":read"),
      ),
    ).toBe(true);
  });

  it("offers read only only when it leaves something to grant", () => {
    expect(offersReadOnly(["prompts:read", "prompts:write"])).toBe(true);
    expect(offersReadOnly(["prompts:write"])).toBe(false);
    expect(offersReadOnly(["prompts:read"])).toBe(false);
  });
});
