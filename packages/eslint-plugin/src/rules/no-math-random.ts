import { createRule } from "../util.js";

const rule = createRule({
  name: "no-math-random",
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow Math.random() in deterministic code that must use a seeded PRNG.",
    },
    messages: {
      forbidden:
        "Do not call Math.random() here; use the deterministic seeded Rng instead.",
    },
    schema: [],
  },
  defaultOptions: [],
  create(context) {
    return {
      'CallExpression[callee.type="MemberExpression"][callee.computed=false][callee.object.name="Math"][callee.property.name="random"]'(
        node,
      ) {
        context.report({ node, messageId: "forbidden" });
      },
    };
  },
});

export default rule;
