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
    `import { prisma } from "@langfuse/shared/src/db";`,
    `import { createTrace } from "@langfuse/shared/src/server";`,
    `import { compileClickhouseQuery } from "@langfuse/shared/src/server/query-ast";`,
    `import Shared, * as ns from "@langfuse/shared/src/server";`,
    `import { "queryClickhouse" as raw } from "@langfuse/shared/src/db";`,
    `const mod = await import("./other");`,
    `const mod = await import(name);`,
    `const mod = require("./other");`,
    `const mod = require(name);`,
    `const mod = require();`,
    `load("@langfuse/shared/src/server");`,
  ],
  invalid: [
    {
      code: `import { queryClickhouse } from "@langfuse/shared/src/server";`,
      errors: [{ messageId: "rawSql" }],
    },
    {
      code: `import { "queryClickhouse" as raw } from "@langfuse/shared/src/server";`,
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
      code: `const mod = await import("@langfuse/shared/src/server");`,
      errors: [{ messageId: "dynamic" }],
    },
    {
      code: `const mod = require("@langfuse/shared/src/server/queries/clickhouse-sql");`,
      errors: [{ messageId: "dynamic" }],
    },
  ],
});
