import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const sharedRoot = resolve(__dirname, "../../../..");
const serverBarrel = resolve(sharedRoot, "src/server/index.ts");

// Libraries patched by web/src/observability.config.ts and
// worker/src/instrumentation.ts. One loaded before sdk.start() stays
// unpatched for the life of the process.
const instrumentedLibrary =
  /^(?:node:)?(?:https?|ioredis|bullmq|winston|express|undici)$|^@prisma\/client(?:\/|$)|^@aws-sdk\//;

function isElidedImport(statement: ts.ImportDeclaration): boolean {
  const clause = statement.importClause;
  if (!clause) return false;
  if (clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return true;
  const bindings = clause.namedBindings;
  return (
    !clause.name &&
    bindings !== undefined &&
    ts.isNamedImports(bindings) &&
    bindings.elements.length > 0 &&
    bindings.elements.every((element) => element.isTypeOnly)
  );
}

function runtimeSpecifiers(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
  );
  const specifiers: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) && !isElidedImport(node)) ||
      (ts.isExportDeclaration(node) && !node.isTypeOnly)
    ) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        specifiers.push(node.moduleSpecifier.text);
      }
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) &&
          node.expression.text === "require")) &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specifiers;
}

function resolveLocal(fromFile: string, specifier: string): string {
  const base = resolve(dirname(fromFile), specifier);
  const candidate = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}/index.ts`,
  ].find((path) => path.endsWith(".ts") && existsSync(path));
  if (!candidate)
    throw new Error(`Cannot resolve ${specifier} from ${fromFile}`);
  return candidate;
}

describe("instrumentation bootstrap", () => {
  it("loads neither the server barrel nor an instrumented library", () => {
    const violations: string[] = [];
    const seen = new Set<string>();
    const pending = [resolve(__dirname, "index.ts")];

    while (pending.length > 0) {
      const file = pending.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      for (const specifier of runtimeSpecifiers(file)) {
        const from = relative(sharedRoot, file);
        if (specifier.startsWith(".")) {
          const target = resolveLocal(file, specifier);
          if (target === serverBarrel)
            violations.push(`${from} -> server barrel`);
          else pending.push(target);
        } else if (
          instrumentedLibrary.test(specifier) ||
          /^@langfuse\/shared\/src\/server\/?$/.test(specifier)
        ) {
          violations.push(`${from} -> ${specifier}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
