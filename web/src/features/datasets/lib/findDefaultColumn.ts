import { distance } from "fastest-levenshtein";

const COLUMN_MAPPINGS: Record<string, string[]> = {
  Input: ["input", "prompt", "question", "query", "instruction"],
  Expected: [
    "expected",
    "expectedOutput",
    "expected_output",
    "output",
    "answer",
    "response",
    "completion",
    "target",
    "result",
  ],
  Metadata: ["metadata", "meta", "tags", "info", "additional"],
};

// Whether the column is named exactly like one of another field's names.
const isNamedForOtherField = (column: string, title: string) =>
  Object.entries(COLUMN_MAPPINGS).some(
    ([otherTitle, names]) =>
      otherTitle !== title &&
      names.some((name) => name.toLowerCase() === column.toLowerCase()),
  );

/**
 * Picks the default CSV column for a field. Columns in `exclude` (already used
 * by another field) are never picked, and the positional fallback skips a
 * column named for another field, so two fields don't default to the same
 * column.
 */
export function findDefaultColumn(
  columns: { name: string }[],
  title: string,
  index: number,
  exclude: string[] = [],
): string | undefined {
  const available = columns.filter((col) => !exclude.includes(col.name));
  // Short files have no column at `index`; name matching below still runs.
  const positional = columns.at(index);
  const fallback =
    positional &&
    available.includes(positional) &&
    !isNamedForOtherField(positional.name, title)
      ? positional.name
      : undefined;

  const possibleNames = COLUMN_MAPPINGS[title] ?? [title];
  const threshold = 0.7; // Similarity threshold (0-1)

  // First try exact matches (case insensitive)
  const exactMatch = available.find((col) =>
    possibleNames.some((name) => col.name.toLowerCase() === name.toLowerCase()),
  );
  if (exactMatch) return exactMatch.name;

  // Then try fuzzy matching
  let bestMatch = {
    columnName: fallback,
    similarity: 0,
  };

  for (const col of available) {
    for (const name of possibleNames) {
      // Calculate similarity score (0-1)
      const maxLength = Math.max(col.name.length, name.length);
      const similarity =
        1 - distance(col.name.toLowerCase(), name.toLowerCase()) / maxLength;

      if (similarity > threshold && similarity > bestMatch.similarity) {
        bestMatch = {
          columnName: col.name,
          similarity,
        };
      }
    }
  }

  return bestMatch.columnName;
}
