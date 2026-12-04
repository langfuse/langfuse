import { PATCH_LIMITS } from "./limits";

type Row = Record<string, string | number | null>;
type Comparison = {
  column: string;
  op: "=" | "!=" | ">" | "<" | ">=" | "<=" | "contains";
  value: string | number;
};

const comparison =
  /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*(>=|<=|!=|=|>|<|contains)\s*("([^"]*)"|-?\d+(?:\.\d+)?|[A-Za-z0-9_./:-]+)\s*$/;

/** Compile a row predicate. Clauses join with `and`. There is no eval. */
export function compileFilter(where: string): (row: Row) => boolean {
  if (where.length > PATCH_LIMITS.maxFilterLength) {
    throw new Error("Filter is too long");
  }
  const trimmed = where.trim();
  if (!trimmed) throw new Error("Filter is empty");
  const clauses = trimmed.split(/\s+and\s+/i);
  if (clauses.length > 8) throw new Error("Filter has too many clauses");
  const compiled: Comparison[] = clauses.map((clause) => {
    const match = comparison.exec(clause);
    if (!match) throw new Error(`Invalid filter clause: ${clause}`);
    const raw = match[3].startsWith('"') ? match[4] : match[3];
    const numeric = /^-?\d+(?:\.\d+)?$/.test(raw) && !match[3].startsWith('"');
    return {
      column: match[1],
      op: match[2] as Comparison["op"],
      value: numeric ? Number(raw) : raw,
    };
  });
  return (row) =>
    compiled.every((clause) => compare(row[clause.column], clause));
}

function compare(cell: string | number | null | undefined, clause: Comparison) {
  if (cell === undefined || cell === null) return clause.op === "!=";
  if (clause.op === "contains") {
    return String(cell).includes(String(clause.value));
  }
  const left = typeof clause.value === "number" ? Number(cell) : String(cell);
  const right = clause.value;
  if (typeof left === "number" && !Number.isFinite(left)) return false;
  if (clause.op === "=") return left === right;
  if (clause.op === "!=") return left !== right;
  if (typeof left !== "number" || typeof right !== "number") return false;
  if (clause.op === ">") return left > right;
  if (clause.op === "<") return left < right;
  if (clause.op === ">=") return left >= right;
  if (clause.op === "<=") return left <= right;
  return false;
}
