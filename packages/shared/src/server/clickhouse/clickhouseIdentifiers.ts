/**
 * Quoting helpers for ClickHouse identifiers and string literals that have to
 * be interpolated into SQL text rather than bound as query parameters.
 */

export function assertClickhouseIdentifier(value: string, label: string): void {
  if (value.length === 0 || value.includes("\0")) {
    throw new Error(`Invalid ClickHouse ${label}: ${value}`);
  }
}

export function quoteClickhouseIdentifier(
  value: string,
  label: string,
): string {
  assertClickhouseIdentifier(value, label);
  return backtickQuoted(value);
}

/**
 * `value` in backticks, `\` and `` ` `` escaped: ``we`ird\name`` →
 * ``` `we\`ird\\name` ```. Unchecked: the caller rejects an empty value or a
 * NUL byte first, which ClickHouse cannot take as an identifier.
 */
export function backtickQuoted(value: string): string {
  return `\`${value.replace(/\\/g, "\\\\").replace(/`/g, "\\`")}\``;
}

export function quoteClickhouseString(value: string): string {
  if (value.includes("\0")) {
    throw new Error("Invalid ClickHouse string: NUL bytes are not supported");
  }

  return `'${value
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t")}'`;
}

/**
 * Qualifies a table with its database.
 *
 * Required for `SYSTEM ... ON CLUSTER` statements: `AddDefaultDatabaseVisitor`
 * only fills in the initiator's current database for `ASTAlterQuery`,
 * `ASTQueryWithTableAndOutput` and `ASTRenameQuery`. `ASTSystemQuery` is not
 * visited, so an unqualified name reaches each host's DDL worker unqualified
 * and resolves against that server's default database (`default`) instead of
 * `CLICKHOUSE_DB`.
 */
export function qualifiedClickhouseTableName(
  database: string,
  table: string,
): string {
  return `${quoteClickhouseIdentifier(database, "database")}.${quoteClickhouseIdentifier(table, "table")}`;
}
