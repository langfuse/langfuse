import { basename, extname } from "node:path";
import { createRule } from "../util.js";

type Options = [{ allowFrom?: string[] }];

export default createRule<Options, "unexpected">({
  name: "no-internal-barrel-files",
  meta: {
    type: "problem",
    docs: {
      description: "Use direct imports instead of internal re-export barrels.",
    },
    messages: {
      unexpected:
        "Internal barrel files expand dependency graphs. Import from the defining files instead; only package and framework entry points may be barrels.",
    },
    schema: [
      {
        type: "object",
        properties: { allowFrom: { type: "array", items: { type: "string" } } },
        additionalProperties: false,
      },
    ],
  },
  defaultOptions: [{}],
  create(context, [{ allowFrom = [] }]) {
    const extension = extname(context.filename);
    // {basename} excludes the final extension; {extension} includes the dot.
    const fileBasename = basename(context.filename, extension);
    const allowedSources = new Set(
      allowFrom.map((template) =>
        template.replace(/\{(basename|extension)\}/g, (_, placeholder) =>
          placeholder === "basename" ? fileBasename : extension,
        ),
      ),
    );

    return {
      Program(node) {
        let hasExports = false;
        const sources = new Set<string>();
        for (const statement of node.body) {
          if (statement.type === "ExportAllDeclaration") {
            sources.add(statement.source.value);
            hasExports = true;
            continue;
          }
          if (statement.type === "ExportNamedDeclaration") {
            if (statement.declaration) return;
            if (statement.source) sources.add(statement.source.value);
            if (statement.specifiers.length > 0) hasExports = true;
            continue;
          }
          if (statement.type === "ExportDefaultDeclaration") {
            if (statement.declaration.type !== "Identifier") return;
            hasExports = true;
            continue;
          }
          if (statement.type === "ImportDeclaration") {
            if (statement.specifiers.length === 0) return;
            sources.add(statement.source.value);
            continue;
          }
          if (
            statement.type === "ExpressionStatement" &&
            typeof statement.directive === "string"
          ) {
            continue;
          }
          return;
        }

        if (
          hasExports &&
          !(
            sources.size > 0 &&
            [...sources].every((source) => allowedSources.has(source))
          )
        ) {
          context.report({ node, messageId: "unexpected" });
        }
      },
    };
  },
});
