import { createClient } from "@clickhouse/client";
import { getClickHouseStartupClientConfig } from "./compatibility";

export type ClickhouseMigrationState = { version: number; dirty: boolean };

/**
 * Opens a client that reads the newest row golang-migrate wrote to
 * `schema_migrations`: the ClickHouse schema version and whether its
 * migration failed (`dirty`). `read` returns null while the table does not
 * exist, before the first migration. Close it when done.
 */
export const openClickhouseMigrationStateReader = (): {
  read: () => Promise<ClickhouseMigrationState | null>;
  close: () => Promise<void>;
} => {
  const client = createClient(getClickHouseStartupClientConfig());
  return {
    read: async () => {
      const tables = await client.query({
        query:
          "SELECT name FROM system.tables WHERE database = currentDatabase() AND name = 'schema_migrations'",
        format: "JSONEachRow",
      });
      if ((await tables.json()).length === 0) return null;
      const result = await client.query({
        query:
          "SELECT version, dirty FROM schema_migrations ORDER BY sequence DESC LIMIT 1",
        format: "JSONEachRow",
      });
      const rows = await result.json<{
        version: number | string;
        dirty: number | boolean;
      }>();
      const row = rows[0];
      return row
        ? { version: Number(row.version), dirty: Boolean(row.dirty) }
        : null;
    },
    close: () => client.close(),
  };
};
