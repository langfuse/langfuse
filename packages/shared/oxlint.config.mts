import baseConfig from "@repo/oxlint-config";
import type { OxlintConfig } from "oxlint";

const nextAuthValueImport = {
  regex: "^next-auth(/|$)",
  allowTypeImports: true,
  message:
    "next-auth is a devDependency of @langfuse/shared, so `pnpm deploy --prod` leaves it out of the worker image. Use `import type`; a value import crashes the worker at startup.",
};

const passHarnessImport = {
  regex: "(^|/)passHarness(\\.[cm]?[jt]s)?$",
  message:
    "passHarness is test-only: it skips compiler passes and stamps the tree as tenancy-scoped, so SQL rendered through it can read other projects' rows.",
};

const sharedDependencyDirectionImports = [
  {
    regex: "^(@langfuse/ee|web|worker)(/|$)",
    message:
      "@langfuse/shared must not depend on web, worker, or @langfuse/ee.",
  },
  {
    regex: "^(\\.\\./)+(web|worker)/",
    message:
      "@langfuse/shared must not import from web or worker via relative paths.",
  },
];

const clientSafeSubpathRestrictions = [
  {
    regex:
      "^@langfuse/shared/(src/(server|db)|rbac/server|topics/server|in-app-agent/(persistence|runLifecycle|tunables|eventCompaction|mcpPolicy|toolResults|toolErrors|systemPrompt|modelProvider))(/|$)",
    allowTypeImports: true,
    message:
      "Client-safe shared subpaths must not runtime-import server or db modules.",
  },
  {
    regex: "^(\\.\\.?/)+(server|db|roleAssignmentService)(/|$)",
    allowTypeImports: true,
    message:
      "Client-safe shared subpaths must not runtime-import server or db modules.",
  },
  {
    regex: "^(@prisma/client|ioredis|@clickhouse/client)(/|$)",
    allowTypeImports: true,
    message:
      "Client-safe shared subpaths must not runtime-import server database or Redis clients.",
  },
];

const config: OxlintConfig = {
  ...baseConfig,
  overrides: [
    ...baseConfig.overrides,
    {
      // Public index entrypoints declared in this package's exports map.
      files: [
        "src/index.ts",
        "src/server/index.ts",
        "src/server/clickhouse/index.ts",
        "src/server/instrumentation/bootstrap/index.ts",
        "src/utils/chatml/index.ts",
        "src/utils/normalized-io/index.ts",
        "src/encryption/index.ts",
        "src/server/ee/ingestionMasking/index.ts",
        "src/server/ee/fips/index.ts",
        "src/server/ee/licenseCheck/index.ts",
        "src/server/ee/clickhouseBilling/index.ts",
        "src/features/query/index.ts",
        "src/features/rbac/index.ts",
        "src/features/memberships/index.ts",
        "src/features/query/server/index.ts",
        "src/features/monitors/index.ts",
        "src/features/pagerduty/index.ts",
        "src/in-app-agent/index.ts",
        "src/topics/index.ts",
        "src/server/topics/index.ts",
        "src/server/queries/clickhouse-sql/index.ts",
      ],
      rules: { "@repo/no-internal-barrel-files": "off" },
    },
    {
      files: ["**/*"],
      rules: {
        // The native rule (unlike the eslint-js port web uses) also checks
        // dynamic imports and supports allowTypeImports.
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              nextAuthValueImport,
              ...sharedDependencyDirectionImports,
              passHarnessImport,
            ],
          },
        ],
      },
    },
    {
      files: ["**/*.test.ts"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              nextAuthValueImport,
              ...sharedDependencyDirectionImports,
            ],
          },
        ],
      },
    },
    {
      files: [
        "src/query-ast/**/*.{ts,tsx}",
        "src/in-app-agent/**/*.{ts,tsx}",
        "src/features/dashboards/**/*.{ts,tsx}",
        "src/topics/**/*.{ts,tsx}",
        "src/utils/normalized-io/**/*.{ts,tsx}",
        "src/features/rbac/**/*.{ts,tsx}",
      ],
      excludeFiles: [
        "src/in-app-agent/server/**",
        "src/features/rbac/server.ts",
        "src/features/rbac/roleAssignmentService.ts",
        "**/*.test.{ts,tsx}",
        "**/__tests__/**",
      ],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              nextAuthValueImport,
              ...sharedDependencyDirectionImports,
              passHarnessImport,
              ...clientSafeSubpathRestrictions,
            ],
          },
        ],
      },
    },
    {
      files: ["src/server/instrumentation/bootstrap/**/*.{ts,tsx}"],
      excludeFiles: ["**/*.test.{ts,tsx}", "**/__tests__/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              nextAuthValueImport,
              ...sharedDependencyDirectionImports,
              passHarnessImport,
              {
                regex:
                  "^(\\.\\./\\.\\.(/index)?|@langfuse/shared/src/server(/index)?)$",
                message:
                  "Instrumentation bootstrap modules run before sdk.start() and must not import the server barrel.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["scripts/seeder/scenarios/**/*.{ts,tsx}"],
      excludeFiles: ["**/*.test.{ts,tsx}"],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/no-math-random": "error",
      },
    },
    {
      // Flags new uses of the legacy ClickHouse builders and raw SQL entry points.
      files: ["src/**/*.{ts,tsx}"],
      excludeFiles: [
        "**/*.{test,spec,clienttest,servertest,stories,story}.{ts,tsx}",
        "**/{__tests__,__mocks__,tests,test,__stories__,stories}/**",
      ],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/no-restricted-clickhouse-imports": "error",
      },
    },
  ],
};

export default config;
