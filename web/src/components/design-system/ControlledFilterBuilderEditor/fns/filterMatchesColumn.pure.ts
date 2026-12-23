/**
 * A saved filter row belongs on this column. A null row stays on a nullable
 * column even though the column's own type is string or stringOptions.
 */
export function filterMatchesColumn(
  column: {
    id: string;
    name: string;
    type: string;
    nullable?: boolean;
    aliases?: readonly string[];
  },
  filter: { column: string; type: string },
): boolean {
  const typeMatches =
    column.type === filter.type ||
    (filter.type === "null" && column.nullable === true);
  if (!typeMatches) return false;
  return (
    filter.column === column.id ||
    filter.column === column.name ||
    column.aliases?.includes(filter.column) === true
  );
}
