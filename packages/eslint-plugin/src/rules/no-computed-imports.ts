import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import { createRule } from "../util.js";

export default createRule({
  name: "no-computed-imports",
  meta: {
    type: "problem",
    docs: { description: "Require statically checkable runtime imports." },
    schema: [],
    messages: {
      computed:
        "Use a literal module specifier so the import boundary can be checked.",
    },
  },
  defaultOptions: [],
  create(context) {
    return {
      ImportExpression(node) {
        const source = node.source;
        if (
          source.type === AST_NODE_TYPES.Literal &&
          typeof source.value === "string"
        )
          return;
        if (
          source.type === AST_NODE_TYPES.TemplateLiteral &&
          source.expressions.length === 0
        )
          return;
        context.report({ node: source, messageId: "computed" });
      },
      CallExpression(node) {
        if (
          node.callee.type === AST_NODE_TYPES.MemberExpression &&
          node.callee.object.type === AST_NODE_TYPES.MetaProperty &&
          node.callee.object.meta.name === "import"
        ) {
          context.report({ node, messageId: "computed" });
        }
      },
    };
  },
});
