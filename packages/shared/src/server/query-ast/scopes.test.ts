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
import { finalTable } from "./nodes";
import { selectRelations } from "./relations";
import {
  assertRelationsResolve,
  columnReference,
  cteBodyFrame,
  hasAlias,
  innermostScope,
  isLambdaParamInScope,
  isRelationInScope,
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

/** The select the first FROM item of `frame`'s select reads. */
function subquery(frame: SelectFrame): SelectQueryNode {
  const { source } = selectRelations(frame.select)[0];
  if (!SelectQueryNode.is(source)) throw new Error("not a subquery");
  return source;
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

  it("resolves a qualified registry column to its table", () => {
    expect(resolveColumn("name", "t", traces)).toMatchObject({
      kind: "tableColumn",
      table: "traces",
      column: "name",
      relation: { alias: "t" },
      scope: traces,
    });
  });

  it("resolves an unqualified registry column to the select's relation", () => {
    expect(resolveColumn("name", undefined, traces)).toMatchObject({
      kind: "tableColumn",
      table: "traces",
    });
  });

  it("resolves a qualifier naming the table of an aliased relation", () => {
    expect(resolveColumn("name", "traces", traces)).toMatchObject({
      kind: "tableColumn",
      table: "traces",
    });
  });

  it("resolves through a FINAL-wrapped item", () => {
    const frame = selectFrame(
      SelectQueryNode.createFrom([
        finalTable(
          AliasNode.create(
            TableNode.create("scores"),
            IdentifierNode.create("s"),
          ),
        ),
      ]),
      undefined,
    );
    expect(resolveColumn("value", "s", frame)).toMatchObject({
      kind: "tableColumn",
      table: "scores",
    });
  });

  it("reads a column the qualified relation lacks as missing, and an unqualified one as unresolved", () => {
    expect(resolveColumn("no_such_column", "t", traces).kind).toBe("missing");
    expect(resolveColumn("no_such_column", undefined, traces).kind).toBe(
      "unresolved",
    );
  });

  it("reads a qualifier no frame declares as unresolved, and any name outside every frame", () => {
    expect(resolveColumn("name", "q", traces).kind).toBe("unresolved");
    expect(resolveColumn("name", undefined, undefined).kind).toBe("unresolved");
  });

  it("resolves an unqualified name to the left-most relation that has it", () => {
    const frame = rootFrame(
      db
        .selectFrom("scores as s")
        .innerJoin("traces as t", "t.id", "s.trace_id")
        .select("s.id"),
    );
    expect(resolveColumn("name", undefined, frame)).toMatchObject({
      kind: "tableColumn",
      table: "scores",
    });
    // Only traces has `tags`: the left relation lacking it is skipped.
    expect(resolveColumn("tags", undefined, frame)).toMatchObject({
      kind: "tableColumn",
      table: "traces",
    });
  });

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

  it("resolves a select-list alias before a relation column, to expand at the use site", () => {
    const resolution = resolveColumn("name", undefined, frame);
    expect(resolution).toMatchObject({
      kind: "alias",
      scope: frame,
      useSite: frame,
    });
    if (resolution.kind !== "alias") throw new Error("expected an alias");
    expect(columnReference(resolution.expression)).toEqual({
      column: "id",
      qualifier: "t",
    });
  });

  it("skips the alias whose own expression is read", () => {
    expect(
      resolveColumn("name", undefined, { ...frame, compilingAlias: "name" }),
    ).toMatchObject({ kind: "tableColumn", table: "traces" });
  });

  it("skips an alias on the resolution stack, so a cycle reads the relations", () => {
    const alias = resolveColumn("name", undefined, frame);
    if (alias.kind !== "alias") throw new Error("expected an alias");
    expect(
      resolveColumn("name", undefined, frame, new Set([alias.node])),
    ).toMatchObject({ kind: "tableColumn", table: "traces" });
  });

  it("resolves an ARRAY JOIN alias, after a select-list alias of the same name", () => {
    expect(resolveColumn("kv", undefined, frame)).toMatchObject({
      kind: "arrayJoinAlias",
      useSite: frame,
    });
    expect(resolveColumn("n", undefined, frame).kind).toBe("alias");
  });

  it("skips an ARRAY JOIN alias inside its own expression", () => {
    expect(
      resolveColumn("kv", undefined, { ...frame, compilingAlias: "kv" }).kind,
    ).toBe("unresolved");
  });

  it("resolves a qualifier naming an alias, whose tuple element the name reads", () => {
    expect(resolveColumn("1", "kv", frame).kind).toBe("arrayJoinAlias");
    expect(resolveColumn("1", "n", frame).kind).toBe("alias");
  });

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
});

describe("resolveColumn: lambdas", () => {
  const select = rootFrame(
    db.selectFrom("traces as t").select(["t.id", "t.name as n"]),
  );

  it("resolves a single parameter, a tuple parameter and a tuple element of one", () => {
    expect(
      resolveColumn("name", undefined, lambdaIn(["name"], select)).kind,
    ).toBe("lambdaParam");
    expect(
      resolveColumn("v", undefined, lambdaIn(["k", "v"], select)).kind,
    ).toBe("lambdaParam");
    expect(resolveColumn("1", "x", lambdaIn(["x"], select)).kind).toBe(
      "lambdaParam",
    );
  });

  it("builds no frame for an operation that is not a lambda", () => {
    const comparison = BinaryOperationNode.create(
      ColumnNode.create("x"),
      OperatorNode.create("="),
      ColumnNode.create("y"),
    );
    expect(lambdaFrame(comparison, select)).toBeUndefined();
  });

  it("expands an alias where it is read, so its column may be the lambda's parameter", () => {
    const inLambda = lambdaIn(["name"], select);
    const alias = resolveColumn("n", undefined, inLambda);
    expect(alias).toMatchObject({
      kind: "alias",
      scope: select,
      useSite: inLambda,
    });
    if (alias.kind !== "alias") throw new Error("expected an alias");
    const resolving = new Set([alias.node]);
    expect(resolveColumn("name", "t", alias.useSite, resolving).kind).toBe(
      "tableColumn",
    );
    expect(
      resolveColumn("name", undefined, alias.useSite, resolving).kind,
    ).toBe("lambdaParam");
  });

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

  it("does not carry a lambda into the output it reads", () => {
    const frame = rootFrame(
      db
        .with("c", (qc) => qc.selectFrom("traces").select("name as k"))
        .selectFrom("c")
        .select("c.k"),
    );
    const [branch] = outputBranches(
      resolveColumn("k", "c", lambdaIn(["name"], frame)),
    );
    expect(resolveItem(branch)).toMatchObject({
      kind: "tableColumn",
      table: "traces",
    });
  });
});

describe("resolveColumn: outputs", () => {
  it("resolves a subquery output to its item, read in the subquery's own select", () => {
    const frame = rootFrame(
      db
        .selectFrom((qb) =>
          qb.selectFrom("traces").select("name as n").as("sub"),
        )
        .select("sub.n"),
    );
    const [branch] = outputBranches(resolveColumn("n", "sub", frame));
    expect(branch).toMatchObject({
      kind: "item",
      frame: { select: subquery(frame), parent: frame },
    });
    expect(resolveItem(branch)).toMatchObject({ kind: "tableColumn" });
    expect(resolveColumn("no_such_column", "sub", frame).kind).toBe("missing");
  });

  it("resolves a CTE output in the declaring select's CTE body frame", () => {
    const frame = rootFrame(
      db
        .with("c", (qc) => qc.selectFrom("traces").select("name as n"))
        .selectFrom("c")
        .select("c.n"),
    );
    const [branch] = outputBranches(resolveColumn("n", undefined, frame));
    expect(branch).toMatchObject({
      kind: "item",
      frame: {
        select: cteBody(frame),
        parent: { kind: "cteBody", declaring: frame },
      },
    });
  });

  it("resolves a CTE that reads an earlier CTE", () => {
    const frame = rootFrame(
      db
        .with("c1", (qc) => qc.selectFrom("traces").select("name as n"))
        .with("c2", (qc) => qc.selectFrom("c1").select("c1.n as m"))
        .selectFrom("c2")
        .select("c2.m"),
    );
    const [branch] = outputBranches(resolveColumn("m", "c2", frame));
    if (branch.kind !== "item") throw new Error("expected an item");
    const [inner] = outputBranches(resolveColumn("n", "c1", branch.frame));
    expect(resolveItem(inner)).toMatchObject({
      kind: "tableColumn",
      table: "traces",
    });
  });

  it("resolves a subquery's read of a CTE the enclosing select declares", () => {
    const frame = rootFrame(
      db
        .with("c", (qc) => qc.selectFrom("traces").select("name as n"))
        .selectFrom((qb) => qb.selectFrom("c").select("c.n").as("sub"))
        .select("sub.n"),
    );
    const inner = selectFrame(subquery(frame), frame);
    expect(resolveColumn("n", "c", inner).kind).toBe("output");
  });

  it("resolves a CTE of a WITH nested in a CTE body only inside that body", () => {
    const frame = rootFrame(
      db
        .with("outer_c", (qc) =>
          qc
            .with("inner_c", (qi) =>
              qi.selectFrom("traces").select("name as n"),
            )
            .selectFrom("inner_c")
            .select("inner_c.n"),
        )
        .selectFrom("outer_c")
        .select("outer_c.n"),
    );
    const body = selectFrame(cteBody(frame), cteBodyFrame(frame));
    expect(resolveColumn("n", "inner_c", body).kind).toBe("output");
    expect(resolveColumn("n", "inner_c", frame).kind).toBe("unresolved");
  });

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

  it("does not let a CTE body see the declaring select's relations", () => {
    const frame = rootFrame(
      db
        .with("c", (qc) => qc.selectFrom("scores").select("name"))
        .selectFrom("traces as t")
        .innerJoin("c", "c.name", "t.name")
        .select("t.id"),
    );
    const body = selectFrame(cteBody(frame), cteBodyFrame(frame));
    expect(resolveColumn("name", "t", body).kind).toBe("unresolved");
    expect(resolveColumn("name", "scores", body).kind).toBe("tableColumn");
  });

  it("resolves a column a * outputs to the relation it expands", () => {
    const frame = rootFrame(
      db
        .selectFrom((qb) => qb.selectFrom("traces").selectAll().as("sub"))
        .select("sub.name"),
    );
    expect(outputBranches(resolveColumn("name", "sub", frame))).toMatchObject([
      { kind: "tableColumn", table: "traces" },
    ]);
  });

  it("resolves a column a t.* outputs to t, and one a * over a join outputs to the left-most relation that has it", () => {
    const joined = db
      .selectFrom("scores as s")
      .innerJoin("traces as t", "t.id", "s.trace_id");
    const onlyT = fromSubquery(joined.selectAll("t").toOperationNode());
    const both = fromSubquery(joined.selectAll().toOperationNode());
    expect(outputBranches(resolveColumn("name", "c", onlyT))).toMatchObject([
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
    // Every branch's names resolve in its own select, under the same parent.
    expect(branches).toMatchObject(
      branches.map(() => ({ frame: { parent: frame } })),
    );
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

  it("finds a lambda parameter or a relation name anywhere around a frame", () => {
    expect(isLambdaParamInScope("x", inner)).toBe(true);
    expect(isLambdaParamInScope("y", inner)).toBe(false);
    expect(isRelationInScope("s", inner)).toBe(true);
    expect(isRelationInScope("traces", inner)).toBe(true);
    expect(isRelationInScope("q", inner)).toBe(false);
  });

  it("counts relations, aliases and relation columns of one scope only", () => {
    expect(relationCount(select)).toBe(2);
    expect(relationCount(cteBodyFrame(select))).toBe(0);
    expect(hasAlias(select, "n")).toBe(true);
    expect(hasAlias({ ...select, compilingAlias: "n" }, "n")).toBe(false);
    expect(hasAlias(inner, "n")).toBe(false);
    expect(hasAlias(cteBodyFrame(select), "n")).toBe(false);
    expect(relationHasColumn(select, "value")).toBe(true);
    expect(relationHasColumn(inner, "value")).toBe(false);
    expect(relationHasColumn(cteBodyFrame(select), "value")).toBe(false);
  });

  it("counts an opaque relation as lacking every column", () => {
    const frame = selectFrame(
      SelectQueryNode.createFrom([opaqueSource]),
      undefined,
    );
    expect(relationHasColumn(frame, "name")).toBe(false);
  });
});
