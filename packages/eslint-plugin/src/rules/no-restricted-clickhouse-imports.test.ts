import { RuleTester } from "@typescript-eslint/rule-tester";
import * as typescriptEslintParser from "@typescript-eslint/parser";
import rule from "./no-restricted-clickhouse-imports.js";

const ruleTester = new RuleTester({
  languageOptions: {
    parser: typescriptEslintParser,
    parserOptions: { ecmaVersion: 2022, sourceType: "module" },
  },
});

const legacy = "@langfuse/shared/src/server/queries/clickhouse-sql";
const sharedService = "/repo/packages/shared/src/server/services/example.ts";

ruleTester.run("no-restricted-clickhouse-imports", rule, {
  valid: [
    // neutral ClickHouse helpers and other shared server modules
    `import { shouldSkipScoresDedup, convertDateToClickhouseDateTime } from "@langfuse/shared/src/server";`,
    `import Shared from "@langfuse/shared/src/server";`,
    `export { createTrace } from "@langfuse/shared/src/server";`,
    `import { EVENTS_CORE_TRUNCATIONS } from "@langfuse/shared/src/server/query-ast/schema";`,
    {
      filename: sharedService,
      code: `import { convertDateToClickhouseDateTime } from "../clickhouse/client";`,
    },
    {
      filename: sharedService,
      code: `import * as traces from "../repositories/traces";`,
    },
    {
      filename: sharedService,
      code: `export * from "../repositories/traces";`,
    },
    {
      filename: sharedService,
      code: `const traces = await import("../repositories/traces");`,
    },
    {
      filename: sharedService,
      code: `const { getTraceById } = await import("../repositories/traces");`,
    },
    // the legacy builders and the executor layer import within themselves
    {
      filename:
        "/repo/packages/shared/src/server/queries/clickhouse-sql/factory.ts",
      code: `import { FilterList } from "./clickhouse-filter";`,
    },
    {
      filename: "/repo/packages/shared/src/server/repositories/clickhouse.ts",
      code: `import { clickhouseClient } from "../clickhouse/client";`,
    },
    {
      filename:
        "/repo/packages/shared/src/server/repositories/clickhouseAst.ts",
      code: `import { queryClickhouse } from "./clickhouse";`,
    },
    {
      filename: "/repo/packages/shared/src/server/index.ts",
      code: `export * from "./repositories/clickhouse";`,
    },
    // type-only bindings emit no runtime code
    `import type { FilterList } from "${legacy}";`,
    `import { type FilterList } from "${legacy}";`,
    `export type { FilterList } from "${legacy}";`,
    `export { type FilterList } from "${legacy}";`,
    `export type * from "${legacy}";`,
    `import { type queryClickhouse } from "@langfuse/shared/src/server";`,
    `export { type queryClickhouse } from "@langfuse/shared/src/server";`,
    // specifiers outside the shared server package
    `import { prisma } from "@langfuse/shared/src/db";`,
    `import { "queryClickhouse" as raw } from "@langfuse/shared/src/db";`,
    `export { prisma } from "@langfuse/shared/src/db";`,
    `import React from "react";`,
    `export const value = 1;`,
    `export * from "./other";`,
    `const mod = await import("./other");`,
    `const mod = await import(name);`,
    "const mod = await import(`./${name}`);",
    `const mod = require("./other");`,
    `const mod = require(name);`,
    `const mod = require();`,
    `load("@langfuse/shared/src/server");`,
    `const { logger } = await import("@langfuse/shared/src/server");`,
    `const { "logger": log } = require("@langfuse/shared/src/server");`,
    `import x = Foo.Bar;`,
    `import y = require("./other");`,
    `import z = require("@langfuse/shared/src/server/repositories/traces");`,
  ],
  invalid: [
    // legacy builders: every runtime form
    {
      code: `import { FilterList, type Filter, StringFilter } from "${legacy}";`,
      errors: [{ messageId: "builder" }, { messageId: "builder" }],
    },
    {
      code: `import { EVENTS_APPROX_TOTAL_COUNT_MARKER } from "${legacy}";`,
      errors: [{ messageId: "builder" }],
    },
    {
      code: `import * as legacy from "${legacy}";`,
      errors: [{ messageId: "builder" }],
    },
    {
      code: `import "${legacy}";`,
      errors: [{ messageId: "builder" }],
    },
    {
      code: `export { deriveFilters } from "${legacy}";`,
      errors: [{ messageId: "builder" }],
    },
    {
      code: `export * from "${legacy}";`,
      errors: [{ messageId: "builder" }],
    },
    {
      code: `const { FilterList } = await import("${legacy}");`,
      errors: [{ messageId: "builder" }],
    },
    {
      code: `const raw = require("${legacy}");`,
      errors: [{ messageId: "builder" }],
    },
    {
      code: "const raw = await import(`" + legacy + "`);",
      errors: [{ messageId: "builder" }],
    },
    {
      code: `import raw = require("${legacy}");`,
      errors: [{ messageId: "builder" }],
    },
    {
      filename: sharedService,
      code: `import { FilterList } from "../queries/clickhouse-sql/clickhouse-filter";`,
      errors: [{ messageId: "builder" }],
    },
    {
      filename: "/repo/packages/shared/src/server/clickhouse/client.ts",
      code: `import { FilterList } from "../queries/clickhouse-sql/clickhouse-filter";`,
      errors: [{ messageId: "builder" }],
    },
    // raw SQL entry points, by name
    {
      code: `import { queryClickhouse, logger } from "@langfuse/shared/src/server";`,
      errors: [{ messageId: "rawSql" }],
    },
    {
      code: `import { "queryClickhouse" as raw } from "@langfuse/shared/src/server";`,
      errors: [{ messageId: "rawSql" }],
    },
    {
      code: `import { ClickHouseClientManager, clickhouseClient } from "@langfuse/shared/src/server/clickhouse";`,
      errors: [{ messageId: "rawSql" }, { messageId: "rawSql" }],
    },
    {
      code: `export { commandClickhouse } from "@langfuse/shared/src/server";`,
      errors: [{ messageId: "rawSql" }],
    },
    {
      filename: sharedService,
      code: `import { queryClickhouse } from "../repositories/clickhouse";`,
      errors: [{ messageId: "rawSql" }],
    },
    {
      filename: sharedService,
      code: `import { queryClickhouse } from "../repositories/reexporting-module";`,
      errors: [{ messageId: "rawSql" }],
    },
    {
      filename:
        "/repo/packages/shared/src/server/queries/clickhouse-sql/factory.ts",
      code: `import { queryClickhouse } from "../../repositories/clickhouse";`,
      errors: [{ messageId: "rawSql" }],
    },
    // forms that hide which executor-layer names are used
    {
      code: `import * as server from "@langfuse/shared/src/server";`,
      errors: [{ messageId: "namespace" }],
    },
    {
      code: `import raw = require("@langfuse/shared/src/server");`,
      errors: [{ messageId: "namespace" }],
    },
    {
      code: `export * from "@langfuse/shared/src/server/clickhouse";`,
      errors: [{ messageId: "reexport" }],
    },
    {
      code: `const mod = await import("@langfuse/shared/src/server");`,
      errors: [{ messageId: "dynamic" }],
    },
    {
      code: `foo(require("@langfuse/shared/src/server"));`,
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
      code: `const { 0: raw } = await import("@langfuse/shared/src/server");`,
      errors: [{ messageId: "dynamic" }],
    },
    {
      code: `const { "queryClickhouse": raw } = await import("@langfuse/shared/src/server");`,
      errors: [{ messageId: "dynamic" }],
    },
    {
      code: "const { queryClickhouse } = require(`@langfuse/shared/src/server`);",
      errors: [{ messageId: "dynamic" }],
    },
    {
      filename: sharedService,
      code: `const { queryClickhouse } = await import("../repositories/clickhouse");`,
      errors: [{ messageId: "dynamic" }],
    },
  ],
});
