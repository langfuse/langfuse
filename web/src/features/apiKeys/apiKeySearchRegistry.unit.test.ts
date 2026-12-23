import { describe, expect, it } from "vitest";
import type { FilterState } from "@langfuse/shared";

import { apiKeySearchRegistry } from "./apiKeySearchRegistry";
import { planCommit } from "@/src/features/search-bar/lib/commit";
import { runSearchBarInvariants } from "@/src/features/search-bar/__tests__/searchBarInvariants";

const registry = apiKeySearchRegistry;
const permissionFilter: FilterState = [
  {
    column: "permission",
    type: "stringOptions",
    operator: "any of",
    value: ["Full access"],
  },
];

describe("API key search contract", () => {
  it("sends bare text as the search query", () => {
    expect(planCommit("ci pipeline", undefined, registry)).toMatchObject({
      status: "committed",
      filters: [],
      searchQuery: "ci pipeline",
    });
  });

  it("lowers permission names and actions to permission options", () => {
    expect(
      planCommit('permission:"Full access"', undefined, registry),
    ).toMatchObject({ status: "committed", filters: permissionFilter });
    expect(
      planCommit('permission:"apiKeys:CUD"', undefined, registry),
    ).toMatchObject({
      status: "committed",
      filters: [{ column: "permission", value: ["apiKeys:CUD"] }],
    });
  });

  it("keeps the search bar invariants", () => {
    expect(
      runSearchBarInvariants({
        name: "API keys",
        registry,
        extraKeys: [],
        scoreContexts: [],
        fieldValues: ["x", '"a b"'],
        freeTextValues: ["terraform", "or", "!important", "key:value"],
        sidebarFilters: [permissionFilter],
      }),
    ).toEqual([]);
  });
});
