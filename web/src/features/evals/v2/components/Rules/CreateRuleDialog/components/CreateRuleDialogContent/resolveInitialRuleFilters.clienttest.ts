import { TRANSCRIPT_TARGET_OBJECTS } from "@langfuse/shared";
import { describe, expect, it } from "vitest";

import { resolveInitialRuleFilters } from "./resolveInitialRuleFilters";

describe("resolveInitialRuleFilters", () => {
  it("starts new rules with a root span filter", () => {
    expect(resolveInitialRuleFilters()).toEqual([
      {
        column: "isRootObservation",
        type: "boolean",
        operator: "=",
        value: true,
      },
    ]);
  });

  it("preserves supplied filters", () => {
    const filters = [
      {
        column: "type",
        type: "stringOptions" as const,
        operator: "any of" as const,
        value: ["GENERATION"],
      },
    ];

    expect(resolveInitialRuleFilters(filters)).toBe(filters);
  });

  it.each(TRANSCRIPT_TARGET_OBJECTS)(
    "keeps a %s filter and starts those rules unfiltered",
    (targetObject) => {
      const filters = [
        {
          column: "traceName",
          type: "string" as const,
          operator: "=" as const,
          value: "support-chat",
        },
      ];

      expect(resolveInitialRuleFilters(filters, targetObject)).toBe(filters);
      expect(resolveInitialRuleFilters(undefined, targetObject)).toEqual([]);
    },
  );
});
