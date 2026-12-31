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

  it("switches a multi-value string column between one and several values", () => {
    const switchOperator = (
      filterType: "string" | "stringOptions",
      filterValue: string | string[],
      selectedOperator: string,
    ) =>
      draftAfterOperatorChange({
        filterType,
        filterValue,
        columnType: "string",
        columnNullable: true,
        selectedOperator,
        numeric: false,
        numericObjectValues: false,
        multipleValues: true,
        operatorsFor,
      });

    expect(switchOperator("string", "session-1", "any of")).toEqual({
      type: "stringOptions",
      operator: "any of",
      value: ["session-1"],
    });
    expect(switchOperator("stringOptions", ["session-1"], "=")).toEqual({
      type: "string",
      operator: "=",
      value: "session-1",
    });
    expect(
      switchOperator("stringOptions", ["session-1", "session-2"], "contains"),
    ).toEqual({ type: "string", operator: "contains", value: undefined });
  });
});
