import { RuleTester } from "@typescript-eslint/rule-tester";
import * as typescriptEslintParser from "@typescript-eslint/parser";
import rule from "./no-restricted-clickhouse-imports.js";

const ruleTester = new RuleTester({
  languageOptions: {
    parser: typescriptEslintParser,
    parserOptions: { ecmaVersion: 2022, sourceType: "module" },
  },
});

ruleTester.run("no-restricted-clickhouse-imports", rule, {
  valid: [
    {
      filename: "/repo/packages/shared/src/server/services/example.ts",
      code: `const traces = await import("../repositories/traces");`,
    },
    {
      filename: "/repo/packages/shared/src/server/services/example.ts",
      code: `export * from "../repositories/traces";`,
    },
    {
      filename: "/repo/packages/shared/src/server/services/example.ts",
      code: `import * as traces from "../repositories/traces";`,
    },
    {
      filename: "/repo/packages/shared/src/server/clickhouse/client.ts",
      code: `import { queryClickhouse } from "./other";`,
    },
    {
      filename:
        "/repo/packages/shared/src/server/queries/clickhouse-sql/builder.ts",
      code: `import { FilterList } from "./filter";`,
    },
    {
      filename: "/repo/packages/shared/src/server/services/example.ts",
      code: `import { ClickHouseClientManager } from "../clickhouse/clickhouseIdentifiers";`,
    },
    `import { prisma } from "@langfuse/shared/src/db";`,
    {
      filename: "/repo/packages/shared/src/server/services/example.ts",
      code: `import type { clickhouseClient } from "../clickhouse/client";`,
    },
    `export type { clickhouseClient } from "@langfuse/shared/src/server/clickhouse/client";`,
    `export { type clickhouseClient } from "@langfuse/shared/src/server/clickhouse/client";`,
    `import { type queryClickhouse } from "@langfuse/shared/src/server";`,
    `export { type queryClickhouse } from "@langfuse/shared/src/server";`,
    {
      filename: "/repo/packages/shared/src/server/services/example.ts",
      code: `import { type clickhouseClient } from "../clickhouse/client";`,
    },
    `import { createTrace } from "@langfuse/shared/src/server";`,
    `import { EVENTS_CORE_TRUNCATIONS } from "@langfuse/shared/src/server/query-ast/schema";`,
    `import Shared from "@langfuse/shared/src/server";`,
    `import React from "react";`,
    `import { "queryClickhouse" as raw } from "@langfuse/shared/src/db";`,
    `export const value = 1;`,
    `export { createTrace } from "@langfuse/shared/src/server";`,
    `export { prisma } from "@langfuse/shared/src/db";`,
    `const { logger } = await import("@langfuse/shared/src/server");`,
    `const { logger } = require("@langfuse/shared/src/server");`,
    `const mod = await import("./other");`,
    `const mod = await import(name);`,
    "const mod = await import(`./${name}`);",
    `const mod = require("./other");`,
    `const mod = require(name);`,
    `const mod = require();`,
    `load("@langfuse/shared/src/server");`,
    `export * from "./other";`,
    `import { quoteClickhouseIdentifier } from "@langfuse/shared/src/server/clickhouse/clickhouseIdentifiers";`,
    `import x = Foo.Bar;`,
    `import y = require("./other");`,
  ],
  invalid: [
    {
      filename: "/repo/packages/shared/src/server/services/example.ts",
      code: `const { queryClickhouse } = await import("../repositories/clickhouse");`,
      errors: [{ messageId: "dynamic" }],
    },
    {
      filename: "/repo/packages/shared/src/server/services/example.ts",
      code: `import { queryClickhouse } from "../repositories/clickhouse";`,
      errors: [{ messageId: "rawSql" }],
    },
    {
      filename: "/repo/packages/shared/src/server/services/example.ts",
      code: `import { deriveFilters } from "../queries/public-api-filter-builder";`,
      errors: [{ messageId: "builder" }],
    },
    {
      filename: "/repo/packages/shared/src/server/repositories/example.ts",
      code: `import { clickhouseClient } from "../clickhouse/client";`,
      errors: [{ messageId: "rawSql" }],
    },
    {
      filename: "/repo/packages/shared/src/server/services/example.ts",
      code: `import "../clickhouse/client";`,
      errors: [{ messageId: "rawSql" }],
    },
    {
      filename: "/repo/packages/shared/src/server/services/example.ts",
      code: `import { clickhouseClient, queryClickhouse } from "../clickhouse/client";`,
      errors: [{ messageId: "rawSql" }, { messageId: "rawSql" }],
    },
    {
      code: `import { queryClickhouse } from "@langfuse/shared/src/server";`,
      errors: [{ messageId: "rawSql" }],
    },
    {
      code: `import { "queryClickhouse" as raw } from "@langfuse/shared/src/server";`,
      errors: [{ messageId: "rawSql" }],
    },
    {
      code: `import { clickhouseClient } from "@langfuse/shared/src/server";`,
      errors: [{ messageId: "rawSql" }],
    },
    {
      code: `import { FilterList } from "@langfuse/shared/src/server";`,
      errors: [{ messageId: "builder" }],
    },
    {
      code: `import { FilterList } from "@langfuse/shared/src/server/queries/clickhouse-sql/clickhouse-filter";`,
      errors: [{ messageId: "builder" }],
    },
    {
      code: `import { clickhouseClient } from "@langfuse/shared/src/server/clickhouse/client";`,
      errors: [{ messageId: "rawSql" }],
    },
    {
      code: `import { buildEventsStreamQuery } from "@langfuse/shared/src/server";`,
      errors: [{ messageId: "builder" }],
    },
    {
      code: `import { ClickHouseClientManager, deriveFilters } from "@langfuse/shared/src/server";`,
      errors: [{ messageId: "rawSql" }, { messageId: "builder" }],
    },
    {
      code: `import * as server from "@langfuse/shared/src/server";`,
      errors: [{ messageId: "namespace" }],
    },
    {
      code: `export { queryClickhouse } from "@langfuse/shared/src/server";`,
      errors: [{ messageId: "rawSql" }],
    },
    {
      code: `export { FilterList } from "@langfuse/shared/src/server";`,
      errors: [{ messageId: "builder" }],
    },
    {
      code: `export { clickhouseClient } from "@langfuse/shared/src/server/clickhouse";`,
      errors: [{ messageId: "rawSql" }],
    },
    {
      code: `export * from "@langfuse/shared/src/server";`,
      errors: [{ messageId: "reexport" }],
    },
    {
      code: `export * from "@langfuse/shared/src/server/queries/clickhouse-sql";`,
      errors: [{ messageId: "reexport" }],
    },
    {
      code: `foo(await import("@langfuse/shared/src/server"));`,
      errors: [{ messageId: "dynamic" }],
    },
    {
      code: `const mod = await import("@langfuse/shared/src/server");`,
      errors: [{ messageId: "dynamic" }],
    },
    {
      code: `const { queryClickhouse } = await import("@langfuse/shared/src/server");`,
      errors: [{ messageId: "dynamic" }],
    },
    {
      code: `const { ...rest } = await import("@langfuse/shared/src/server");`,
      errors: [{ messageId: "dynamic" }],
    },
    {
      code: `const { ["queryClickhouse"]: raw } = await import("@langfuse/shared/src/server");`,
      errors: [{ messageId: "dynamic" }],
    },
    {
      code: `const { "queryClickhouse": raw } = await import("@langfuse/shared/src/server");`,
      errors: [{ messageId: "dynamic" }],
    },
    {
      code: `const { queryClickhouse } = require("@langfuse/shared/src/server");`,
      errors: [{ messageId: "dynamic" }],
    },
    {
      code: `const raw = require("@langfuse/shared/src/server/queries/clickhouse-sql");`,
      errors: [{ messageId: "dynamic" }],
    },
    {
      code: "const { queryClickhouse } = await import(`@langfuse/shared/src/server`);",
      errors: [{ messageId: "dynamic" }],
    },
    {
      code: `const raw = await import("@langfuse/shared/src/server/clickhouse");`,
      errors: [{ messageId: "dynamic" }],
    },
    {
      code: `import raw = require("@langfuse/shared/src/server");`,
      errors: [{ messageId: "namespace" }],
    },
    {
      code: `import raw = require("@langfuse/shared/src/server/clickhouse");`,
      errors: [{ messageId: "rawSql" }],
    },
  ],
});
