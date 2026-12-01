import { type TSESTree } from "@typescript-eslint/utils";

import { createRule } from "../util.js";

const barrel = "@langfuse/shared/src/server";

const builderModule =
  /^@langfuse\/shared\/src\/server\/queries\/clickhouse-sql(\/|$)/;

const rawSqlNames = new Set([
  "queryClickhouse",
  "queryClickhouseStream",
  "queryClickhouseStreamRawText",
  "queryClickhouseExecRaw",
  "queryClickhouseWithProgress",
  "commandClickhouse",
]);

const legacyBuilderNames = new Set([
  "FilterList",
  "StringFilter",
  "DateTimeFilter",
  "StringOptionsFilter",
  "CategoryOptionsFilter",
  "NumberFilter",
  "ArrayOptionsFilter",
  "BooleanFilter",
  "NumberObjectFilter",
  "StringObjectFilter",
  "NullFilter",
  "createFilterFromFilterState",
  "orderByToClickhouseSql",
  "orderByToEntries",
  "clickhouseSearchCondition",
  "CTEQueryBuilder",
  "EventsAggQueryBuilder",
  "EventsAggregationQueryBuilder",
  "EventsSessionAggregationQueryBuilder",
  "EventsQueryBuilder",
  "ExperimentsAggregationQueryBuilder",
  "SplitQueryBuilder",
]);

const rawSqlMessage =
  "Raw ClickHouse SQL is not allowed in new code. Read through the query AST (compileClickhouseQuery) or an existing repository function.";

const builderMessage =
  "The legacy ClickHouse query builders are not allowed in new code. Use the query AST (compileClickhouseQuery) instead.";

const dynamicMessage =
  "Dynamic imports of the ClickHouse query layer bypass the static import rule. Import statically, or read through the query AST.";

/** rule flags new uses of the legacy ClickHouse query builders and raw ClickHouse SQL entry points */
const rule = createRule<[], "rawSql" | "builder" | "dynamic">({
  name: "no-restricted-clickhouse-imports",
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow imports of the legacy ClickHouse query builders and raw ClickHouse SQL entry points.",
    },
    messages: {
      rawSql: rawSqlMessage,
      builder: builderMessage,
      dynamic: dynamicMessage,
    },
    schema: [],
  },
  defaultOptions: [],
  create(context) {
    return {
      ImportDeclaration(node) {
        const source = String(node.source.value);

        if (builderModule.test(source)) {
          context.report({ node, messageId: "builder" });
          return;
        }
        if (source !== barrel) return;

        for (const specifier of node.specifiers) {
          if (specifier.type !== "ImportSpecifier") continue;
          const name = importedName(specifier);
          if (rawSqlNames.has(name)) {
            context.report({ node: specifier, messageId: "rawSql" });
          } else if (legacyBuilderNames.has(name)) {
            context.report({ node: specifier, messageId: "builder" });
          }
        }
      },
      ImportExpression(node) {
        if (isRestrictedModule(node.source)) {
          context.report({ node, messageId: "dynamic" });
        }
      },
      CallExpression(node) {
        if (
          node.callee.type === "Identifier" &&
          node.callee.name === "require" &&
          node.arguments.length > 0 &&
          isRestrictedModule(node.arguments[0])
        ) {
          context.report({ node, messageId: "dynamic" });
        }
      },
    };
  },
});

export default rule;

/** importedName reads the exported name of a named import, e.g. `a` in `import { a as b }` */
function importedName(specifier: TSESTree.ImportSpecifier): string {
  return specifier.imported.type === "Identifier"
    ? specifier.imported.name
    : String(specifier.imported.value);
}

/** isRestrictedModule reports whether an expression is a string literal naming the barrel or the builder subpath */
function isRestrictedModule(node: TSESTree.Node | undefined): boolean {
  if (node?.type !== "Literal" || typeof node.value !== "string") return false;
  return node.value === barrel || builderModule.test(node.value);
}
