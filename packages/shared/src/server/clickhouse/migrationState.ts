import { type ClickHouseClient, createClient } from "@clickhouse/client";
import { getClickhouseAuth } from "./auth";
import { getClickHouseStartupClientConfig } from "./compatibility";

export type ClickhouseMigrationState = { version: number; dirty: boolean };

/**
 * Opens a client that reads the newest row golang-migrate wrote to
 * `schema_migrations`: the ClickHouse schema version and whether its
 * migration failed (`dirty`). `read` returns null while the table does not
 * exist, before the first migration. Close it when done.
 *
 * A wait can outlast a JWT access token, so each read opens a new client when
 * the credentials have changed since the last one.
 */
export const openClickhouseMigrationStateReader = (): {
  read: () => Promise<ClickhouseMigrationState | null>;
  close: () => Promise<void>;
} => {
  let client: ClickHouseClient | undefined;
  let clientAuthFingerprint: string | undefined;

  const currentClient = async (): Promise<ClickHouseClient> => {
    const { fingerprint } = getClickhouseAuth();
    if (client && clientAuthFingerprint !== fingerprint) {
      await client.close();
      client = undefined;
    }
    if (!client) {
      client = createClient(getClickHouseStartupClientConfig());
      clientAuthFingerprint = fingerprint;
    }
    return client;
  };

  return {
    read: async () => {
      const active = await currentClient();
      const tables = await active.query({
        query:
          "SELECT name FROM system.tables WHERE database = currentDatabase() AND name = 'schema_migrations'",
        format: "JSONEachRow",
      });
      if ((await tables.json()).length === 0) return null;
      const result = await active.query({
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
    close: async () => {
      await client?.close();
      client = undefined;
    },
  };
};
