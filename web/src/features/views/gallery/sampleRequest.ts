import { type FilterState } from "@langfuse/shared";
import { type RequestCall } from "../data/requests";
import { type Cell } from "../data/table";
import { sampleTable } from "./sampleData";

function compare(
  value: Cell | undefined,
  operator: string,
  expected: Cell | Date | boolean,
): boolean {
  const actual = value ?? "";
  const target =
    expected instanceof Date ? expected.toISOString() : String(expected ?? "");
  switch (operator) {
    case "=":
      return String(actual) === String(target);
    case "<>":
      return String(actual) !== String(target);
    case ">":
      return actual > (target ?? "");
    case ">=":
      return actual >= (target ?? "");
    case "<":
      return actual < (target ?? "");
    case "<=":
      return actual <= (target ?? "");
    case "contains":
      return String(actual).includes(String(target));
    case "does not contain":
      return !String(actual).includes(String(target));
    case "starts with":
      return String(actual).startsWith(String(target));
    case "ends with":
      return String(actual).endsWith(String(target));
    default:
      throw new Error(`Sample data does not support operator “${operator}”.`);
  }
}

function predicate(
  filter: FilterState[number],
): (row: Record<string, Cell>) => boolean {
  switch (filter.type) {
    case "stringOptions":
      return (row) => {
        const included = filter.value.includes(
          String(row[filter.column] ?? ""),
        );
        if (filter.operator === "any of") return included;
        if (filter.operator === "none of") return !included;
        throw new Error(
          `Sample data does not support operator “${filter.operator}”.`,
        );
      };
    case "string":
    case "number":
    case "datetime":
    case "boolean":
      return (row) =>
        compare(row[filter.column], filter.operator, filter.value);
    case "null":
      return (row) =>
        filter.operator === "is null"
          ? row[filter.column] == null
          : row[filter.column] != null;
    default:
      throw new Error(
        `Sample data does not support “${filter.type}” filters. Filter its explicit row columns.`,
      );
  }
}

/** Sample requests use the same table contract and explicit filter connections. */
export function sampleRequestTable(
  input: Extract<RequestCall, { procedure: "sample" }>["input"],
) {
  const table = sampleTable(input.dataset, input.to);
  for (const filter of [...input.filters, ...input.connectedFilters]) {
    if (!table.columns.some((column) => column.key === filter.column))
      throw new Error(`This sample dataset has no “${filter.column}” column.`);
  }
  const predicates = input.connectedFilters.map(predicate);
  return {
    ...table,
    rows: table.rows.filter((row) => {
      if (
        !input.filters.every(
          (filter) => String(row[filter.column] ?? "") === filter.value,
        )
      )
        return false;
      if (!predicates.every((match) => match(row))) return false;
      const timestamp = row.time ?? row.startTime;
      if (typeof timestamp !== "string") return true;
      const time = Date.parse(timestamp);
      return (
        Number.isNaN(time) ||
        (time >= input.from.getTime() && time <= input.to.getTime())
      );
    }),
  };
}
