import { type TSESTree } from "@typescript-eslint/utils";

import { createRule } from "../util.js";

function isRepeatProperty(
  property: TSESTree.ObjectLiteralElement,
): property is TSESTree.Property {
  if (property.type !== "Property") return false;
  if (!property.computed && property.key.type === "Identifier") {
    return property.key.name === "repeat";
  }
  return property.key.type === "Literal" && property.key.value === "repeat";
}

const rule = createRule({
  name: "no-deprecated-bullmq-repeat",
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow registering recurring BullMQ jobs via the deprecated Queue.add(name, data, { repeat }) API.",
    },
    messages: {
      deprecated:
        "Register recurring cron jobs through scheduleRecurringJob (@langfuse/shared/src/server), never via the deprecated Queue.add(name, data, { repeat }) API.",
    },
    schema: [],
  },
  defaultOptions: [],
  create(context) {
    return {
      CallExpression(node) {
        if (
          node.callee.type !== "MemberExpression" ||
          node.callee.computed ||
          node.callee.property.type !== "Identifier" ||
          node.callee.property.name !== "add"
        ) {
          return;
        }

        const optionsArg = node.arguments[2];
        if (!optionsArg || optionsArg.type !== "ObjectExpression") return;

        const repeatProp = optionsArg.properties.find(isRepeatProperty);
        if (repeatProp) {
          context.report({ node: repeatProp, messageId: "deprecated" });
        }
      },
    };
  },
});

export default rule;
