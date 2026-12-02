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

function isFontWeightProperty(node: TSESTree.Property): boolean {
  if (node.computed) return false;
  const name =
    node.key.type === "Identifier" ? node.key.name : String(node.key.value);
  return name === "fontWeight" || name === "font-weight";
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
        "Disallow font-weight utilities and literal `fontWeight` style values outside the two-weight type system. `font-bold` is the bold role (reads --font-weight-bold); text-* size tokens already carry the regular weight, so other weight utilities (font-medium, font-semibold, font-light, font-[550], …) escape the design system.",
    },
    schema: [],
    messages: {
      unexpected:
        "Avoid `{{utility}}` — the type system has exactly two weights. Use `font-bold` for the bold role, `font-normal` for the regular role, or remove the utility entirely (text-* size tokens already carry the regular weight).",
      unexpectedInline:
        "Avoid a literal `fontWeight`. Use `var(--font-weight-bold)` or `var(--font-weight-normal)`.",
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
    return {
      Literal(node) {
        check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.raw);
      },
      Property(node) {
        if (!isFontWeightProperty(node) || node.value.type !== "Literal") {
          return;
        }
        const { value } = node.value;
        if (typeof value === "string" && FONT_WEIGHT_ROLE_PATTERN.test(value)) {
          return;
        }
        context.report({ node: node.value, messageId: "unexpectedInline" });
      },
    };
  },
});

export default rule;
