import { describe, expect, it } from "vitest";
import { type FilterState } from "@langfuse/shared";

import { resolveKeyFilters } from "./resolveKeyFilters";

describe("resolveKeyFilters", () => {
  const findMaskedKey = async (secretKey: string) => {
    if (secretKey === "sk-lf-1234567890") return "sk-lf-...7890";
    return null;
  };

  it("turns a key filter on a secret into an exact filter on its masked key", async () => {
    const filters: FilterState = [
      {
        type: "string",
        column: "key",
        operator: "contains",
        value: "sk-lf-1234567890",
      },
    ];
    expect(await resolveKeyFilters(filters, new Map(), findMaskedKey)).toEqual({
      filters: [
        {
          type: "string",
          column: "key",
          operator: "=",
          value: "sk-lf-...7890",
        },
      ],
      unmatched: 0,
    });
  });

  it("drops and counts secrets with no matching key", async () => {
    const filters: FilterState = [
      { type: "string", column: "key", operator: "=", value: "sk-lf-unknown" },
      {
        type: "stringOptions",
        column: "key",
        operator: "any of",
        value: ["sk-lf-1234567890", "sk-lf-other", "pk-lf-1"],
      },
    ];
    expect(await resolveKeyFilters(filters, new Map(), findMaskedKey)).toEqual({
      filters: [
        {
          type: "stringOptions",
          column: "key",
          operator: "any of",
          value: ["sk-lf-...7890", "pk-lf-1"],
        },
      ],
      unmatched: 2,
    });
  });

  it("keeps an already resolved masked key next to a new secret", async () => {
    const filters: FilterState = [
      {
        type: "stringOptions",
        column: "key",
        operator: "any of",
        value: ["sk-lf-...abcd", "sk-lf-1234567890"],
      },
    ];
    const publicKeys = new Map([["sk-lf-...abcd", "pk-lf-abcd"]]);
    expect(await resolveKeyFilters(filters, publicKeys, findMaskedKey)).toEqual(
      {
        filters: [
          {
            type: "stringOptions",
            column: "key",
            operator: "any of",
            value: ["sk-lf-...abcd", "sk-lf-...7890"],
          },
        ],
        unmatched: 0,
      },
    );
  });
});
