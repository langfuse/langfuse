import path from "node:path";

import { type TSESTree } from "@typescript-eslint/utils";

import { createRule } from "../util.js";

const SHOW_SUCCESS_TOAST_NAME = "showSuccessToast";
const SHOW_TOAST_NAME = "showToast";
const MODULE_SUFFIX = "/features/notifications/showSuccessToast";
const MODULE_EXACT = "features/notifications/showSuccessToast";

type Options = {
  allow?: string[];
};

type MessageId = "disallowed" | "disallowedSuccessType";

const rule = createRule<[Options], MessageId>({
  name: "no-show-success-toast",
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow importing or calling showSuccessToast (or showToast with type SUCCESS) outside an explicit allowlist.",
    },
    messages: {
      disallowed:
        "Do not import or call `showSuccessToast` in new code. Show success inline where the user is looking (visible state update or micro-confirmation like `CopyIconButton`) instead of toasting; see `web/docs/error-feedback.md`. Only off-screen or destructive-exit results belong in the explicit allowlist in `web/oxlint.config.mts`.",
      disallowedSuccessType:
        'Do not call `showToast` with `type: "SUCCESS"` in new code. Show success inline where the user is looking (visible state update or micro-confirmation like `CopyIconButton`) instead of toasting; see `web/docs/error-feedback.md`.',
    },
    schema: [
      {
        type: "object",
        properties: {
          allow: {
            type: "array",
            items: { type: "string" },
          },
        },
        additionalProperties: false,
      },
    ],
  },
  defaultOptions: [{ allow: [] }],
  create(context, [{ allow = [] }]) {
    if (isAllowedFile(allow, context.filename)) {
      return {};
    }

    const report = (node: TSESTree.Node, messageId: MessageId = "disallowed") =>
      context.report({ node, messageId });

    const checkImportOrExportSpecifiers = (
      node: TSESTree.ImportDeclaration | TSESTree.ExportNamedDeclaration,
      isTargetModule: boolean,
    ) => {
      if (isTargetModule && node.specifiers.length === 0) {
        report(node);
        return;
      }

      for (const specifier of node.specifiers) {
        if (isTypeOnlySpecifier(specifier)) continue;

        if (isTargetModule) {
          report(specifier);
          continue;
        }

        if (
          specifier.type === "ImportSpecifier" &&
          identifierOrLiteralName(specifier.imported) ===
            SHOW_SUCCESS_TOAST_NAME
        ) {
          report(specifier);
        } else if (
          specifier.type === "ExportSpecifier" &&
          identifierOrLiteralName(specifier.local) === SHOW_SUCCESS_TOAST_NAME
        ) {
          report(specifier);
        }
      }
    };

    return {
      ImportDeclaration(node) {
        if (node.importKind === "type") return;
        const isTargetModule = isShowSuccessToastModule(
          String(node.source.value),
          context.filename,
        );
        checkImportOrExportSpecifiers(node, isTargetModule);
      },

      ExportNamedDeclaration(node) {
        if (!node.source || node.exportKind === "type") return;
        const isTargetModule = isShowSuccessToastModule(
          String(node.source.value),
          context.filename,
        );
        checkImportOrExportSpecifiers(node, isTargetModule);
      },

      ExportAllDeclaration(node) {
        if (node.exportKind === "type") return;
        if (
          isShowSuccessToastModule(String(node.source.value), context.filename)
        ) {
          report(node);
        }
      },

      ImportExpression(node) {
        const source = staticSource(node.source);
        if (
          source !== undefined &&
          isShowSuccessToastModule(source, context.filename)
        ) {
          report(node);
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
        if (
          isShowSuccessToastModule(reference.expression.value, context.filename)
        ) {
          report(node);
        }
      },

      CallExpression(node) {
        if (
          node.callee.type === "Identifier" &&
          node.callee.name === "require"
        ) {
          const source = staticSource(node.arguments[0]);
          if (
            source !== undefined &&
            isShowSuccessToastModule(source, context.filename)
          ) {
            report(node);
          }
          return;
        }

        const calleeName = calledName(node.callee);
        if (calleeName === SHOW_SUCCESS_TOAST_NAME) {
          report(node);
          return;
        }

        if (
          calleeName === SHOW_TOAST_NAME &&
          hasSuccessToastType(node.arguments[0])
        ) {
          report(node, "disallowedSuccessType");
        }
      },
    };
  },
});

export default rule;

function normalizeSlashes(value: string): string {
  return value.replaceAll("\\", "/");
}

function stripExtension(file: string): string {
  return file.replace(/\.[cm]?[jt]sx?$/, "");
}

function isAllowedFile(allow: string[], filename: string): boolean {
  const normalizedFilename = normalizeSlashes(filename);
  return allow.some((entry) => {
    const normalizedEntry = normalizeSlashes(entry).replace(/^\.?\//, "");
    return (
      normalizedFilename === normalizedEntry ||
      normalizedFilename.endsWith(`/${normalizedEntry}`)
    );
  });
}

function isShowSuccessToastModule(source: string, filename: string): boolean {
  const normalizedSource = stripExtension(normalizeSlashes(source));
  if (
    normalizedSource === MODULE_EXACT ||
    normalizedSource.endsWith(MODULE_SUFFIX)
  ) {
    return true;
  }

  if (normalizedSource.startsWith(".")) {
    const resolved = path.posix.resolve(
      path.posix.dirname(normalizeSlashes(filename)),
      normalizedSource,
    );
    return resolved.endsWith(MODULE_SUFFIX);
  }

  return false;
}

function isTypeOnlySpecifier(
  specifier: TSESTree.ImportClause | TSESTree.ExportSpecifier,
): boolean {
  if (specifier.type === "ImportSpecifier") {
    return specifier.importKind === "type";
  }
  return (
    specifier.type === "ExportSpecifier" && specifier.exportKind === "type"
  );
}

function identifierOrLiteralName(
  node: TSESTree.Identifier | TSESTree.StringLiteral,
): string {
  return node.type === "Identifier" ? node.name : node.value;
}

function isStringLiteral(
  node: TSESTree.Node | null | undefined,
): node is TSESTree.StringLiteral {
  return node?.type === "Literal" && typeof node.value === "string";
}

function staticSource(
  node: TSESTree.Node | null | undefined,
): string | undefined {
  if (isStringLiteral(node)) return node.value;
  if (node?.type === "TemplateLiteral" && node.expressions.length === 0) {
    return String(node.quasis[0].value.cooked);
  }
  return undefined;
}

function unwrapCallee(node: TSESTree.Expression): TSESTree.Expression {
  if (node.type === "ChainExpression" || node.type === "TSNonNullExpression") {
    return unwrapCallee(node.expression);
  }
  return node;
}

function calledName(callee: TSESTree.Expression): string | undefined {
  const target = unwrapCallee(callee);
  if (target.type === "Identifier") {
    return target.name;
  }
  if (target.type !== "MemberExpression") {
    return undefined;
  }
  if (!target.computed && target.property.type === "Identifier") {
    return target.property.name;
  }
  if (target.computed && isStringLiteral(target.property)) {
    return target.property.value;
  }
  return undefined;
}

function hasSuccessToastType(
  arg: TSESTree.CallExpressionArgument | undefined,
): boolean {
  if (arg?.type !== "ObjectExpression") return false;
  for (const property of arg.properties) {
    if (property.type !== "Property" || property.computed) continue;
    const key =
      property.key.type === "Identifier"
        ? property.key.name
        : isStringLiteral(property.key)
          ? property.key.value
          : undefined;
    if (key === "type" && staticSource(property.value) === "SUCCESS") {
      return true;
    }
  }
  return false;
}
