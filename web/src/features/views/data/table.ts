export type Cell = string | number | null;
export type ColumnType = "string" | "number" | "time";
type DataColumn = { key: string; type: ColumnType };

/** Every request and transform yields this shape, so any block can read any node. */
export type DataTable = {
  columns: DataColumn[];
  rows: Record<string, Cell>[];
};

export const EMPTY_TABLE: DataTable = { columns: [], rows: [] };

export function toCell(value: unknown): Cell {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "object" && "toNumber" in value) {
    const toNumber = (value as { toNumber: unknown }).toNumber;
    if (typeof toNumber === "function") return Number(toNumber.call(value));
  }
  return JSON.stringify(value);
}

export function toNumber(value: Cell | undefined): number | null {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Infers column types from the rows, keeping the order columns first appear in. */
export function tableFromRows(
  rows: Record<string, Cell>[],
  hints: Record<string, ColumnType> = {},
): DataTable {
  const order: string[] = [];
  const types = new Map<string, ColumnType>();
  for (const row of rows) {
    for (const [key, value] of Object.entries(row)) {
      if (!types.has(key)) {
        order.push(key);
        types.set(key, hints[key] ?? "string");
      }
      if (hints[key] || value === null) continue;
      if (typeof value === "number") types.set(key, "number");
    }
  }
  for (const key of Object.keys(hints)) {
    if (!types.has(key)) {
      order.push(key);
      types.set(key, hints[key]!);
    }
  }
  return {
    columns: order.map((key) => ({ key, type: types.get(key)! })),
    rows,
  };
}
