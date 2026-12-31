import { describe, expect, it } from "vitest";
import type { FilterState } from "@langfuse/shared";

import { apiKeySearchObserved } from "./apiKeySearchObserved";
import { apiKeySearchRegistry } from "./apiKeySearchRegistry";
import { planCommit } from "@/src/features/search-bar/lib/commit";
import {
  flattenOptions,
  planInputCompletions,
} from "@/src/features/search-bar/lib/completions";
import { runSearchBarInvariants } from "@/src/features/search-bar/__tests__/searchBarInvariants";

const registry = apiKeySearchRegistry();
const observed = apiKeySearchObserved();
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

  it.each(["name:(a OR b)", "-name:=ci", "user:(ada OR bob)"])(
    "commits %s as a name or user option filter",
    (query) => {
      expect(planCommit(query, undefined, registry)).toMatchObject({
        status: "committed",
        filters: [{ type: "stringOptions" }],
      });
    },
  );

  it("rejects a text match on permission, which the list cannot filter by", () => {
    expect(
      planCommit("permission:*read*", undefined, registry).status,
    ).not.toBe("committed");
  });

  it.each(["", "has", "name:"])("never suggests has: for %s", (input) => {
    const options = flattenOptions(
      planInputCompletions(
        {
          input,
          caret: input.length,
          currentQueryText: input,
          observed,
          recents: [],
        },
        registry,
      ),
    );
    expect(
      options.some(
        (option) => option.id.includes("has") || option.id.includes("presence"),
      ),
    ).toBe(false);
  });

  it.each(["name:", "permission:", "user:", "project:", "permission:Full"])(
    "offers no value suggestions and never loads for %s",
    (input) => {
      const plan = planInputCompletions(
        {
          input,
          caret: input.length,
          currentQueryText: input,
          observed,
          recents: [],
        },
        registry,
      );
      expect(plan?.loading ?? false).toBe(false);
      expect(
        flattenOptions(plan).filter((option) => option.kind === "value"),
      ).toEqual([]);
    },
  );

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
