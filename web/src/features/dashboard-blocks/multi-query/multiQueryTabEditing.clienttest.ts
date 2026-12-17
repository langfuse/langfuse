import { describe, expect, it } from "vitest";
import { type MultiQueryTab } from "@langfuse/shared/dashboards";
import { createMultiQueryTab } from "./multiQueryModel";
import {
  hideFormulaSourcesOnUnitClash,
  incompatibleTabUnits,
  numberFormatForUnitFormulas,
} from "./multiQueryTabEditing";

const base = createMultiQueryTab();
const cost = {
  ...base.queries[0]!,
  id: "a",
  metrics: [{ id: "cost", measure: "totalCost", aggregation: "sum" as const }],
};
const count = { ...base.queries[0]!, id: "b" };
const tab = (
  expression: string,
  queries: MultiQueryTab["queries"] = [cost, count],
): MultiQueryTab => ({
  ...base,
  queries,
  formulas: [{ id: "f", label: "", expression, format: "number" as const }],
});
const hiddenIds = (next: MultiQueryTab) =>
  next.queries.filter((query) => query.hidden).map((query) => query.id);

describe("hideFormulaSourcesOnUnitClash", () => {
  it("hides the queries a formula starts using when their units cannot share an axis", () => {
    const next = hideFormulaSourcesOnUnitClash(
      tab("a.cost /"),
      tab("a.cost / b.count"),
      "f",
      "v4",
    );
    expect(hiddenIds(next)).toEqual(["a", "b"]);
    expect(incompatibleTabUnits(next, "v4")).toEqual([]);
  });

  it("leaves queries a user showed again alone while the formula keeps the same inputs", () => {
    const next = hideFormulaSourcesOnUnitClash(
      tab("a.cost / b.count"),
      tab("a.cost / b.count * 100"),
      "f",
      "v4",
    );
    expect(hiddenIds(next)).toEqual([]);
  });

  it("hides nothing when the formula and its queries share a unit", () => {
    const other = { ...count, id: "a" };
    const next = hideFormulaSourcesOnUnitClash(
      tab("a.count +", [other, count]),
      tab("a.count + b.count", [other, count]),
      "f",
      "v4",
    );
    expect(hiddenIds(next)).toEqual([]);
  });

  it("plots counts alongside a plain ratio without hiding its inputs, but keeps percentages separate", () => {
    const queries = [{ ...count, id: "a" }, count];
    const ratio = tab("a.count / b.count", queries);
    const next = hideFormulaSourcesOnUnitClash(
      tab("a.count /", queries),
      ratio,
      "f",
      "v4",
    );
    expect(hiddenIds(next)).toEqual([]);
    expect(incompatibleTabUnits(ratio, "v4")).toEqual([]);
    expect(
      incompatibleTabUnits(
        {
          ...ratio,
          formulas: ratio.formulas?.map((formula) => ({
            ...formula,
            format: "percent",
          })),
        },
        "v4",
      ),
    ).toEqual(["integer", "percent"]);
  });

  it("hides nothing when the formula cannot draw from the mixed units", () => {
    const next = hideFormulaSourcesOnUnitClash(
      tab("a.cost +"),
      tab("a.cost + b.count"),
      "f",
      "v4",
    );
    expect(hiddenIds(next)).toEqual([]);
  });
});

it("reads a percentage formula whose result has a unit as a number", () => {
  const format = (expression: string) =>
    numberFormatForUnitFormulas(
      {
        ...tab(expression),
        formulas: [{ id: "f", label: "", expression, format: "percent" }],
      },
      "v4",
    ).formulas?.[0]?.format;
  expect(format("b.count / b.count")).toBe("percent");
  expect(format("b.count /")).toBe("percent");
  expect(format("a.cost / b.count")).toBe("number");
});
