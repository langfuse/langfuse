import {
  AST_NODE_TYPES,
  type TSESLint,
  type TSESTree,
} from "@typescript-eslint/utils";
import { createRule } from "../util.js";

type BrowserObject = "window" | "document" | "navigator" | "viewport";

const browserGlobals = new Map<string, BrowserObject>([
  ...["window", "globalThis", "self", "top", "parent", "frames"].map(
    (name): [string, BrowserObject] => [name, "window"],
  ),
  ["document", "document"],
  ["navigator", "navigator"],
]);

const browserMembers: Record<
  BrowserObject,
  ReadonlyMap<string, BrowserObject>
> = {
  window: new Map([...browserGlobals, ["visualViewport", "viewport"]]),
  document: new Map([["defaultView", "window"]]),
  navigator: new Map(),
  viewport: new Map(),
};

const presentationMembers: Record<BrowserObject, ReadonlySet<string>> = {
  window: new Set([
    "cancelAnimationFrame",
    "clearTimeout",
    "getComputedStyle",
    "getSelection",
    "innerHeight",
    "innerWidth",
    "matchMedia",
    "requestAnimationFrame",
    "setTimeout",
  ]),
  document: new Set([
    "activeElement",
    "createElement",
    "createRange",
    "createTreeWalker",
  ]),
  navigator: new Set(["userAgent"]),
  viewport: new Set(["height", "offsetLeft", "offsetTop", "width"]),
};

const presentationEvents: Record<BrowserObject, ReadonlySet<string>> = {
  window: new Set(["keydown", "resize", "scroll"]),
  document: new Set(["selectionchange"]),
  navigator: new Set(),
  viewport: new Set(["resize", "scroll"]),
};

export default createRule({
  name: "no-impure-browser-apis",
  meta: {
    type: "problem",
    docs: { description: "Disallow ambient browser I/O in pure modules." },
    schema: [],
    messages: {
      browser:
        "Pass application data and actions through props or explicit arguments.",
    },
  },
  defaultOptions: [],
  create(context) {
    function getBrowserObject(
      node: TSESTree.Node,
      seen = new Set<TSESTree.Node>(),
    ): BrowserObject | undefined {
      if (seen.has(node)) return undefined;
      seen.add(node);
      if (
        node.type === AST_NODE_TYPES.ChainExpression ||
        node.type === AST_NODE_TYPES.TSAsExpression ||
        node.type === AST_NODE_TYPES.TSTypeAssertion ||
        node.type === AST_NODE_TYPES.TSNonNullExpression ||
        node.type === AST_NODE_TYPES.TSSatisfiesExpression ||
        node.type === AST_NODE_TYPES.TSInstantiationExpression
      ) {
        return getBrowserObject(node.expression, seen);
      }
      if (node.type === AST_NODE_TYPES.MemberExpression) {
        const name = propertyName(node.property, node.computed);
        if (name === "ownerDocument" || name === "contentDocument")
          return "document";
        if (name === "contentWindow") return "window";
        const object = getBrowserObject(node.object, seen);
        if (name && object) return browserMembers[object].get(name);
      }
      if (node.type !== AST_NODE_TYPES.Identifier) return undefined;
      let scope: TSESLint.Scope.Scope | null =
        context.sourceCode.getScope(node);
      for (; scope; scope = scope.upper) {
        const variable = scope.set.get(node.name);
        if (!variable || variable.defs.length === 0) continue;
        const definition = variable.defs[0];
        if (
          definition?.node.type === AST_NODE_TYPES.VariableDeclarator &&
          definition.node.id.type === AST_NODE_TYPES.Identifier &&
          definition.node.init
        )
          return getBrowserObject(definition.node.init, seen);
        if (
          definition?.type === "Parameter" &&
          definition.name.type === AST_NODE_TYPES.Identifier &&
          definition.name.parent.type === AST_NODE_TYPES.AssignmentPattern &&
          definition.name.parent.left === definition.name
        ) {
          return getBrowserObject(definition.name.parent.right, seen);
        }
        return undefined;
      }
      return browserGlobals.get(node.name);
    }

    function propertyName(node: TSESTree.Node, computed: boolean) {
      if (!computed && node.type === AST_NODE_TYPES.Identifier)
        return node.name;
      if (
        node.type === AST_NODE_TYPES.Literal &&
        typeof node.value === "string"
      ) {
        return node.value;
      }
      if (
        node.type === AST_NODE_TYPES.TemplateLiteral &&
        node.expressions.length === 0
      ) {
        return node.quasis[0].value.cooked;
      }
    }

    function checkDestructuring(
      pattern: TSESTree.ObjectPattern,
      source: TSESTree.Node,
    ) {
      const object = getBrowserObject(source);
      if (!object) return;
      for (const property of pattern.properties) {
        const name =
          property.type === AST_NODE_TYPES.Property
            ? propertyName(property.key, property.computed)
            : undefined;
        if (!name || !presentationMembers[object].has(name)) {
          context.report({ node: property, messageId: "browser" });
        }
      }
    }

    return {
      MemberExpression(node) {
        const object = getBrowserObject(node.object);
        if (!object) return;
        const name = propertyName(node.property, node.computed);
        if (
          name &&
          (presentationMembers[object].has(name) ||
            browserMembers[object].has(name))
        )
          return;

        const call = node.parent;
        if (
          call.type === AST_NODE_TYPES.CallExpression &&
          call.callee === node
        ) {
          const argument = call.arguments[0];
          const value = argument && propertyName(argument, true);
          if (
            value &&
            (name === "addEventListener" || name === "removeEventListener") &&
            presentationEvents[object].has(value)
          )
            return;
        }
        context.report({ node, messageId: "browser" });
      },
      VariableDeclarator(node) {
        if (node.id.type !== AST_NODE_TYPES.ObjectPattern || !node.init) return;
        checkDestructuring(node.id, node.init);
      },
      AssignmentPattern(node) {
        if (node.left.type === AST_NODE_TYPES.ObjectPattern) {
          checkDestructuring(node.left, node.right);
        }
      },
      AssignmentExpression(node) {
        if (node.left.type === AST_NODE_TYPES.ObjectPattern) {
          checkDestructuring(node.left, node.right);
        }
      },
    };
  },
});
