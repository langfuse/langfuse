import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { prisma } from "@langfuse/shared/src/db";
import {
  openClickhouseMigrationStateReader,
  type ClickhouseMigrationState,
  logger,
} from "@langfuse/shared/src/server";
import { env } from "../env";

const POLL_INTERVAL_MS = 2_000;

export type PendingMigrations = {
  postgres: string[];
  clickhouse?: string;
};

/**
 * Compares the migrations bundled with this worker with the ones the databases
 * have applied. A database that is ahead of the worker (for example after a
 * worker rollback) has nothing pending.
 */
export const findPendingMigrations = (input: {
  bundledPostgres: string[];
  appliedPostgres: string[];
  bundledClickhouseVersion: number;
  clickhouse: ClickhouseMigrationState | null;
}): PendingMigrations => {
  const applied = new Set(input.appliedPostgres);
  const postgres = input.bundledPostgres.filter((name) => !applied.has(name));

  const wanted = input.bundledClickhouseVersion;
  const state = input.clickhouse;
  let clickhouse: string | undefined;
  if (wanted > 0 && (!state || state.version < wanted)) {
    clickhouse = `version ${wanted} (database at ${state?.version ?? "none"})`;
  } else if (wanted > 0 && state?.version === wanted && state.dirty) {
    clickhouse = `version ${wanted} is dirty: its migration failed`;
  }

  return { postgres, clickhouse };
};

const describePending = (pending: PendingMigrations): string => {
  const parts: string[] = [];
  const { postgres } = pending;
  if (postgres.length === 1) {
    parts.push(`Postgres ${postgres[0]}`);
  } else if (postgres.length > 1) {
    parts.push(
      `${postgres.length} Postgres migrations (${postgres[0]} .. ${postgres[postgres.length - 1]})`,
    );
  }
  if (pending.clickhouse) parts.push(`ClickHouse ${pending.clickhouse}`);
  return parts.join(", ");
};

const sharedPackageRoot = (): string => {
  let dir = path.dirname(require.resolve("@langfuse/shared"));
  for (;;) {
    const manifest = path.join(dir, "package.json");
    if (
      existsSync(manifest) &&
      JSON.parse(readFileSync(manifest, "utf8")).name === "@langfuse/shared"
    ) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new Error("Could not find the @langfuse/shared package root");
    }
    dir = parent;
  }
};

const readBundledMigrations = (): {
  postgres: string[];
  clickhouseVersion: number;
} => {
  const root = sharedPackageRoot();
  const postgres = readdirSync(path.join(root, "prisma", "migrations"), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const clickhouseVersion = Math.max(
    0,
    ...readdirSync(path.join(root, "clickhouse", "migrations", "canonical"))
      .map((file) => /^(\d+)_.*\.up\.sql$/.exec(file)?.[1])
      .filter((version): version is string => version !== undefined)
      .map(Number),
  );
  return { postgres, clickhouseVersion };
};

const readAppliedPostgres = async (): Promise<string[]> => {
  // Before the first migration the table does not exist: nothing is applied.
  const [table] = await prisma.$queryRaw<{ exists: boolean }[]>`
    SELECT to_regclass('_prisma_migrations') IS NOT NULL AS exists`;
  if (!table?.exists) return [];
  const rows = await prisma.$queryRaw<{ migration_name: string }[]>`
    SELECT migration_name FROM _prisma_migrations
    WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`;
  return rows.map((row) => row.migration_name);
};

/**
 * Answers the worker's probes from the wait until the worker's own server
 * listens: alive, but not ready, so an orchestrator keeps the previous worker
 * and does not restart this one.
 */
const startWaitingProbeServer = (): Server => {
  const server = createServer((req, res) => {
    res.statusCode = req.url?.startsWith("/api/health") ? 200 : 503;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ status: "starting" }));
  });
  server.on("error", (error) => {
    logger.warn("Could not serve probes while waiting for migrations", {
      error: error.message,
    });
  });
  server.listen(env.PORT, env.HOSTNAME);
  return server;
};

const closeServer = (server: Server): Promise<void> =>
  new Promise((resolve) => {
    if (!server.listening) return resolve();
    server.close(() => resolve());
    server.closeAllConnections();
  });

/**
 * Holds worker startup until Postgres and ClickHouse have every migration
 * bundled with this worker. Web applies the migrations at its start, so a
 * worker started next to it would otherwise run against the old schema.
 *
 * If it had to wait, a probe server keeps answering on the worker port until
 * the returned function closes it; call that right before the worker's own
 * server listens, so liveness probes never find the port closed.
 */
export const waitForSchemaMigrations = async (): Promise<
  () => Promise<void>
> => {
  if (env.LANGFUSE_WORKER_WAIT_FOR_MIGRATIONS === "false") {
    return async () => {};
  }

  const bundled = readBundledMigrations();
  const clickhouseState = openClickhouseMigrationStateReader();
  const start = Date.now();
  let probeServer: Server | undefined;
  let lastMessage: string | undefined;
  const closeProbeServer = async (): Promise<void> => {
    if (probeServer) await closeServer(probeServer);
  };

  try {
    for (;;) {
      let message: string;
      try {
        const [appliedPostgres, clickhouse] = await Promise.all([
          readAppliedPostgres(),
          clickhouseState.read(),
        ]);
        message = describePending(
          findPendingMigrations({
            bundledPostgres: bundled.postgres,
            appliedPostgres,
            bundledClickhouseVersion: bundled.clickhouseVersion,
            clickhouse,
          }),
        );
      } catch (error) {
        // A database that is not reachable yet: keep waiting.
        message = `cannot read the migration state yet (${error instanceof Error ? error.message : String(error)})`;
      }

      if (message === "") {
        if (probeServer) {
          logger.info(
            `Database migrations are applied after ${Math.round((Date.now() - start) / 1000)} s; starting the worker`,
          );
        }
        return closeProbeServer;
      }

      if (!probeServer) probeServer = startWaitingProbeServer();
      if (message !== lastMessage) {
        logger.warn(
          `Waiting for database migrations before starting the worker: ${message}`,
        );
        lastMessage = message;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
  } catch (error) {
    await closeProbeServer();
    throw error;
  } finally {
    await clickhouseState.close();
  }
};
