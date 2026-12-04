import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const sharedDirectory = resolve(__dirname, "../../..");
const scriptsDirectory = join(sharedDirectory, "clickhouse/scripts");
const fakeMigratePath = join(__dirname, "fixtures/fake-migrate.sh");
const migrationSourceDirectory = join(
  sharedDirectory,
  "clickhouse/migrations/canonical",
);
const historicalMigrationCount = 94;
const historicalMigrationVersion = 47;
// Compatibility baselines for migrations 0001-0047.
const historicalClusteredHash =
  "4457f05b81136b3b7616b434ce84e549892b583152f5cdbb68f96617db8fb321";
const historicalUnclusteredHash =
  "9c4979045fda0c5f8ff11619a99e23a7b8e77e6d27c13d968de8dea6be2478aa";
const temporaryDirectories: string[] = [];

type MigrationMode = "clustered" | "unclustered";
type MigrationScript = "up" | "down" | "drop";
type MigrationLayout = "delivered" | "source";

type MigrationRun = {
  args: string[];
  capturedMigrationsDirectory: string;
  databaseUrl: string;
  renderedMigrationsDirectory: string;
  status: number | null;
  stdin: string;
};

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

function createTemporaryDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

function runMigrationScript({
  authMode = "password",
  clusterName,
  databaseName = "default",
  migrationLayout = "source",
  migrateExitCode = 0,
  mode,
  script = "up",
  skipConfirm = script === "up" ? "false" : "true",
  ssl = false,
}: {
  authMode?: "password" | "jwt";
  clusterName?: string;
  databaseName?: string;
  migrationLayout?: MigrationLayout;
  migrateExitCode?: number;
  mode: MigrationMode;
  script?: MigrationScript;
  skipConfirm?: "true" | "false" | "1";
  ssl?: boolean;
}): MigrationRun {
  const root = createTemporaryDirectory("langfuse-clickhouse-migration-test-");
  const binaryDirectory = join(root, "bin");
  const workingDirectory = join(root, "shared");
  const temporaryDirectory = join(root, "tmp");
  const capturedMigrationsDirectory = join(root, "captured-migrations");
  const capturedArgsPath = join(root, "captured-args");
  const capturedSourcePath = join(root, "captured-source");
  const capturedStdinPath = join(root, "captured-stdin");

  mkdirSync(binaryDirectory);
  mkdirSync(workingDirectory);
  mkdirSync(temporaryDirectory);
  mkdirSync(capturedMigrationsDirectory);
  const clickhouseDirectory = join(workingDirectory, "clickhouse");
  if (migrationLayout === "source") {
    symlinkSync(join(sharedDirectory, "clickhouse"), clickhouseDirectory);
  } else {
    const migrationsDirectory = join(clickhouseDirectory, "migrations");
    mkdirSync(migrationsDirectory, { recursive: true });
    cpSync(scriptsDirectory, join(clickhouseDirectory, "scripts"), {
      recursive: true,
    });
    symlinkSync(
      migrationSourceDirectory,
      join(migrationsDirectory, "canonical"),
    );

    for (const deliveredMode of ["clustered", "unclustered"] as const) {
      const rendered = spawnSync(
        process.execPath,
        [
          join(scriptsDirectory, "prepare-migrations.mjs"),
          "render",
          migrationSourceDirectory,
          deliveredMode,
          "default",
        ],
        { encoding: "utf8" },
      );
      expect(rendered.status, rendered.stderr).toBe(0);
      const renderedDirectory = rendered.stdout.trim();
      temporaryDirectories.push(renderedDirectory);
      cpSync(renderedDirectory, join(migrationsDirectory, deliveredMode), {
        recursive: true,
      });
    }
  }

  symlinkSync(
    fakeMigratePath,
    join(
      binaryDirectory,
      authMode === "jwt" ? "clickhouse-jwt-migrate" : "migrate",
    ),
  );

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CAPTURED_ARGS_PATH: capturedArgsPath,
    CAPTURED_MIGRATIONS_DIRECTORY: capturedMigrationsDirectory,
    CAPTURED_SOURCE_PATH: capturedSourcePath,
    CAPTURED_STDIN_PATH: capturedStdinPath,
    CAPTURE_STDIN: script === "down" ? "true" : "false",
    CLICKHOUSE_CLUSTER_ENABLED: mode === "clustered" ? "true" : "false",
    CLICKHOUSE_DB: databaseName,
    CLICKHOUSE_MIGRATION_SSL: ssl ? "true" : "false",
    CLICKHOUSE_MIGRATION_URL: "clickhouse://localhost:9000",
    CLICKHOUSE_PASSWORD: "password",
    CLICKHOUSE_URL: "http://localhost:8123",
    CLICKHOUSE_USER: "user",
    MIGRATE_EXIT_CODE: String(migrateExitCode),
    PATH: [
      binaryDirectory,
      ...(migrationLayout === "source" ? [dirname(process.execPath)] : []),
      "/usr/bin",
      "/bin",
    ].join(":"),
    SKIP_CONFIRM: skipConfirm,
    TMPDIR: temporaryDirectory,
  };
  if (authMode === "jwt") {
    env.CLICKHOUSE_AUTH_MODE = "jwt";
    env.CLICKHOUSE_JWT_TOKEN = "token";
    delete env.CLICKHOUSE_USER;
    delete env.CLICKHOUSE_PASSWORD;
  }
  if (clusterName === undefined) {
    delete env.CLICKHOUSE_CLUSTER_NAME;
  } else {
    env.CLICKHOUSE_CLUSTER_NAME = clusterName;
  }

  const migrationScriptPath =
    migrationLayout === "delivered"
      ? join(clickhouseDirectory, "scripts", `${script}.sh`)
      : join(scriptsDirectory, `${script}.sh`);
  const execution = spawnSync("sh", [migrationScriptPath], {
    cwd: workingDirectory,
    env,
    encoding: "utf8",
  });
  expect(execution.status, execution.stderr).toBe(migrateExitCode);

  const args = readFileSync(capturedArgsPath, "utf8").trimEnd().split("\n");
  const renderedMigrationsDirectory = readFileSync(capturedSourcePath, "utf8");
  const databaseArgumentIndex = args.indexOf("-database");

  return {
    args,
    capturedMigrationsDirectory,
    databaseUrl: args[databaseArgumentIndex + 1] ?? "",
    renderedMigrationsDirectory,
    status: execution.status,
    stdin: existsSync(capturedStdinPath)
      ? readFileSync(capturedStdinPath, "utf8")
      : "",
  };
}

function readMigration(run: MigrationRun, file: string): string {
  return readFileSync(join(run.capturedMigrationsDirectory, file), "utf8");
}

function readHistoricalSql(run: MigrationRun): string {
  return historicalMigrationFiles(run.capturedMigrationsDirectory)
    .map((file) => readMigration(run, file))
    .join("\n");
}

function countMatches(value: string, pattern: RegExp): number {
  return [...value.matchAll(pattern)].length;
}

function historicalMigrationFiles(directory: string): string[] {
  return readdirSync(directory)
    .filter(
      (file) =>
        file.endsWith(".sql") &&
        Number(file.slice(0, 4)) <= historicalMigrationVersion,
    )
    .sort();
}

function hashHistoricalMigrations(directory: string): string {
  const hash = createHash("sha256");
  const files = historicalMigrationFiles(directory);
  expect(files).toHaveLength(historicalMigrationCount);

  for (const file of files) {
    hash.update(file);
    hash.update("\0");
    hash.update(readFileSync(join(directory, file)));
    hash.update("\0");
  }

  return hash.digest("hex");
}

describe("ClickHouse migration preparation", () => {
  it("renders and URL-encodes a custom cluster name through POSIX sh", () => {
    const clusterName = "eu-west' & blue";
    const run = runMigrationScript({ clusterName, mode: "clustered" });
    const sql = readMigration(run, "0001_traces.up.sql");
    const allSql = readHistoricalSql(run);

    expect(sql).toContain("ON CLUSTER 'eu-west\\' & blue'");
    expect(sql).toContain("ENGINE = ReplicatedReplacingMergeTree");
    expect(sql).not.toContain("ON CLUSTER default");
    expect(countMatches(allSql, /ON CLUSTER 'eu-west\\' & blue'/g)).toBe(204);
    expect(run.databaseUrl).toContain(
      `&x-cluster-name=${encodeURIComponent(`'eu-west\\' & blue'`).replaceAll("'", "%27")}`,
    );
    expect(run.databaseUrl).toContain(
      "&x-migrations-table-engine=ReplicatedMergeTree",
    );
    expect(run.args.at(-1)).toBe("up");
    expect(existsSync(run.renderedMigrationsDirectory)).toBe(false);
  });

  it("runs jwt mode through clickhouse-jwt-migrate without credentials", () => {
    const run = runMigrationScript({
      authMode: "jwt",
      clusterName: "eu-west' & blue",
      mode: "clustered",
    });

    expect(run.args.slice(0, 1)).toEqual(["-source"]);
    expect(run.args.slice(2)).toEqual([
      "-table-engine",
      "ReplicatedMergeTree",
      "-cluster",
      encodeURIComponent(`'eu-west\\' & blue'`).replaceAll("'", "%27"),
      "up",
    ]);
    expect(readMigration(run, "0001_traces.up.sql")).toContain(
      "ON CLUSTER 'eu-west\\' & blue'",
    );
  });

  it("preserves the historical default-cluster migration bytes", () => {
    const run = runMigrationScript({ mode: "clustered", ssl: true });
    const allSql = readHistoricalSql(run);

    expect(hashHistoricalMigrations(run.capturedMigrationsDirectory)).toBe(
      historicalClusteredHash,
    );
    expect(countMatches(allSql, /\bON CLUSTER default\b/g)).toBe(204);
    expect(countMatches(allSql, /\balter_sync = 2\b/g)).toBe(105);
    expect(countMatches(allSql, /\bmutations_sync = 2\b/g)).toBe(19);
    expect(countMatches(allSql, /\bReplicated[A-Za-z]*MergeTree\b/g)).toBe(10);
    expect(run.databaseUrl).toContain("&x-cluster-name=default");
    expect(run.databaseUrl).toContain("&secure=true&skip_verify=true");
  });

  it("preserves the historical unclustered migration bytes", () => {
    const run = runMigrationScript({
      clusterName: "ignored-cluster",
      mode: "unclustered",
    });
    const allSql = readHistoricalSql(run);

    expect(hashHistoricalMigrations(run.capturedMigrationsDirectory)).toBe(
      historicalUnclusteredHash,
    );
    expect(allSql).not.toMatch(/\bON\s+CLUSTER\b/);
    expect(allSql).not.toMatch(/\bReplicated[A-Za-z]*MergeTree\b/);
    expect(countMatches(allSql, /\balter_sync = 2\b/g)).toBe(91);
    expect(countMatches(allSql, /\bmutations_sync = 2\b/g)).toBe(18);
    expect(readMigration(run, "0015_add_scores_trace_index.up.sql")).toContain(
      "SETTINGS mutations_sync = 2",
    );
    expect(readMigration(run, "0033_add_tool_call_columns.up.sql")).toContain(
      "SETTINGS alter_sync = 2",
    );
    expect(run.databaseUrl).not.toContain("x-cluster-name");
    expect(run.databaseUrl).toContain("&x-migrations-table-engine=MergeTree");
  });

  it.each(["clustered", "unclustered"] as const)(
    "uses the delivered %s migrations without runtime rendering",
    (mode) => {
      const run = runMigrationScript({ migrationLayout: "delivered", mode });

      expect(run.renderedMigrationsDirectory).toContain(`/migrations/${mode}`);
      expect(existsSync(run.renderedMigrationsDirectory)).toBe(true);
      expect(hashHistoricalMigrations(run.capturedMigrationsDirectory)).toBe(
        mode === "clustered"
          ? historicalClusteredHash
          : historicalUnclusteredHash,
      );
    },
  );

  it("materializes and cleans the delivered migration trees", () => {
    const targetDirectory = createTemporaryDirectory(
      "langfuse-clickhouse-materialized-migrations-test-",
    );
    symlinkSync(migrationSourceDirectory, join(targetDirectory, "canonical"));
    const materialize = spawnSync(
      process.execPath,
      [
        join(scriptsDirectory, "prepare-migrations.mjs"),
        "materialize",
        targetDirectory,
      ],
      { encoding: "utf8" },
    );

    expect(materialize.status, materialize.stderr).toBe(0);
    for (const mode of ["clustered", "unclustered"] as const) {
      const modeDirectory = join(targetDirectory, mode);
      expect(existsSync(modeDirectory)).toBe(true);
      expect(hashHistoricalMigrations(modeDirectory)).toBe(
        mode === "clustered"
          ? historicalClusteredHash
          : historicalUnclusteredHash,
      );
      expect(
        readFileSync(
          join(modeDirectory, "0047_add_eval_execution_columns.up.sql"),
          "utf8",
        ),
      ).not.toMatch(/\{CLICKHOUSE_[A-Z_]+/);
    }

    const clean = spawnSync(
      process.execPath,
      [
        join(scriptsDirectory, "prepare-migrations.mjs"),
        "clean",
        targetDirectory,
      ],
      { encoding: "utf8" },
    );

    expect(clean.status, clean.stderr).toBe(0);
    expect(existsSync(join(targetDirectory, "clustered"))).toBe(false);
    expect(existsSync(join(targetDirectory, "unclustered"))).toBe(false);
  });

  it("renders down migrations, confirms non-interactively, and cleans up", () => {
    const run = runMigrationScript({ mode: "unclustered", script: "down" });

    expect(run.args.at(-1)).toBe("down");
    expect(run.stdin).toBe("y\n");
    expect(existsSync(run.renderedMigrationsDirectory)).toBe(false);
  });

  it.each(["true", "1"] as const)(
    "drops the configured database contents without prompting when SKIP_CONFIRM=%s",
    (skipConfirm) => {
      const run = runMigrationScript({
        databaseName: "reset_database",
        mode: "unclustered",
        script: "drop",
        skipConfirm,
        ssl: true,
      });

      expect(run.args.slice(-2)).toEqual(["drop", "-f"]);
      expect(run.databaseUrl).toContain("database=reset_database");
      expect(run.databaseUrl).toContain("&secure=true&skip_verify=true");
      expect(readMigration(run, "0001_traces.up.sql")).toContain(
        "CREATE TABLE traces",
      );
    },
  );

  it("preserves drop confirmation and propagates failures", () => {
    const run = runMigrationScript({
      migrateExitCode: 23,
      mode: "unclustered",
      script: "drop",
      skipConfirm: "false",
    });

    expect(run.args.at(-1)).toBe("drop");
    expect(run.status).toBe(23);
  });

  it("rejects a single-server drop when clustering is enabled", () => {
    const root = createTemporaryDirectory("langfuse-clickhouse-drop-test-");
    const binaryDirectory = join(root, "bin");
    const capturedArgsPath = join(root, "captured-args");
    mkdirSync(binaryDirectory);
    symlinkSync(fakeMigratePath, join(binaryDirectory, "migrate"));

    const execution = spawnSync("sh", [join(scriptsDirectory, "drop.sh")], {
      cwd: root,
      env: {
        ...process.env,
        CAPTURED_ARGS_PATH: capturedArgsPath,
        CLICKHOUSE_CLUSTER_ENABLED: "true",
        PATH: `${binaryDirectory}:/usr/bin:/bin`,
      },
      encoding: "utf8",
    });

    expect(execution.status).toBe(1);
    expect(execution.stdout).toContain("CLICKHOUSE_CLUSTER_ENABLED=false");
    expect(existsSync(capturedArgsPath)).toBe(false);
  });

  it("propagates migrate failures and still cleans up", () => {
    const run = runMigrationScript({
      migrateExitCode: 23,
      mode: "clustered",
    });

    expect(run.status).toBe(23);
    expect(existsSync(run.renderedMigrationsDirectory)).toBe(false);
  });

  it("rejects hardcoded cluster clauses in canonical migrations", () => {
    const sourceDirectory = createTemporaryDirectory(
      "langfuse-clickhouse-invalid-migrations-",
    );
    const invalidSql =
      "CREATE TABLE test {CLICKHOUSE_CLUSTER_CLAUSE} () ENGINE = {CLICKHOUSE_REPLICATION_PREFIX}MergeTree; ON CLUSTER default;";
    writeFileSync(join(sourceDirectory, "0001_test.up.sql"), invalidSql);
    writeFileSync(join(sourceDirectory, "0001_test.down.sql"), invalidSql);

    const result = spawnSync(
      "node",
      [
        join(scriptsDirectory, "prepare-migrations.mjs"),
        "render",
        sourceDirectory,
        "clustered",
        "default",
      ],
      { encoding: "utf8" },
    );

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("hardcoded ON CLUSTER clause");
  });

  it("keeps every canonical migration renderable in both modes", () => {
    for (const mode of ["clustered", "unclustered"] as const) {
      const result = spawnSync(
        "node",
        [
          join(scriptsDirectory, "prepare-migrations.mjs"),
          "render",
          migrationSourceDirectory,
          mode,
          "default",
        ],
        { encoding: "utf8" },
      );

      expect(result.status, result.stderr).toBe(0);
      const renderedDirectory = result.stdout.trim();
      temporaryDirectories.push(renderedDirectory);
      const allRenderedFiles = readdirSync(renderedDirectory)
        .filter((file) => file.endsWith(".sql"))
        .sort();
      expect(allRenderedFiles.length).toBeGreaterThanOrEqual(
        historicalMigrationCount,
      );
      for (const file of allRenderedFiles) {
        const renderedSql = readFileSync(join(renderedDirectory, file), "utf8");
        expect(renderedSql, `${mode}/${file}`).not.toMatch(
          /\{CLICKHOUSE_[A-Z_]+/,
        );
      }
    }
  });

  it("enforces DDL invariants on canonical migrations from 0048 onward", () => {
    const modernMigrations = readdirSync(migrationSourceDirectory)
      .filter((file) => file.endsWith(".sql") && Number(file.slice(0, 4)) >= 48)
      .sort();

    for (const file of modernMigrations) {
      const version = Number(file.slice(0, 4));
      const sql = readFileSync(join(migrationSourceDirectory, file), "utf8");
      const sqlWithoutComments = sql
        .replace(/--[^\n]*/g, "")
        .replace(/\/\*[\s\S]*?\*\//g, "");

      expect(
        sqlWithoutComments,
        `${file}: never use CREATE OR REPLACE VIEW; use DROP VIEW IF EXISTS + CREATE VIEW or ALTER TABLE ... MODIFY QUERY`,
      ).not.toMatch(/\bCREATE\s+OR\s+REPLACE\s+(?:MATERIALIZED\s+)?VIEW\b/i);

      const statements = sqlWithoutComments
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean);

      for (const statement of statements) {
        if (
          /^(?:CREATE\s+(?:MATERIALIZED\s+)?(?:TABLE|VIEW)|ALTER\s+TABLE|DROP\s+(?:TABLE|VIEW))\b/i.test(
            statement,
          )
        ) {
          expect(
            statement,
            `${file}: cluster-aware DDL must include {CLICKHOUSE_CLUSTER_CLAUSE}`,
          ).toContain("{CLICKHOUSE_CLUSTER_CLAUSE}");
        }

        if (
          version >= 62 &&
          /^ALTER\s+TABLE\b/i.test(statement) &&
          /\b(?:ADD|DROP|MODIFY)\s+(?:COLUMN|INDEX)\b/i.test(statement)
        ) {
          expect(
            statement,
            `${file}: new column/index metadata ALTERs must include literal alter_sync = 2 (unclustered deployments can also use replicated tables)`,
          ).toMatch(/\balter_sync\s*=\s*2\b/i);
          expect(
            statement,
            `${file}: keep alter_sync = 2 literal outside {CLICKHOUSE_CLUSTERED_ONLY:...}`,
          ).not.toMatch(
            /\{CLICKHOUSE_CLUSTERED_ONLY:[^}]*\balter_sync\s*=\s*2\b[^}]*\}/i,
          );
        }
      }
    }
  });
});
