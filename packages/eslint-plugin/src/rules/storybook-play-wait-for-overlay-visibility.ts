import { AST_NODE_TYPES, type TSESTree } from "@typescript-eslint/utils";
import { getStaticPropertyName } from "../storybook.js";
import { createRule } from "../util.js";

function hasOpenOverlay(options: TSESTree.ObjectExpression) {
  return options.properties.some(
    (property) =>
      property.type === AST_NODE_TYPES.Property &&
      getStaticPropertyName(property) === "decorators" &&
      property.value.type === AST_NODE_TYPES.ArrayExpression &&
      property.value.elements.some(
        (element) =>
          element?.type === AST_NODE_TYPES.Identifier &&
          element.name === "withOpenOverlay",
      ),
  );
}

export default createRule({
  name: "storybook-play-wait-for-overlay-visibility",
  meta: {
    type: "problem",
    docs: {
      description:
        "Wait for the first visible element in stories using withOpenOverlay.",
    },
    schema: [],
    messages: {
      waitForVisibility:
        "The opening overlay can still be transparent. Wrap the first visibility assertion in await waitFor(() => expect(...).toBeVisible()).",
    },
  },
  defaultOptions: [],
  create(context) {
    const overlayMetas = new Set<string>();
    const waitingForVisibility = new Set<TSESTree.ObjectExpression>();

    return {
      CallExpression(node) {
        const { callee, parent } = node;
        if (callee.type !== AST_NODE_TYPES.MemberExpression) return;
        const method = getStaticPropertyName(callee);
        const options = node.arguments[0];
        if (options?.type === AST_NODE_TYPES.ObjectExpression) {
          if (
            method === "meta" &&
            parent.type === AST_NODE_TYPES.VariableDeclarator &&
            parent.id.type === AST_NODE_TYPES.Identifier &&
            hasOpenOverlay(options)
          ) {
            overlayMetas.add(parent.id.name);
          }
          if (
            method === "story" &&
            (hasOpenOverlay(options) ||
              (callee.object.type === AST_NODE_TYPES.Identifier &&
                overlayMetas.has(callee.object.name)))
          ) {
            waitingForVisibility.add(options);
          }
        }

        if (
          method !== "toBeVisible" ||
          callee.object.type !== AST_NODE_TYPES.CallExpression ||
          callee.object.callee.type !== AST_NODE_TYPES.Identifier ||
          callee.object.callee.name !== "expect"
        )
          return;

        // Once the overlay is visible, later assertions can check that it stays visible.
        let guarded = false;
        for (
          let ancestor: TSESTree.Node | undefined = parent;
          ancestor;
          ancestor = ancestor.parent
        ) {
          if (
            ancestor.type === AST_NODE_TYPES.CallExpression &&
            ancestor.callee.type === AST_NODE_TYPES.Identifier &&
            ancestor.callee.name === "waitFor"
          )
            guarded = true;
          if (
            ancestor.type === AST_NODE_TYPES.Property &&
            getStaticPropertyName(ancestor) === "play" &&
            ancestor.parent.type === AST_NODE_TYPES.ObjectExpression &&
            waitingForVisibility.delete(ancestor.parent)
          ) {
            if (!guarded) {
              context.report({
                node: callee.property,
                messageId: "waitForVisibility",
              });
            }
            return;
          }
        }
      },
    };
  },
});
