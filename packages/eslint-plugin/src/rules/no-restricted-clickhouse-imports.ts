import path from "node:path";

import { type TSESTree } from "@typescript-eslint/utils";

import { createRule } from "../util.js";

/** repo-relative paths of the shared package, after resolving every specifier to a file path */
const barrelPath = /^packages\/shared\/src\/server(\/index)?$/;

const builderPath =
  /^packages\/shared\/src\/server\/queries\/clickhouse-sql(\/|$)/;

const clickhousePath = /^packages\/shared\/src\/server\/clickhouse(\/|$)/;

/** identifier-quoting helpers run no query, so their subpath is allowed */
const clickhouseIdentifiersPath =
  /^packages\/shared\/src\/server\/clickhouse\/clickhouseIdentifiers$/;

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
        "Raw ClickHouse SQL is not allowed in new code. Read through an existing repository function. Query-AST output runs through the shared executor, which needs an approved disable.",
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
    /** reportLayerImport flags every runtime name of a ClickHouse layer import, so a name added to a whitelisted line is caught too */
    const reportLayerImport = (
      node: TSESTree.ImportDeclaration | TSESTree.ExportNamedDeclaration,
      kind: "rawSql" | "builder",
    ) => {
      if (node.specifiers.length === 0) {
        context.report({ node, messageId: kind });
        return;
      }
      for (const specifier of node.specifiers) {
        if (isTypeOnly(specifier)) continue;
        context.report({ node: specifier, messageId: kind });
      }
    };
    return {
      ImportDeclaration(node) {
        if (node.importKind === "type") return;
        const kind = moduleKind(String(node.source.value), context.filename);
        if (kind === undefined) return;
        if (kind === "rawSql" || kind === "builder") {
          reportLayerImport(node, kind);
          return;
        }
        for (const specifier of node.specifiers) {
          if (specifier.type === "ImportNamespaceSpecifier") {
            if (kind === "barrel") {
              context.report({ node: specifier, messageId: "namespace" });
            }
          } else if (specifier.type === "ImportSpecifier") {
            if (isTypeOnly(specifier)) continue;
            const reason = nameReason(nameOf(specifier.imported));
            if (reason) context.report({ node: specifier, messageId: reason });
          }
        }
      },
      ExportNamedDeclaration(node) {
        if (node.source === null || node.source === undefined) return;
        if (node.exportKind === "type") return;
        const kind = moduleKind(String(node.source.value), context.filename);
        if (kind === undefined) return;
        if (kind === "rawSql" || kind === "builder") {
          reportLayerImport(node, kind);
          return;
        }
        for (const specifier of node.specifiers) {
          if (isTypeOnly(specifier)) continue;
          const reason = nameReason(nameOf(specifier.local));
          if (reason) context.report({ node: specifier, messageId: reason });
        }
      },
      ExportAllDeclaration(node) {
        const kind = moduleKind(String(node.source.value), context.filename);
        if (kind === undefined || kind === "named") return;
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
        const kind = moduleKind(
          String(reference.expression.value),
          context.filename,
        );
        if (kind === undefined || kind === "named") return;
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

/** named: a shared server module that is neither the barrel nor the layer; only its named imports and destructured loads are checked */
type ModuleKind = "barrel" | "named" | "rawSql" | "builder";

/** moduleKind classifies a module specifier from the file that imports it, or returns undefined when the rule does not apply */
function moduleKind(source: string, filename: string): ModuleKind | undefined {
  const target = targetPath(source, filename);
  if (target === undefined) return undefined;
  if (clickhouseIdentifiersPath.test(target)) return undefined;
  const importer = sharedPath(filename);
  if (builderPath.test(target)) {
    return importer?.startsWith(
      "packages/shared/src/server/queries/clickhouse-sql/",
    )
      ? undefined
      : "builder";
  }
  if (clickhousePath.test(target)) {
    return importer?.startsWith("packages/shared/src/server/clickhouse/")
      ? undefined
      : "rawSql";
  }
  if (barrelPath.test(target)) return "barrel";
  if (target.startsWith("packages/shared/src/server/")) return "named";
  return undefined;
}

/** targetPath resolves a specifier to a repo-relative path, or undefined for specifiers outside the shared package */
function targetPath(source: string, filename: string): string | undefined {
  if (source.startsWith("@langfuse/shared/")) {
    return `packages/shared/${source.slice("@langfuse/shared/".length)}`;
  }
  if (source.startsWith(".")) {
    return sharedPath(path.resolve(path.dirname(filename), source));
  }
  return undefined;
}

/** sharedPath returns the repo-relative path from `packages/shared/` onward, or undefined outside that package */
function sharedPath(file: string): string | undefined {
  const index = file.indexOf("/packages/shared/");
  return index < 0 ? undefined : file.slice(index + 1);
}

/** nameReason reports why a name exported by the barrel is restricted, or undefined when it is allowed */
function nameReason(name: string): "rawSql" | "builder" | undefined {
  if (rawSqlNames.has(name)) return "rawSql";
  if (legacyBuilderNames.has(name)) return "builder";
  return undefined;
}

/** isTypeOnly reports whether a specifier, inline or on its statement, binds only a type and so emits no runtime code */
function isTypeOnly(
  specifier: TSESTree.ImportClause | TSESTree.ExportSpecifier,
): boolean {
  if (specifier.type === "ImportSpecifier") {
    return specifier.importKind === "type";
  }
  return (
    specifier.type === "ExportSpecifier" && specifier.exportKind === "type"
  );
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
    return String(node.quasis[0].value.cooked);
  }
  return undefined;
}

/** checkDynamic reports a dynamic or CommonJS load of a restricted module unless it only destructures allowed barrel names */
function checkDynamic(
  context: {
    filename: string;
    report: (descriptor: { node: TSESTree.Node; messageId: Reason }) => void;
  },
  node: TSESTree.Node,
  source: string,
): void {
  const kind = moduleKind(source, context.filename);
  if (kind === undefined) return;
  if (kind === "rawSql" || kind === "builder") {
    context.report({ node, messageId: "dynamic" });
    return;
  }
  const bindings = destructuredBindings(node);
  if (kind === "named" && bindings === undefined) return;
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
