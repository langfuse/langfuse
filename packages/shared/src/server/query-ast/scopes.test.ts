import {
  AliasNode,
  BinaryOperationNode,
  ColumnNode,
  IdentifierNode,
  OperatorNode,
  RawNode,
  SelectQueryNode,
  SelectionNode,
  SetOperationNode,
  TableNode,
  TupleNode,
  type OperationNode,
} from "kysely";
import { describe, expect, it } from "vitest";

import { getClickhouseKysely } from "./dialect";
import { UnscopedRelationError } from "./errors";
import { arrayJoin } from "./extensions";
import {
  assertRelationsResolve,
  columnReference,
  cteBodyFrame,
  innermostScope,
  lambdaFrame,
  relationCount,
  relationHasColumn,
  resolveColumn,
  selectFrame,
  type Frame,
  type OutputColumn,
  type Resolution,
  type SelectFrame,
} from "./scopes";

// Each case builds a query AST, places a frame chain in it and resolves one
// name with `resolveColumn` alone: no pass and no compile runs.

const db = getClickhouseKysely();

function rootFrame(query: { toOperationNode(): SelectQueryNode }): SelectFrame {
  return selectFrame(query.toOperationNode(), undefined);
}

/** The body of the first CTE of `frame`'s WITH. */
function cteBody(frame: SelectFrame): SelectQueryNode {
  const body = frame.select.with?.expressions[0].expression;
  if (!body || !SelectQueryNode.is(body)) throw new Error("not a CTE body");
  return body;
}

/** A frame for `params -> _` inside `parent`. */
function lambdaIn(params: string[], parent: Frame): Frame {
  const columns = params.map((param) => ColumnNode.create(param));
  const node = BinaryOperationNode.create(
    columns.length === 1 ? columns[0] : TupleNode.create(columns),
    OperatorNode.create("->"),
    ColumnNode.create("_"),
  );
  const frame = lambdaFrame(node, parent);
  if (!frame) throw new Error("not a lambda");
  return frame;
}

/** `select <selections> from <from>` as a node, for shapes the typed builder rejects. */
function selectNode(
  from: OperationNode[],
  selections: SelectionNode[],
): SelectQueryNode {
  return SelectQueryNode.cloneWithSelections(
    SelectQueryNode.createFrom(from),
    selections,
  );
}

/** `first union all second union all …`, each operand on the one before. */
function unionAll(first: SelectQueryNode, ...rest: SelectQueryNode[]) {
  return SelectQueryNode.cloneWithSetOperations(
    first,
    rest.map((operand) => SetOperationNode.create("union", operand, true)),
  );
}

/** A frame whose select reads `select` as the FROM item `c`. */
function fromSubquery(select: SelectQueryNode): SelectFrame {
  return selectFrame(
    SelectQueryNode.createFrom([
      AliasNode.create(select, IdentifierNode.create("c")),
    ]),
    undefined,
  );
}

function outputBranches(resolution: Resolution): readonly OutputColumn[] {
  if (resolution.kind !== "output") {
    throw new Error(`expected an output, got ${resolution.kind}`);
  }
  return resolution.branches;
}

/** The column an output branch's item reads, resolved in the item's own select. */
function resolveItem(branch: OutputColumn | undefined): Resolution {
  if (branch?.kind !== "item") throw new Error("expected an item");
  const ref = columnReference(branch.expression);
  if (!ref) throw new Error("item is not a column");
  return resolveColumn(ref.column, ref.qualifier, branch.frame);
}

const opaqueSource = AliasNode.create(
  RawNode.createWithSql("numbers(10)"),
  IdentifierNode.create("n"),
);

describe("resolveColumn: relations", () => {
  const traces = rootFrame(db.selectFrom("traces as t").select("t.id"));

  it("stops an unqualified search at an opaque relation, which might have the name", () => {
    const frame = selectFrame(
      SelectQueryNode.createFrom([opaqueSource, TableNode.create("traces")]),
      undefined,
    );
    expect(resolveColumn("name", undefined, frame)).toMatchObject({
      kind: "opaque",
      reason: expect.stringContaining("neither a table nor a SELECT"),
    });
  });

  it("throws for a table that is neither a CTE in scope nor a registry table", () => {
    const frame = selectFrame(
      SelectQueryNode.createFrom([TableNode.create("no_such_table")]),
      undefined,
    );
    expect(() => resolveColumn("name", undefined, frame)).toThrow(
      UnscopedRelationError,
    );
    expect(() => assertRelationsResolve(frame)).toThrow(
      /"no_such_table" is not a registry table or a CTE in scope/,
    );
    expect(() => assertRelationsResolve(traces)).not.toThrow();
  });
});

describe("resolveColumn: aliases", () => {
  const frame = rootFrame(
    db
      .selectFrom("traces as t")
      .select(["t.name as n", "t.id as name"])
      .$call(
        arrayJoin((eb) => ({ kv: eb.ref("t.tags"), n: eb.ref("t.tags") })),
      ),
  );

  it("resolves outward to an enclosing select's alias when no relation of the inner select has the name", () => {
    const inner = selectFrame(
      db.selectFrom("scores as s").select("s.id").toOperationNode(),
      frame,
    );
    expect(resolveColumn("n", undefined, inner)).toMatchObject({
      kind: "alias",
      scope: frame,
      useSite: inner,
    });
    expect(resolveColumn("name", undefined, inner)).toMatchObject({
      kind: "tableColumn",
      table: "scores",
      scope: inner,
    });
  });

  it("reads the ARRAY JOIN alias of a name whose select-list alias is being expanded", () => {
    const selectAlias = resolveColumn("n", undefined, frame);
    if (selectAlias.kind !== "alias") throw new Error("expected an alias");
    expect(
      resolveColumn("n", undefined, frame, new Set([selectAlias.node])),
    ).toMatchObject({ kind: "arrayJoinAlias", scope: frame });
  });
});

describe("resolveColumn: lambdas", () => {
  const select = rootFrame(
    db.selectFrom("traces as t").select(["t.id", "t.name as n"]),
  );

  it("lets a subquery's own relation win over an enclosing lambda's parameter", () => {
    const inner = selectFrame(
      db.selectFrom("scores as s").select("s.id").toOperationNode(),
      lambdaIn(["value", "x"], select),
    );
    expect(resolveColumn("value", undefined, inner)).toMatchObject({
      kind: "tableColumn",
      table: "scores",
    });
    expect(resolveColumn("1", "x", inner).kind).toBe("lambdaParam");
  });
});

describe("resolveColumn: outputs", () => {
  it("resolves a CTE body's name past the declaring select, in the selects around it", () => {
    const outer = rootFrame(db.selectFrom("traces as t").select("t.id"));
    const declaring = selectFrame(
      db
        .with("c", (qc) => qc.selectFrom("scores").select("name"))
        .selectFrom("c")
        .select("c.name")
        .toOperationNode(),
      outer,
    );
    const body = selectFrame(cteBody(declaring), cteBodyFrame(declaring));
    expect(resolveColumn("tags", "t", body)).toMatchObject({
      kind: "tableColumn",
      table: "traces",
      scope: outer,
    });
  });

  it("resolves a column a t.* outputs to t, and one a * over a join outputs to the left-most relation that has it", () => {
    const joined = db
      .selectFrom("scores as s")
      .innerJoin("traces as t", "t.id", "s.trace_id");
    const onlyT = fromSubquery(joined.selectAll("t").toOperationNode());
    const refT = fromSubquery(
      joined.select(db.dynamic.ref("t.*")).toOperationNode(),
    );
    const both = fromSubquery(joined.selectAll().toOperationNode());
    expect(outputBranches(resolveColumn("name", "c", onlyT))).toMatchObject([
      { kind: "tableColumn", table: "traces" },
    ]);
    expect(outputBranches(resolveColumn("name", "c", refT))).toMatchObject([
      { kind: "tableColumn", table: "traces" },
    ]);
    expect(outputBranches(resolveColumn("name", "c", both))).toMatchObject([
      { kind: "tableColumn", table: "scores" },
    ]);
    // scores has no `tags`: the * moves on to traces.
    expect(outputBranches(resolveColumn("tags", "c", both))).toMatchObject([
      { kind: "tableColumn", table: "traces" },
    ]);
  });

  it("resolves an output to the last item of that name", () => {
    const frame = fromSubquery(
      db
        .selectFrom("traces as t")
        .select(["t.name", "t.id as name"])
        .toOperationNode(),
    );
    const [branch] = outputBranches(resolveColumn("name", "c", frame));
    expect(resolveItem(branch)).toMatchObject({ column: "id" });
  });

  it("prefers an item over a star that also outputs the name", () => {
    const frame = fromSubquery(
      db
        .selectFrom("traces")
        .selectAll()
        .select("id as name")
        .toOperationNode(),
    );
    expect(outputBranches(resolveColumn("name", "c", frame))).toMatchObject([
      { kind: "item" },
    ]);
  });

  it("reads every column of a select with a * over an opaque relation, or a t.* naming no relation, as opaque", () => {
    const starOverOpaque = selectNode(
      [opaqueSource],
      [SelectionNode.createSelectAll()],
    );
    expect(
      resolveColumn("name", "c", fromSubquery(starOverOpaque)),
    ).toMatchObject({
      kind: "opaque",
      reason: expect.stringContaining("neither a table nor a SELECT"),
    });
    const overOverOpaque = fromSubquery(
      selectNode(
        [AliasNode.create(starOverOpaque, IdentifierNode.create("o"))],
        [SelectionNode.createSelectAll()],
      ),
    );
    expect(resolveColumn("name", "c", overOverOpaque).kind).toBe("opaque");
    const undeclared = fromSubquery(
      selectNode(
        [TableNode.create("traces")],
        [SelectionNode.createSelectAllFromTable(TableNode.create("t"))],
      ),
    );
    expect(resolveColumn("name", "c", undeclared)).toMatchObject({
      kind: "opaque",
      reason: 'It selects t.* but no relation in that select is named "t".',
    });
  });

  it("reads a * as opaque when any relation it expands is opaque, also one a subquery's * reaches", () => {
    const tracesFirst = fromSubquery(
      selectNode(
        [TableNode.create("traces"), opaqueSource],
        [SelectionNode.createSelectAll()],
      ),
    );
    expect(resolveColumn("name", "c", tracesFirst).kind).toBe("opaque");
    const throughSubquery = fromSubquery(
      selectNode(
        [
          TableNode.create("traces"),
          AliasNode.create(
            selectNode([opaqueSource], [SelectionNode.createSelectAll()]),
            IdentifierNode.create("o"),
          ),
        ],
        [SelectionNode.createSelectAll()],
      ),
    );
    expect(resolveColumn("name", "c", throughSubquery).kind).toBe("opaque");
  });
});

describe("resolveColumn: set operations", () => {
  const traces = db.selectFrom("traces").select("name as k").toOperationNode();
  const scores = db.selectFrom("scores").select("name as k").toOperationNode();
  const observations = db
    .selectFrom("observations")
    .select("trace_id as k")
    .toOperationNode();

  it("returns every branch of a flat chain, the later ones by position", () => {
    const frame = fromSubquery(unionAll(traces, scores, observations));
    const branches = outputBranches(resolveColumn("k", "c", frame));
    expect(branches.map(resolveItem)).toMatchObject([
      { table: "traces", column: "name" },
      { table: "scores", column: "name" },
      { table: "observations", column: "trace_id" },
    ]);
    // Every branch's names resolve in its own select: the first under the
    // WITH-only view of the select that reads it, a later one under the
    // first branch's.
    const [first, ...later] = branches;
    if (first.kind !== "item") throw new Error("expected an item");
    expect(first.frame.parent).toMatchObject({
      kind: "cteBody",
      declaring: frame,
    });
    expect(later).toMatchObject(
      later.map(() => ({
        frame: { parent: { kind: "cteBody", declaring: first.frame } },
      })),
    );
  });

  it("lets a later branch read a CTE the first branch's WITH declares", () => {
    const declaresW = db
      .with("w", (qc) => qc.selectFrom("traces").select("name as k"))
      .selectFrom("w")
      .select("w.k")
      .toOperationNode();
    const readsW = db
      .$extendTables<{ w: { k: string } }>()
      .selectFrom("w")
      .select("w.k")
      .toOperationNode();
    const frame = fromSubquery(unionAll(declaresW, readsW));
    const [, later] = outputBranches(resolveColumn("k", "c", frame));
    const [inner] = outputBranches(resolveItem(later));
    expect(resolveItem(inner)).toMatchObject({
      kind: "tableColumn",
      table: "traces",
    });
  });

  it("flattens a nested set operation in emission order", () => {
    const frame = fromSubquery(
      unionAll(traces, unionAll(scores, observations)),
    );
    const branches = outputBranches(resolveColumn("k", "c", frame));
    expect(branches.map(resolveItem)).toMatchObject([
      { table: "traces" },
      { table: "scores" },
      { table: "observations" },
    ]);
  });

  it("reads a later branch as opaque where a star hides the position, and a missing position as missing", () => {
    const frame = fromSubquery(
      unionAll(
        db
          .selectFrom("traces")
          .select(["name as k", "id as j"])
          .toOperationNode(),
        db.selectFrom("scores").selectAll().toOperationNode(),
        observations,
      ),
    );
    expect(
      outputBranches(resolveColumn("k", "c", frame)).map(({ kind }) => kind),
    ).toEqual(["item", "opaque", "item"]);
    expect(
      outputBranches(resolveColumn("j", "c", frame)).map(({ kind }) => kind),
    ).toEqual(["item", "opaque", "missing"]);
  });

  it("reads every later branch as opaque when a star comes before the column in the first", () => {
    const frame = fromSubquery(
      unionAll(
        db.selectFrom("traces").selectAll().select("id as k").toOperationNode(),
        db
          .selectFrom("scores")
          .select(["id as a", "name as k"])
          .toOperationNode(),
      ),
    );
    expect(
      outputBranches(resolveColumn("k", "c", frame)).map(({ kind }) => kind),
    ).toEqual(["item", "opaque"]);
    expect(
      outputBranches(resolveColumn("name", "c", frame)).map(({ kind }) => kind),
    ).toEqual(["tableColumn", "opaque"]);
  });

  it("reads a later operand that is not a select as opaque", () => {
    const frame = fromSubquery(
      SelectQueryNode.cloneWithSetOperations(traces, [
        SetOperationNode.create("union", RawNode.createWithSql("x"), true),
      ]),
    );
    expect(
      outputBranches(resolveColumn("k", "c", frame)).map(({ kind }) => kind),
    ).toEqual(["item", "opaque"]);
  });
});

describe("frame queries", () => {
  const select = rootFrame(
    db
      .selectFrom("traces as t")
      .innerJoin("scores as s", "s.trace_id", "t.id")
      .select("t.name as n"),
  );
  const inLambda = lambdaIn(["x"], select);
  const inner = selectFrame(
    db.selectFrom("observations as o").select("o.trace_id").toOperationNode(),
    inLambda,
  );

  it("finds the innermost scope past lambdas, a CTE body frame counting as one", () => {
    expect(innermostScope(inLambda)).toBe(select);
    expect(innermostScope(inner)).toBe(inner);
    expect(innermostScope(cteBodyFrame(select))?.kind).toBe("cteBody");
    expect(innermostScope(undefined)).toBeUndefined();
  });

  it("counts relations and relation columns of one scope only", () => {
    expect(relationCount(select)).toBe(2);
    expect(relationCount(cteBodyFrame(select))).toBe(0);
    expect(relationHasColumn(select, "value")).toBe(true);
    expect(relationHasColumn(inner, "value")).toBe(false);
    expect(relationHasColumn(cteBodyFrame(select), "value")).toBe(false);
  });
});
