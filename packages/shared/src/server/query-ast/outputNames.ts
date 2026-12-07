import { isDeepStrictEqual } from "node:util";

import {
  AliasNode,
  IdentifierNode,
  SelectQueryNode,
  type KyselyPlugin,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type RootOperationNode,
} from "kysely";

import { QueryCompileError } from "./errors";
import { walkNodes } from "./nodes";
import { selectLabel } from "./relations";

/**
 * Rejects, in every select of the tree, two select-list items under one
 * plain alias whose expressions differ (`t.id as x, t.name as x`), with a
 * `QueryCompileError` naming the alias and the select. ClickHouse rejects
 * them at run time (`MULTIPLE_EXPRESSIONS_FOR_ALIAS`); this pass fails the
 * compile instead, also for the aliases `RelationRenamePlugin` adds, so it
 * runs after that pass.
 *
 * Allowed:
 * - one expression under one alias twice (`t.id as x, t.id as x`), as
 *   ClickHouse allows it;
 * - an unaliased item: ClickHouse keys one that would collide apart
 *   (`s.id, t.id` returns `id` and `t.id`; `s.id, s.name as id` returns
 *   `s.id` and `id`).
 *
 * Returns the query node unchanged.
 */
export class DuplicateOutputNamePlugin implements KyselyPlugin {
  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    walkNodes(args.node, (node) => {
      if (SelectQueryNode.is(node)) assertOneExpressionPerAlias(node);
    });
    return args.node;
  }

  async transformResult(args: PluginTransformResultArgs) {
    return args.result;
  }
}

/** Throws on two items of `select` under one plain alias with different expressions. */
function assertOneExpressionPerAlias(select: SelectQueryNode): void {
  const selections = select.selections ?? [];
  const firstByName = new Map<string, { index: number; node: unknown }>();
  for (const [index, { selection }] of selections.entries()) {
    if (!AliasNode.is(selection) || !IdentifierNode.is(selection.alias)) {
      continue;
    }
    const name = selection.alias.name;
    const first = firstByName.get(name);
    if (!first) {
      firstByName.set(name, { index, node: selection.node });
      continue;
    }
    if (isDeepStrictEqual(first.node, selection.node)) continue;
    throw new QueryCompileError(
      `Output name "${name}" names two different select-list items (${first.index + 1} and ${index + 1} of ${selections.length}) in ${selectLabel(select)}: ClickHouse accepts one alias for one expression only. Give one of them another alias.`,
    );
  }
}
