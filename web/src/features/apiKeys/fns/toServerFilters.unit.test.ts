import { describe, expect, it } from "vitest";
import { type FilterState } from "@langfuse/shared";

import { toServerFilters } from "./toServerFilters";

describe("toServerFilters", () => {
  const publicKeys = new Map([["sk-lf-...7890", "pk-lf-abc"]]);

  it("sends the public key for a resolved masked key filter", () => {
    const filters: FilterState = [
      { type: "string", column: "key", operator: "=", value: "sk-lf-...7890" },
    ];
    expect(toServerFilters(filters, publicKeys)).toEqual([
      { type: "string", column: "key", operator: "=", value: "pk-lf-abc" },
    ]);
  });

  it("sends the public key for each resolved masked key in an options filter", () => {
    const filters: FilterState = [
      {
        type: "stringOptions",
        column: "key",
        operator: "none of",
        value: ["sk-lf-...7890", "pk-lf-2"],
      },
    ];
    expect(toServerFilters(filters, publicKeys)).toEqual([
      {
        type: "stringOptions",
        column: "key",
        operator: "none of",
        value: ["pk-lf-abc", "pk-lf-2"],
      },
    ]);
  });

  it("leaves other filters alone", () => {
    const filters: FilterState = [
      { type: "string", column: "key", operator: "=", value: "pk-lf-1" },
      { type: "string", column: "name", operator: "contains", value: "ci" },
    ];
    expect(toServerFilters(filters, publicKeys)).toEqual(filters);
  });
});
