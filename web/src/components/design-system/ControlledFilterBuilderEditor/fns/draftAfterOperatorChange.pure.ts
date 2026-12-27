import { type FilterState } from "@langfuse/shared";

type FilterType = FilterState[number]["type"];
type FilterValue = FilterState[number]["value"];

const NULL_OPERATORS = new Set<string>(["is null", "is not null"]);

function operatorNeedsNoValue(operator: string | undefined): boolean {
  return (
    operator === "is not empty" ||
    operator === "is set" ||
    operator === "is not set" ||
    (operator !== undefined && NULL_OPERATORS.has(operator))
  );
}

/** Keeps a single value when a row moves between one and several values. */
function convertStringValue(
  value: FilterValue | undefined,
  type: FilterType,
): FilterValue | undefined {
  if (type === "stringOptions" && typeof value === "string" && value !== "") {
    return [value];
  }
  if (type === "string" && Array.isArray(value) && value.length === 1) {
    return value[0];
  }
  return undefined;
}

/**
 * The next filter row after an operator pick. "is null" / "is not null" on a
 * nullable column become a null filter (`value: ""`). A later value operator
 * restores `columnType`, then the stringObject / numberObject switch.
 * "any of" / "none of" on a string column that allows multiple values become a
 * stringOptions filter; any other operator turns it back into a string filter.
 */
export function draftAfterOperatorChange(input: {
  filterType: FilterType | undefined;
  filterValue: FilterValue | undefined;
  columnType: FilterType | undefined;
  columnNullable: boolean | undefined;
  columnAllowsMultipleValues?: boolean;
  selectedOperator: string;
  numeric: boolean;
  numericObjectValues: boolean;
  operatorsFor: (type: FilterType) => readonly string[];
}):
  | { type: FilterType; operator: string; value: FilterValue | undefined }
  | undefined {
  const nullOperator =
    input.columnNullable === true && NULL_OPERATORS.has(input.selectedOperator);
  const multiValueColumn =
    input.columnType === "string" && input.columnAllowsMultipleValues === true;
  let type = input.filterType;
  if (nullOperator) type = "null";
  else if (multiValueColumn)
    type = input.operatorsFor("stringOptions").includes(input.selectedOperator)
      ? "stringOptions"
      : "string";
  else if (input.filterType === "null" && input.columnType)
    type = input.columnType;
  if (!nullOperator && input.numericObjectValues) {
    type = input.numeric ? "numberObject" : "stringObject";
  }
  if (!type || !input.operatorsFor(type).includes(input.selectedOperator)) {
    return undefined;
  }
  let value: FilterValue | undefined;
  if (operatorNeedsNoValue(input.selectedOperator)) value = "";
  else if (type === input.filterType) value = input.filterValue;
  else if (multiValueColumn)
    value = convertStringValue(input.filterValue, type);
  return {
    type,
    operator: input.selectedOperator,
    value,
  };
}
