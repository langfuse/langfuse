// PROTOTYPE (RLS research spike): not for merge.

import {
  AndNode,
  BinaryOperationNode,
  ColumnNode,
  FunctionNode,
  OperatorNode,
  OrNode,
  ParensNode,
  PrimitiveValueListNode,
  ReferenceNode,
  TableNode,
  ValueNode,
  type OperationNode,
} from "kysely";

import { TypedParam } from "./nodes";
import { TABLE_BIND_TYPES } from "./schema";

/** rowScopePredicate builds the predicate a row scope puts on one relation, or undefined when it puts none. */
export function rowScopePredicate(
  scope: RowScope,
  table: string,
  relation: string,
): OperationNode | undefined {
  if (scope.kind === "all") return undefined;
  if (scope.kind === "none") return denyPredicate();
  const predicates: OperationNode[] = [];
  for (const disjunct of scope.disjuncts) {
    const predicate = disjunctPredicate(disjunct, table, relation);
    if (predicate === "true") return undefined;
    if (predicate) predicates.push(predicate);
  }
  if (predicates.length === 0) return denyPredicate();
  return ParensNode.create(
    predicates.reduce((left, right) => OrNode.create(left, right)),
  );
}

/** disjunctPredicate is undefined when the table lacks a column the disjunct restricts (fail closed). */
function disjunctPredicate(
  disjunct: RowScopeDisjunct,
  table: string,
  relation: string,
): OperationNode | undefined | "true" {
  const columns = TABLE_BIND_TYPES[table] ?? {};
  const conjuncts: OperationNode[] = [];
  if (disjunct.environment) {
    if (!("environment" in columns) || disjunct.environment.length === 0) {
      return undefined;
    }
    conjuncts.push(environmentPredicate(relation, disjunct.environment));
  }
  if (disjunct.team) {
    if (!("tags" in columns) || disjunct.team.length === 0) return undefined;
    conjuncts.push(teamPredicate(relation, disjunct.team));
  }
  if (conjuncts.length === 0) return "true";
  return ParensNode.create(
    conjuncts.reduce((left, right) => AndNode.create(left, right)),
  );
}

/** environmentPredicate is `<relation>.environment in (…)`. */
function environmentPredicate(
  relation: string,
  environments: readonly string[],
): OperationNode {
  return BinaryOperationNode.create(
    columnRef(relation, "environment"),
    OperatorNode.create("in"),
    PrimitiveValueListNode.create([...environments]),
  );
}

/** teamPredicate is `hasAny(<relation>.tags, ['team:a', …])`. */
function teamPredicate(
  relation: string,
  teams: readonly string[],
): OperationNode {
  return FunctionNode.create("hasAny", [
    columnRef(relation, "tags"),
    ValueNode.create(
      new TypedParam(
        teams.map((team) => `team:${team}`),
        "Array(String)",
      ),
    ),
  ]);
}

function columnRef(relation: string, column: string): OperationNode {
  return ReferenceNode.create(
    ColumnNode.create(column),
    TableNode.create(relation),
  );
}

/** denyPredicate is the inlined `0 = 1`. */
function denyPredicate(): OperationNode {
  return ParensNode.create(
    BinaryOperationNode.create(
      ValueNode.createImmediate(0),
      OperatorNode.create("="),
      ValueNode.createImmediate(1),
    ),
  );
}

/** RowScope is what a policy set grants inside one project. */
export type RowScope =
  | { kind: "all" }
  | { kind: "none" }
  | { kind: "some"; disjuncts: readonly RowScopeDisjunct[] };

/** RowScopeDisjunct matches a row when every listed dimension matches. */
export type RowScopeDisjunct = {
  environment?: readonly string[];
  team?: readonly string[];
};
