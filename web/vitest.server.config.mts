import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { mergeConfig } from "vitest/config";
import sharedConfig from "./vitest.shared.mjs";

const sharedExclude = ["**/node_modules/**", "**/.next/**", "**/dist/**"];

// The server suite spends more time importing the heavy @langfuse/shared
// module graph per test file than running tests (measured in CI: 371s
// cumulative import vs 264s tests). Files that do not touch process-global
// state therefore run with `isolate: false` (projects "server" and
// "server-unit") so each
// worker imports the graph once instead of per file. Files that mock
// modules, spy, fake timers, mutate process.env, or close shared
// connections (redis.disconnect() etc.) would leak that state into other
// files in a shared context, so they keep the default per-file isolation
// (projects "server-isolated" and "server-unit-isolated"). Classification is content-based at config
// load so new test files sort themselves into the right project.
const GLOBAL_STATE_PATTERN =
  /vi\.(mock|doMock|unmock|spyOn|useFakeTimers|setSystemTime|resetModules|stubEnv|stubGlobal|unstubAllEnvs|unstubAllGlobals)|process\.env\.[A-Z0-9_]+\s*=[^=]|process\.env\[[^\]]+\]\s*=[^=]|delete\s+process\.env|\(env as any\)\.\w+\s*=[^=]|\.(disconnect|quit|shutdown)\(|disconnectQueues|setGlobalTracerProvider/;

const allServerTestFiles = globSync(
  [
    "src/**/server/**/*.servertest.{ts,tsx}",
    ...(process.env.VITEST_SKIP_BUN_TESTS === "1"
      ? []
      : ["src/__tests__/server/unit/**/*.unit.test.ts"]),
  ],
  {
    cwd: import.meta.dirname,
    exclude: ["**/node_modules/**", "src/__e2e__/**"],
  },
);
const SHARED_SOURCE_IDENTITY_PATTERN =
  /@langfuse\/shared\/(?:in-app-agent|topics|src\/env)/;
// Derive membership from imports so new tests cannot silently miss aliases.
const sharedSourceTestFiles = allServerTestFiles.filter((file) =>
  SHARED_SOURCE_IDENTITY_PATTERN.test(
    readFileSync(join(import.meta.dirname, file), "utf8"),
  ),
);
const sharedSourceUnitTestFiles = sharedSourceTestFiles.filter((file) =>
  file.startsWith("src/__tests__/server/unit/"),
);
const sharedSourceIntegrationTestFiles = sharedSourceTestFiles.filter(
  (file) => !sharedSourceUnitTestFiles.includes(file),
);
const serverTestFiles = allServerTestFiles.filter(
  (file) =>
    !file.startsWith("src/__tests__/server/unit/") &&
    !sharedSourceIntegrationTestFiles.includes(file),
);
const touchesGlobalState = (file: string) =>
  GLOBAL_STATE_PATTERN.test(
    readFileSync(join(import.meta.dirname, file), "utf8"),
  );
const isolatedServerTestFiles = serverTestFiles.filter(touchesGlobalState);
const sharedContextServerTestFiles = serverTestFiles.filter(
  (file) => !isolatedServerTestFiles.includes(file),
);
const unitTestFiles = allServerTestFiles.filter(
  (file) =>
    file.startsWith("src/__tests__/server/unit/") &&
    !sharedSourceUnitTestFiles.includes(file),
);
const isolatedUnitTestFiles = unitTestFiles.filter(touchesGlobalState);
const sharedContextUnitTestFiles = unitTestFiles.filter(
  (file) => !isolatedUnitTestFiles.includes(file),
);

const sharedSourcePath = (path: string) =>
  join(import.meta.dirname, "../packages/shared/src", path);

// Shared's built dist is CJS, whose require() calls bypass Vitest's module
// graph. Tests that mock shared storage or mutate shared's env need
// one source module identity; applying these aliases globally makes every
// server test transform shared.
const sharedSourceResolve = {
  alias: [
    {
      find: /^@langfuse\/shared\/topics\/server$/,
      replacement: sharedSourcePath("server/topics/index.ts"),
    },
    {
      find: /^@langfuse\/shared\/topics$/,
      replacement: sharedSourcePath("topics/index.ts"),
    },
    {
      find: /^@langfuse\/shared\/in-app-agent\/server\/(.+)$/,
      replacement: sharedSourcePath("in-app-agent/server/$1"),
    },
    {
      find: /^@langfuse\/shared\/in-app-agent$/,
      replacement: sharedSourcePath("in-app-agent/index.ts"),
    },
    // The runtime source reaches the rest of shared via relative imports
    // (../../../server etc.), so shared's other entry points must resolve
    // to the same source files — otherwise tests would load a second dist
    // copy of shared (split singletons, vi.mock("@langfuse/shared/src/
    // server") missing the runtime's imports).
    {
      find: /^@langfuse\/shared\/src\/(.+)$/,
      replacement: sharedSourcePath("$1"),
    },
    {
      find: /^@langfuse\/shared\/encryption$/,
      replacement: sharedSourcePath("encryption/index.ts"),
    },
    {
      find: /^@langfuse\/shared\/dashboards$/,
      replacement: sharedSourcePath("features/dashboards/index.ts"),
    },
    {
      find: /^@langfuse\/shared\/query$/,
      replacement: sharedSourcePath("features/query/index.ts"),
    },
    {
      find: /^@langfuse\/shared\/query\/server$/,
      replacement: sharedSourcePath("features/query/server/index.ts"),
    },
    {
      find: /^@langfuse\/shared\/monitors$/,
      replacement: sharedSourcePath("features/monitors/index.ts"),
    },
    {
      find: /^@langfuse\/shared\/monitors\/server$/,
      replacement: sharedSourcePath("features/monitors/server.ts"),
    },
    {
      find: /^@langfuse\/shared$/,
      replacement: sharedSourcePath("index.ts"),
    },
  ],
  // Runtime source resolves these through shared's node_modules symlinks.
  // Dedupe keeps one module identity so mocks registered from web intercept.
  dedupe: ["@ag-ui/core", "@ag-ui/client"],
};

function serverProject(
  name: string,
  include: string[],
  options: {
    database?: boolean;
    env?: Record<string, string>;
    exclude?: string[];
    fileParallelism?: boolean;
    isolate?: boolean;
    resolve?: typeof sharedSourceResolve;
  } = {},
) {
  return {
    extends: "./vitest.shared.mts",
    ...(options.resolve ? { resolve: options.resolve } : {}),
    test: {
      name,
      include,
      exclude: [...sharedExclude, ...(options.exclude ?? [])],
      ...(options.isolate === undefined ? {} : { isolate: options.isolate }),
      ...(options.fileParallelism === undefined
        ? {}
        : { fileParallelism: options.fileParallelism }),
      ...(options.env ? { env: options.env } : {}),
      environment: "node" as const,
      setupFiles: ["./src/__tests__/after-teardown.ts"],
      ...(options.database
        ? { globalSetup: ["./src/__tests__/vitest-test-db-setup.ts"] }
        : {}),
      server: {
        deps: {
          // Server code reaches the icon barrel through shared UI config
          // (e.g. filter configs). Node loads it faster than Vite inlining.
          external: [/\/packages\/icons\/dist\//],
        },
      },
    },
  };
}

export default mergeConfig(sharedConfig, {
  test: {
    projects: [
      {
        extends: "./vitest.shared.mts",
        test: {
          name: "in-source",
          // Only collect import.meta.vitest blocks, not standalone *.test.ts files.
          include: [],
          includeSource: ["./src/**/*.{ts,tsx}"],
          exclude: [
            ...sharedExclude,
            "src/**/*.clienttest.{ts,tsx}",
            "src/**/*.servertest.{ts,tsx}",
            "src/**/*.unit.test.ts",
            "src/**/__tests__/**",
            "src/**/__e2e__/**",
          ],
          environment: "node",
        },
      },
      serverProject("server", sharedContextServerTestFiles, {
        database: true,
        isolate: false,
        // Workers are reused across files, so the per-file teardown must not
        // disconnect shared singletons (redis, ClickHouse) that later files
        // in the same worker still use. See after-teardown.ts.
        env: { VITEST_SHARED_CONTEXT: "1" },
      }),
      serverProject("server-isolated", isolatedServerTestFiles, {
        database: true,
      }),
      serverProject("server-shared-source", sharedSourceIntegrationTestFiles, {
        database: true,
        resolve: sharedSourceResolve,
      }),
      serverProject("server-unit", sharedContextUnitTestFiles, {
        isolate: false,
        env: { VITEST_SHARED_CONTEXT: "1" },
      }),
      serverProject("server-unit-isolated", isolatedUnitTestFiles),
      serverProject("server-shared-source-unit", sharedSourceUnitTestFiles, {
        resolve: sharedSourceResolve,
      }),
      {
        extends: "./vitest.shared.mts",
        test: {
          name: "e2e-server",
          include: ["src/**/*.servertest.{ts,tsx}"],
          exclude: [...sharedExclude, "src/__tests__/**"],
          environment: "node",
          setupFiles: ["./src/__tests__/after-teardown.ts"],
          globalSetup: ["./src/__tests__/vitest-test-db-setup.ts"],
        },
      },
      serverProject(
        "ai-gateway-e2e-server",
        ["src/__e2e__/ai-gateway/*.gatewaye2e.{ts,tsx}"],
        // Every suite reconfigures the same organization's connections.
        {
          isolate: true,
          fileParallelism: false,
          resolve: sharedSourceResolve,
        },
      ),
    ],
  },
});
