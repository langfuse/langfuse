import { type ViewTransform } from "@/src/features/views/definition/schema";
import { compileFormula } from "@/src/features/views/data/formula";
import {
  tableFromRows,
  toNumber,
  type Cell,
  type ColumnType,
  type DataTable,
} from "@/src/features/views/data/table";

/** Left join on one column. Right-hand columns that clash are suffixed. */
export function joinTables(
  left: DataTable,
  right: DataTable,
  on: string,
  rightLabel: string,
): DataTable {
  const leftKeys = new Set(left.columns.map((column) => column.key));
  const rename = new Map(
    right.columns
      .filter((column) => column.key !== on)
      .map((column) => [
        column.key,
        leftKeys.has(column.key)
          ? `${column.key}_${rightLabel.replace(/\W+/g, "_").toLowerCase()}`
          : column.key,
      ]),
  );
  const byKey = new Map<string, Record<string, Cell>>();
  for (const row of right.rows) {
    const key = row[on];
    if (key !== null && key !== undefined && !byKey.has(String(key)))
      byKey.set(String(key), row);
  }
  const hints: Record<string, ColumnType> = {};
  for (const column of left.columns) hints[column.key] = column.type;
  for (const column of right.columns) {
    const target = rename.get(column.key);
    if (target) hints[target] = column.type;
  }
  const rows = left.rows.map((row) => {
    const match = byKey.get(String(row[on]));
    const out: Record<string, Cell> = { ...row };
    for (const [from, to] of rename) {
      const value = match?.[from] ?? null;
      const type = right.columns.find((column) => column.key === from)?.type;
      out[to] = value === null && type === "number" ? 0 : value;
    }
    return out;
  });
  return tableFromRows(rows, hints);
}

/** Adds formula columns per row, then sorts and caps the rows. */
export function computeTable(
  input: DataTable,
  transform: Extract<ViewTransform, { kind: "compute" }>,
): DataTable {
  const formulas = transform.columns.map((column) => ({
    name: column.name,
    compiled: compileFormula(column.formula),
  }));
  const numericKeys = input.columns
    .filter((column) => column.type === "number")
    .map((column) => column.key);
  let rows = input.rows.map((row) => {
    const scope: Record<string, number | null> = {};
    for (const key of numericKeys) scope[key] = toNumber(row[key]);
    const out: Record<string, Cell> = { ...row };
    for (const formula of formulas) {
      const value = formula.compiled.evaluate(scope);
      out[formula.name] = value;
      scope[formula.name] = value;
    }
    return out;
  });
  const sortBy = transform.sortBy;
  if (sortBy) {
    const direction = transform.sortDirection === "asc" ? 1 : -1;
    rows = rows.toSorted((a, b) => {
      const left = a[sortBy];
      const right = b[sortBy];
      if (typeof left === "number" && typeof right === "number")
        return (left - right) * direction;
      return String(left ?? "").localeCompare(String(right ?? "")) * direction;
    });
  }
  if (transform.limit) rows = rows.slice(0, transform.limit);
  return tableFromRows(rows, {
    ...Object.fromEntries(input.columns.map((c) => [c.key, c.type])),
    ...Object.fromEntries(
      transform.columns.map((column) => [column.name, "number" as const]),
    ),
  });
}
