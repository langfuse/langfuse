import { filterOperators } from "@langfuse/shared";
import { describe, expect, it } from "vitest";

import { draftAfterOperatorChange } from "./draftAfterOperatorChange.pure";

const operatorsFor = (type: keyof typeof filterOperators) =>
  filterOperators[type];

describe("draftAfterOperatorChange", () => {
  it("stores is null as a null filter and restores the column type afterwards", () => {
    expect(
      draftAfterOperatorChange({
        filterType: "stringOptions",
        filterValue: ["checkout"],
        columnType: "stringOptions",
        columnNullable: true,
        selectedOperator: "is null",
        numeric: false,
        numericObjectValues: false,
        operatorsFor,
      }),
    ).toEqual({ type: "null", operator: "is null", value: "" });

    expect(
      draftAfterOperatorChange({
        filterType: "null",
        filterValue: "",
        columnType: "stringOptions",
        columnNullable: true,
        selectedOperator: "any of",
        numeric: false,
        numericObjectValues: false,
        operatorsFor,
      }),
    ).toEqual({
      type: "stringOptions",
      operator: "any of",
      value: undefined,
    });

    expect(
      draftAfterOperatorChange({
        filterType: "null",
        filterValue: "",
        columnType: "stringObject",
        columnNullable: true,
        selectedOperator: ">",
        numeric: true,
        numericObjectValues: true,
        operatorsFor,
      }),
    ).toEqual({ type: "numberObject", operator: ">", value: undefined });

    expect(
      draftAfterOperatorChange({
        filterType: "stringOptions",
        filterValue: ["ERROR"],
        columnType: "stringOptions",
        columnNullable: false,
        selectedOperator: "is null",
        numeric: false,
        numericObjectValues: false,
        operatorsFor,
      }),
    ).toBeUndefined();
  });
});
