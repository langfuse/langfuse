import { type TSESTree } from "@typescript-eslint/utils";

import { createRule } from "../util.js";
import { extractTailwindUtilityTokens } from "../rule-helpers/tailwind.js";

const FORBIDDEN_FONT_WEIGHT_UTILITIES = new Set([
  "font-thin",
  "font-extralight",
  "font-light",
  "font-medium",
  "font-semibold",
  "font-regular",
  "font-extrabold",
  "font-black",
]);

// Arbitrary numeric weight, e.g. `font-[550]` or `font-[450.5]`. A non-numeric
// arbitrary value (`font-[Inter]`) is a font-family, not a weight.
const ARBITRARY_FONT_WEIGHT_PATTERN = /^font-\[\d+(?:\.\d+)?\]$/;

function isForbiddenFontWeightUtility(utility: string): boolean {
  return (
    FORBIDDEN_FONT_WEIGHT_UTILITIES.has(utility) ||
    ARBITRARY_FONT_WEIGHT_PATTERN.test(utility)
  );
}

const FONT_WEIGHT_ROLE_PATTERN = /^var\(--font-weight-(?:normal|bold)\)$/;

function isFontWeightName(name: string): boolean {
  return name === "fontWeight" || name === "font-weight";
}

function isFontWeightProperty(node: TSESTree.Property): boolean {
  if (node.computed) return false;
  return isFontWeightName(
    node.key.type === "Identifier" ? node.key.name : String(node.key.value),
  );
}

// Literal weights a value can resolve to: the value itself, or the branches
// of conditional and logical expressions. Identifiers, calls and `null` are
// not weights.
function rawFontWeightLiterals(node: TSESTree.Node): TSESTree.Literal[] {
  if (node.type === "Literal") {
    const { value } = node;
    if (typeof value === "number") return [node];
    if (typeof value === "string" && !FONT_WEIGHT_ROLE_PATTERN.test(value)) {
      return [node];
    }
    return [];
  }
  if (node.type === "ConditionalExpression") {
    return [
      ...rawFontWeightLiterals(node.consequent),
      ...rawFontWeightLiterals(node.alternate),
    ];
  }
  if (node.type === "LogicalExpression") {
    return [
      ...rawFontWeightLiterals(node.left),
      ...rawFontWeightLiterals(node.right),
    ];
  }
  if (
    node.type === "JSXExpressionContainer" ||
    node.type === "TSAsExpression" ||
    node.type === "TSSatisfiesExpression" ||
    node.type === "TSNonNullExpression"
  ) {
    return rawFontWeightLiterals(node.expression);
  }
  return [];
}

function firstForbiddenFontWeight(value: string): string | null {
  for (const utility of extractTailwindUtilityTokens(value)) {
    if (isForbiddenFontWeightUtility(utility)) return utility;
  }
  return null;
}

const rule = createRule({
  name: "no-raw-font-weight",
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow font-weight utilities and literal `fontWeight` values (style objects and JSX attributes, including literal branches of conditional and logical expressions) outside the two-weight type system. `font-bold` is the bold role (reads --font-weight-bold); text-* size tokens already carry the regular weight, so other weight utilities (font-medium, font-semibold, font-light, font-[550], …) escape the design system.",
    },
    schema: [],
    messages: {
      unexpected:
        "Avoid `{{utility}}` — the type system has exactly two weights. Use `font-bold` for the bold role, `font-normal` for the regular role, or remove the utility entirely (text-* size tokens already carry the regular weight).",
      unexpectedInline:
        "Avoid a literal `fontWeight`. Use `var(--font-weight-bold)` or `var(--font-weight-normal)`, or the `font-bold` / `font-normal` class.",
    },
  },
  defaultOptions: [],
  create(context) {
    function check(node: TSESTree.Node, raw: unknown) {
      if (typeof raw !== "string") return;
      const utility = firstForbiddenFontWeight(raw);
      if (utility !== null) {
        context.report({ node, messageId: "unexpected", data: { utility } });
      }
    }
    function checkWeightValue(value: TSESTree.Node) {
      for (const literal of rawFontWeightLiterals(value)) {
        context.report({ node: literal, messageId: "unexpectedInline" });
      }
    }
    return {
      Literal(node) {
        check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.raw);
      },
      Property(node) {
        if (isFontWeightProperty(node)) checkWeightValue(node.value);
      },
      JSXAttribute(node) {
        if (
          node.name.type === "JSXIdentifier" &&
          isFontWeightName(node.name.name) &&
          node.value !== null
        ) {
          checkWeightValue(node.value);
        }
      },
    };
  },
});

export default rule;
