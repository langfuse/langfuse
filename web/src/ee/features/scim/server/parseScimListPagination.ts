/**
 * Reads SCIM list `startIndex` (1-based) and `count` from a query string.
 * Per RFC 7644 section 3.4.2.4, a startIndex below 1 is treated as 1 and a
 * negative count as 0 (count=0 returns only totalResults).
 */
export function parseScimListPagination(
  query: { startIndex?: string | string[]; count?: string | string[] },
  defaultCount: number,
) {
  const startIndex = Math.max(
    parseInt(String(query.startIndex ?? "1"), 10) || 1,
    1,
  );
  const parsedCount = parseInt(String(query.count ?? ""), 10);
  const count = Number.isNaN(parsedCount)
    ? defaultCount
    : Math.max(parsedCount, 0);
  return { startIndex, count };
}
