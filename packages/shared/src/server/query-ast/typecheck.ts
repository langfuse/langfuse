import {
  AggregateFunctionNode,
  ColumnNode,
  ReferenceNode,
  type OperationNode,
} from "kysely";

import { TypeCompatibilityError } from "./errors";
import { walkNodes } from "./nodes";
import { TABLE_DATA_TYPES } from "./schema";

// Kysely already type-checks comparisons against the schema; `sum()` / `avg()`
// do not constrain the argument column, so this pass catches those. Column data
// types come from the table registry in `schema.ts`.

const NUMERIC_AGGREGATES = new Set(["sum", "avg"]);

/**
 * Runtime validation pass: numeric aggregates over non-numeric columns.
 * Walks every node object (including ClickHouse extra fields).
 *
 * The argument is matched by column name only, never resolved to its relation:
 * `sum(t.metadata)` is rejected when any registry table types `metadata` as
 * non-numeric. Per argument:
 * - a registry-table column: exact, since no column name is numeric on one
 *   table and non-numeric on another (`schema.test.ts` asserts it);
 * - a CTE or subquery column named like a non-numeric registry column:
 *   rejected even when numeric (`avg(x.metadata)` over `value AS metadata`);
 * - a name no registry table declares: skipped.
 */
export function validateTypeCompatibility(root: OperationNode): void {
  walkNodes(root, (node) => {
    if (!AggregateFunctionNode.is(node)) return;
    if (!NUMERIC_AGGREGATES.has(node.func.toLowerCase())) return;
    for (const arg of node.aggregated) {
      const column = columnNameOf(arg);
      if (!column) continue;
      const nonNumeric = nonNumericTables(column);
      if (nonNumeric.length > 0) {
        throw new TypeCompatibilityError(
          `Aggregate ${node.func}() is not compatible with column "${column}" (${nonNumeric.join(", ")})`,
        );
      }
    }
  });
}

/** Each table typing `column` non-numeric, as `<type> on <table>`: `["map on scores", "string on topics"]`. */
function nonNumericTables(column: string): string[] {
  return Object.entries(TABLE_DATA_TYPES).flatMap(([table, columns]) => {
    const dataType = columns[column];
    return dataType && dataType !== "number" ? [`${dataType} on ${table}`] : [];
  });
}

function columnNameOf(node: OperationNode): string | undefined {
  if (ColumnNode.is(node)) return node.column.name;
  if (ReferenceNode.is(node) && ColumnNode.is(node.column)) {
    return node.column.column.name;
  }
  return undefined;
}
