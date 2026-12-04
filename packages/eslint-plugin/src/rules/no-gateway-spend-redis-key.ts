import { createRule } from "../util.js";

const GATEWAY_SPEND_PREFIX = "gateway-spend:";

const rule = createRule({
  name: "no-gateway-spend-redis-key",
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow referencing the ai-gateway-owned gateway-spend:* Redis keyspace from TypeScript/JavaScript packages.",
    },
    messages: {
      forbidden:
        "Never read or write the gateway-spend:* Redis keyspace outside ai-gateway; read control-plane spend from ClickHouse instead.",
    },
    schema: [],
  },
  defaultOptions: [],
  create(context) {
    return {
      Literal(node) {
        if (
          typeof node.value === "string" &&
          node.value.includes(GATEWAY_SPEND_PREFIX)
        ) {
          context.report({ node, messageId: "forbidden" });
        }
      },
      TemplateElement(node) {
        if (node.value.raw.includes(GATEWAY_SPEND_PREFIX)) {
          context.report({ node, messageId: "forbidden" });
        }
      },
    };
  },
});

export default rule;
