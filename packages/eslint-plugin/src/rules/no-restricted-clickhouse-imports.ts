import { type TSESTree } from "@typescript-eslint/utils";

import { createRule } from "../util.js";

const barrel = "@langfuse/shared/src/server";

const builderModule =
  /^@langfuse\/shared\/src\/server\/queries\/clickhouse-sql(\/|$)/;

const clickhouseModule = /^@langfuse\/shared\/src\/server\/clickhouse(\/|$)/;

/** identifier-quoting helpers run no query, so their subpath is allowed */
const clickhouseIdentifiersModule =
  /^@langfuse\/shared\/src\/server\/clickhouse\/clickhouseIdentifiers$/;

const rawSqlNames = new Set([
  "queryClickhouse",
  "queryClickhouseStream",
  "queryClickhouseStreamRawText",
  "queryClickhouseExecRaw",
  "queryClickhouseWithProgress",
  "commandClickhouse",
  "clickhouseClient",
  "ClickHouseClientManager",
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
  "buildEventsFullTableSplitQuery",
  "buildEventsStreamQuery",
  "buildEventsBlobExportStreamQuery",
  "buildEventsObservationRowSelection",
  "buildEventsFilterOptionColumnQuery",
  "buildEventsFilterOptionsForColumnsQuery",
  "buildEventsExactFilterOptionsForColumnsQuery",
  "buildEventsMetadataValuesQuery",
  "eventsScoresAggregation",
  "eventsSessionsAggregation",
  "eventsSessionScoresAggregation",
  "eventsTraceMetadata",
  "eventsTracesAggregation",
  "eventsTracesScoresAggregation",
  "scoreBooleansAggregation",
  "eventSearchCondition",
  "groupEventsObservationFilters",
  "toLevelAgnosticScoreFilter",
  "deriveFilters",
  "convertApiProvidedFilterToClickhouseFilter",
]);

/** rule flags new uses of the legacy ClickHouse query builders and raw ClickHouse SQL entry points */
const rule = createRule<[], Reason>({
  name: "no-restricted-clickhouse-imports",
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow imports of the legacy ClickHouse query builders and raw ClickHouse SQL entry points.",
    },
    messages: {
      rawSql:
        "Raw ClickHouse SQL is not allowed in new code. Read through the query AST or an existing repository function.",
      builder:
        "The legacy ClickHouse query builders are not allowed in new code. Use the query AST instead.",
      dynamic:
        "Dynamic imports of the ClickHouse query layer bypass the static import rule. Import statically, or read through the query AST.",
      namespace:
        "Import the ClickHouse names you need by name, so the restricted names can be checked.",
      reexport:
        "Re-exporting the ClickHouse query layer bypasses the static import rule. Import the names you need instead.",
    },
    schema: [],
  },
  defaultOptions: [],
  create(context) {
    return {
      ImportDeclaration(node) {
        const kind = moduleKind(String(node.source.value));
        if (kind === undefined) return;
        if (kind !== "barrel") {
          context.report({ node, messageId: kind });
          return;
        }
        for (const specifier of node.specifiers) {
          if (specifier.type === "ImportNamespaceSpecifier") {
            context.report({ node: specifier, messageId: "namespace" });
          } else if (specifier.type === "ImportSpecifier") {
            const reason = nameReason(nameOf(specifier.imported));
            if (reason) context.report({ node: specifier, messageId: reason });
          }
        }
      },
      ExportNamedDeclaration(node) {
        if (node.source === null || node.source === undefined) return;
        const kind = moduleKind(String(node.source.value));
        if (kind === undefined) return;
        if (kind !== "barrel") {
          context.report({ node, messageId: kind });
          return;
        }
        for (const specifier of node.specifiers) {
          const reason = nameReason(nameOf(specifier.local));
          if (reason) context.report({ node: specifier, messageId: reason });
        }
      },
      ExportAllDeclaration(node) {
        if (moduleKind(String(node.source.value)) === undefined) return;
        context.report({ node, messageId: "reexport" });
      },
      ImportExpression(node) {
        const source = staticSource(node.source);
        if (source !== undefined) checkDynamic(context, node, source);
      },
      CallExpression(node) {
        const [argument] = node.arguments;
        if (
          node.callee.type === "Identifier" &&
          node.callee.name === "require"
        ) {
          const source = staticSource(argument);
          if (source !== undefined) checkDynamic(context, node, source);
        }
      },
      TSImportEqualsDeclaration(node) {
        const reference = node.moduleReference;
        if (
          reference.type !== "TSExternalModuleReference" ||
          !isStringLiteral(reference.expression)
        ) {
          return;
        }
        const kind = moduleKind(String(reference.expression.value));
        if (kind === undefined) return;
        context.report({
          node,
          messageId: kind === "barrel" ? "namespace" : kind,
        });
      },
    };
  },
});

export default rule;

type Reason = "rawSql" | "builder" | "dynamic" | "namespace" | "reexport";

type ModuleKind = "barrel" | "rawSql" | "builder";

/** moduleKind classifies a module specifier, or returns undefined when the rule does not apply to it */
function moduleKind(source: string): ModuleKind | undefined {
  if (builderModule.test(source)) return "builder";
  if (clickhouseIdentifiersModule.test(source)) return undefined;
  if (clickhouseModule.test(source)) return "rawSql";
  if (source === barrel) return "barrel";
  return undefined;
}

/** nameReason reports why a name exported by the barrel is restricted, or undefined when it is allowed */
function nameReason(name: string): "rawSql" | "builder" | undefined {
  if (rawSqlNames.has(name)) return "rawSql";
  if (legacyBuilderNames.has(name)) return "builder";
  return undefined;
}

/** nameOf reads the exported name of an identifier or a string-literal name, e.g. `a` in `{ a as b }` */
function nameOf(node: TSESTree.Identifier | TSESTree.StringLiteral): string {
  return node.type === "Identifier" ? node.name : String(node.value);
}

/** isStringLiteral reports whether a node is a string literal, the only form the rule can resolve */
function isStringLiteral(
  node: TSESTree.Node | null | undefined,
): node is TSESTree.StringLiteral {
  return node?.type === "Literal" && typeof node.value === "string";
}

/** staticSource returns the module path of a string literal or a template literal without substitutions */
function staticSource(
  node: TSESTree.Node | null | undefined,
): string | undefined {
  if (isStringLiteral(node)) return String(node.value);
  if (node?.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? undefined;
  }
  return undefined;
}

/** checkDynamic reports a dynamic or CommonJS load of a restricted module unless it only destructures allowed barrel names */
function checkDynamic(
  context: {
    report: (descriptor: { node: TSESTree.Node; messageId: Reason }) => void;
  },
  node: TSESTree.Node,
  source: string,
): void {
  const kind = moduleKind(source);
  if (kind === undefined) return;
  if (kind !== "barrel") {
    context.report({ node, messageId: "dynamic" });
    return;
  }
  const bindings = destructuredBindings(node);
  if (bindings === undefined || bindings.some((name) => nameReason(name))) {
    context.report({ node, messageId: "dynamic" });
  }
}

/** destructuredBindings lists the names a load destructures, e.g. `{ a, b }` from `const { a, b } = await import(...)`, or undefined when it does not destructure */
function destructuredBindings(node: TSESTree.Node): string[] | undefined {
  let parent = node.parent;
  if (parent?.type === "AwaitExpression") parent = parent.parent;
  if (parent?.type !== "VariableDeclarator") return undefined;
  if (parent.id.type !== "ObjectPattern") return undefined;

  const names: string[] = [];
  for (const property of parent.id.properties) {
    if (property.type !== "Property" || property.computed) return undefined;
    if (property.key.type !== "Identifier") return undefined;
    names.push(property.key.name);
  }
  return names;
}
