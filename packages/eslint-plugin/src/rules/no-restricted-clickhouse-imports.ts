import path from "node:path";

import { type TSESTree } from "@typescript-eslint/utils";

import { createRule } from "../util.js";

/** repo-relative paths of the shared package, without file extension */
const legacyBuilderPath =
  /^packages\/shared\/src\/server\/queries\/clickhouse-sql(\/|$)/;

/** modules that define or re-export the ClickHouse executors, i.e. the executor layer; `repositories/clickhouseAst` wraps the raw executor for query-AST output */
const rawSqlModulePath =
  /^packages\/shared\/src\/server(\/index|\/clickhouse(\/index|\/client)?|\/repositories\/clickhouse(Ast)?)?$/;

const sharedServerPath = /^packages\/shared\/src\/server(\/|$)/;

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

type Reason = "rawSql" | "builder" | "dynamic" | "namespace" | "reexport";

/**
 * legacy: the legacy query builders, banned whole.
 * rawSql: a module exporting the raw SQL entry points; its names are checked, and imports that hide names are flagged.
 * named: any other shared server module; only its named imports are checked.
 */
type ModuleKind = "legacy" | "rawSql" | "named";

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
        "Raw ClickHouse SQL is not allowed in new code. Read through an existing repository function, or build the read with the query AST and run it with `queryClickhouseAst`.",
      builder:
        "The legacy ClickHouse query builders are not allowed in new code. Use the query AST instead.",
      dynamic:
        "Dynamic imports of the ClickHouse executor layer bypass the static import rule. Import the names you need statically.",
      namespace:
        "Import the ClickHouse names you need by name, so the raw SQL entry points can be checked.",
      reexport:
        "Re-exporting the ClickHouse executor layer bypasses the static import rule. Import the names you need instead.",
    },
    schema: [],
  },
  defaultOptions: [],
  create(context) {
    const kindOf = (source: string) => moduleKind(source, context.filename);
    const report = (node: TSESTree.Node, messageId: Reason) =>
      context.report({ node, messageId });

    /** checkSpecifiers flags each runtime binding: every one from the legacy builders, raw SQL names from elsewhere */
    const checkSpecifiers = (
      node: TSESTree.ImportDeclaration | TSESTree.ExportNamedDeclaration,
      kind: ModuleKind,
    ) => {
      if (kind === "legacy" && node.specifiers.length === 0) {
        report(node, "builder");
        return;
      }
      for (const specifier of node.specifiers) {
        if (isTypeOnly(specifier)) continue;
        if (kind === "legacy") {
          report(specifier, "builder");
        } else if (specifier.type === "ImportNamespaceSpecifier") {
          if (kind === "rawSql") report(specifier, "namespace");
        } else if (specifier.type !== "ImportDefaultSpecifier") {
          const name =
            specifier.type === "ImportSpecifier"
              ? specifier.imported
              : specifier.local;
          if (rawSqlNames.has(nameOf(name))) report(specifier, "rawSql");
        }
      }
    };

    return {
      ImportDeclaration(node) {
        if (node.importKind === "type") return;
        const kind = kindOf(String(node.source.value));
        if (kind !== undefined) checkSpecifiers(node, kind);
      },
      ExportNamedDeclaration(node) {
        if (!node.source || node.exportKind === "type") return;
        const kind = kindOf(String(node.source.value));
        if (kind !== undefined) checkSpecifiers(node, kind);
      },
      ExportAllDeclaration(node) {
        if (node.exportKind === "type") return;
        const kind = kindOf(String(node.source.value));
        if (kind === "legacy") report(node, "builder");
        if (kind === "rawSql") report(node, "reexport");
      },
      ImportExpression(node) {
        const source = staticSource(node.source);
        if (source !== undefined) checkDynamic(node, source);
      },
      CallExpression(node) {
        if (node.callee.type !== "Identifier" || node.callee.name !== "require")
          return;
        const source = staticSource(node.arguments[0]);
        if (source !== undefined) checkDynamic(node, source);
      },
      TSImportEqualsDeclaration(node) {
        const reference = node.moduleReference;
        if (
          reference.type !== "TSExternalModuleReference" ||
          !isStringLiteral(reference.expression)
        ) {
          return;
        }
        const kind = kindOf(String(reference.expression.value));
        if (kind === "legacy") report(node, "builder");
        if (kind === "rawSql") report(node, "namespace");
      },
    };

    /** checkDynamic flags a dynamic or CommonJS load unless it only destructures names the rule allows */
    function checkDynamic(node: TSESTree.Node, source: string): void {
      const kind = kindOf(source);
      if (kind === "legacy") {
        report(node, "builder");
        return;
      }
      if (kind === undefined) return;
      const bindings = destructuredBindings(node);
      if (bindings === undefined) {
        if (kind === "rawSql") report(node, "dynamic");
        return;
      }
      if (bindings.some((name) => rawSqlNames.has(name))) {
        report(node, "dynamic");
      }
    }
  },
});

export default rule;

/** moduleKind classifies a module specifier from the file that imports it, or returns undefined when the rule does not apply */
function moduleKind(source: string, filename: string): ModuleKind | undefined {
  const target = targetPath(source, filename);
  if (target === undefined || !sharedServerPath.test(target)) return undefined;
  const importer = sharedPath(stripExtension(filename));
  if (legacyBuilderPath.test(target)) {
    return importer !== undefined && legacyBuilderPath.test(importer)
      ? undefined
      : "legacy";
  }
  if (importer !== undefined && rawSqlModulePath.test(importer)) {
    return undefined;
  }
  return rawSqlModulePath.test(target) ? "rawSql" : "named";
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

/** stripExtension drops a TypeScript or JavaScript file extension, e.g. `client.ts` → `client` */
function stripExtension(file: string): string {
  return file.replace(/\.[cm]?[jt]sx?$/, "");
}

/** isTypeOnly reports whether a specifier binds only a type and so emits no runtime code */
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

/** destructuredBindings lists the names a load destructures, e.g. `{ a, b }` from `const { a, b } = await import(...)`, or undefined when it does not destructure */
function destructuredBindings(node: TSESTree.Node): string[] | undefined {
  let parent = node.parent;
  if (parent?.type === "AwaitExpression") parent = parent.parent;
  if (parent?.type !== "VariableDeclarator") return undefined;
  if (parent.id.type !== "ObjectPattern") return undefined;

  const names: string[] = [];
  for (const property of parent.id.properties) {
    if (property.type !== "Property" || property.computed) return undefined;
    if (property.key.type === "Identifier") {
      names.push(property.key.name);
    } else if (isStringLiteral(property.key)) {
      names.push(String(property.key.value));
    } else {
      return undefined;
    }
  }
  return names;
}
