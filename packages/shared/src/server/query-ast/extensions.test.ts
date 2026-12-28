import {
  ColumnNode,
  ExpressionWrapper,
  IdentifierNode,
  ReferenceNode,
  TableNode,
  ValueNode,
  expressionBuilder,
  sql,
  type Expression,
  type ExpressionBuilder,
  type InferResult,
} from "kysely";
import { describe, expect, expectTypeOf, it, vi } from "vitest";

import {
  compileClickhouseCondition,
  compileClickhouseQuery,
  compilerPasses,
  mergeClickhouseParams,
  renderClickhouseExpression,
  renderClickhouseSelections,
} from "./compile";
import { ClickHouseQueryCompiler } from "./compiler";
import { CteNamePlugin } from "./ctes";
import { DedupLoweringPlugin } from "./dedup";
import { DedupChoicePlugin } from "./dedupChoice";
import { getClickhouseKysely } from "./dialect";
import {
  QueryCompileError,
  TypeCompatibilityError,
  UnscopedRelationError,
} from "./errors";
import { EventsTableRoutingPlugin } from "./eventsRouting";
import {
  array,
  arrayDistinct,
  arrayEnumerateUniq,
  arrayExists,
  arrayFilter,
  arrayJoinElements,
  arrayLength,
  arrayMap,
  arrayReverse,
  arraySize,
  assumeNotNull,
  avgIf,
  cast,
  cityHash64,
  column,
  columnsOf,
  concat,
  count,
  cube,
  dateDiff,
  countIf,
  firstMetadataValue,
  grouping,
  groupingSets,
  has,
  histogram,
  ifElse,
  interval,
  latestNonEmpty,
  leftUTF8,
  limitBy,
  literal,
  literalInt,
  mapExists,
  mapFilter,
  mapLength,
  mapValue,
  medianExact,
  metadataMap,
  metadataSubstringPrefilter,
  metadataTokenPrefilter,
  metadataValue,
  quantile,
  rollup,
  sha256Hex,
  startsWith,
  sum,
  templateAggregate,
  toDate,
  toFloat64,
  toMonday,
  toStartOfHour,
  toStartOfInterval,
  toStartOfMonth,
  toUnixTimestamp64Milli,
  tupleArrayField,
  tupleElement,
  typedNull,
  typedValue,
  uniq,
  uniqCombined,
  uniqCombinedIf,
  uniqIf,
  dedup,
  withFill,
  within,
  withoutDedup,
} from "./extensions";
import { FunctionAllowlistPlugin } from "./functionGuard";
import {
  ArrayIndexNode,
  GroupingSetsNode,
  ParametricAggregateNode,
  asOperationNode,
} from "./nodes";
import { DuplicateOutputNamePlugin } from "./outputNames";
import type { ClickHouseDatabase } from "./schema";
import { SchemaReferencePlugin } from "./schemaReferences";
import { NameShadowingPlugin } from "./shadowing";
import { StarRejectionPlugin } from "./stars";
import { TenancyInjectionPlugin } from "./tenancy";
import { defineView, fromView } from "./views";
import { TEST_FIXTURE_REASON } from "./__tests__/testFixtureReason";
import { parseTimeWindow } from "../../query-ast/timeWindow";

const projectId = "proj-1";

const eventsMetadata = (
  eb: ExpressionBuilder<{ e: ClickHouseDatabase["events"] }, "e">,
  key: string,
) =>
  metadataValue(eb.ref("e.metadata_names"), eb.ref("e.metadata_values"), key);

describe("schema-typed selection (condition 7)", () => {
  it("accepts sum() over a numeric column and emits SQL", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events")
      .select((eb) => [eb.fn.sum("total_cost").as("s")]);

    const { sql: compiled } = compileClickhouseQuery(qb, projectId);
    expect(compiled.toLowerCase()).toContain("sum(total_cost)");
    expect(compiled.toLowerCase()).toContain("project_id");
  });

  it("rejects sum() over a String column when compiling", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events")
      .select((eb) => [eb.fn.sum("environment").as("s")]);

    expect(() => compileClickhouseQuery(qb, projectId)).toThrow(
      TypeCompatibilityError,
    );
    expect(() => compileClickhouseQuery(qb, projectId)).toThrow(/environment/);
  });

  it("types the argument by its relation: a numeric CTE column named like a registry Map column compiles", () => {
    const withX = getClickhouseKysely().with("x", (db) =>
      db
        .selectFrom("scores")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select(["scores.id", "scores.value as metadata"]),
    );
    const fromX = withX
      .selectFrom("x")
      .select((eb) => [eb.fn.avg("x.metadata").as("a")]);
    // The qualifier decides: the left-most relation, `scores as t`, has a Map `metadata`.
    const joined = withX
      .selectFrom("scores as t")
      .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
      .innerJoin("x", "x.id", "t.id")
      .select((eb) => [eb.fn.avg("x.metadata").as("a")]);

    expect(() => compileClickhouseQuery(fromX, projectId)).not.toThrow();
    expect(() => compileClickhouseQuery(joined, projectId)).not.toThrow();
  });

  it("does not check a subcolumn the registry does not type", () => {
    const db = getClickhouseKysely();
    const qb = db
      .selectFrom("scores")
      .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
      .select((eb) => [eb.fn.sum(db.dynamic.ref("metadata.a")).as("s")]);

    expect(() => compileClickhouseQuery(qb, projectId)).not.toThrow();
  });

  it("rejects sum() over a column whose relation types it non-numeric, naming that type", () => {
    const qb = getClickhouseKysely()
      .selectFrom("scores as t")
      .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
      .select((eb) => [eb.fn.sum("t.metadata").as("s")]);

    expect(() => compileClickhouseQuery(qb, projectId)).toThrow(
      new TypeCompatibilityError(
        'Aggregate sum() is not compatible with Map(String, String) column "t.metadata"',
      ),
    );
  });

  it("does not type a column named like an Object prototype key", () => {
    // `constructor` is no registry column, so the check has no type to reject.
    const db = getClickhouseKysely();
    const qb = db
      .selectFrom("scores")
      .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
      .select((eb) => [eb.fn.sum(db.dynamic.ref("constructor")).as("s")]);

    expect(() => compileClickhouseQuery(qb, projectId)).not.toThrow();
  });
});

describe("metadata subscript access (condition 7b)", () => {
  // These tests use a two-layer strategy. This first test inspects the AST
  // itself (serialized to JSON) to prove `metadata[key]` is *lowered* to real
  // operation nodes — an `ArrayIndexNode` subscript over a `mapFromArrays(...)`
  // `FunctionNode` — and never a `RawNode` (a raw SQL string). The sibling
  // tests below assert the SQL the compiler then emits. Separating them
  // isolates "the builder produced the right tree" (composable, escaped,
  // parameter-bound) from "the compiler rendered that tree correctly".
  it("lowers metadata[key] to ArrayIndexNode + mapFromArrays FunctionNode, not RawNode", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events as e")
      .select((eb) => [eventsMetadata(eb, "a").as("a")])
      .where((eb) => eb(eventsMetadata(eb, "a"), "=", "x"));

    const node = qb
      .withPlugin(new TenancyInjectionPlugin(projectId))
      .toOperationNode();
    const json = JSON.stringify(node);
    expect(json).toContain('"kind":"ArrayIndexNode"');
    expect(json).toContain('"func":"mapFromArrays"');
    expect(json).not.toMatch(/"kind":"RawNode"/);

    // `.as("a")` wraps the expression in an AliasNode, so the first selection's
    // inner node must be that AliasNode rather than the bare ArrayIndexNode.
    const selections = (
      node as { selections?: { selection?: { kind: string } }[] }
    ).selections;
    expect(selections?.[0]?.selection?.kind).toBe("AliasNode");
  });

  it("emits subscript + bound key param in SELECT and WHERE", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events as e")
      .select((eb) => [eventsMetadata(eb, "a").as("a")])
      .where((eb) => eb(eventsMetadata(eb, "a"), "=", "x"));

    const { sql: compiled, params } = compileClickhouseQuery(qb, projectId);
    const lower = compiled.toLowerCase();
    expect(lower).toContain(
      "mapfromarrays(arrayreverse(e.metadata_names), arrayreverse(e.metadata_values))[",
    );
    expect(lower).toContain("as a");
    expect(Object.values(params)).toContain("a");
    expect(Object.values(params)).toContain("x");
    expect(compiled).not.toMatch(/\['a'\]/);
  });

  it("emits the same lowering in HAVING", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events as e")
      .select("environment")
      .groupBy("environment")
      .having((eb) => eb(eventsMetadata(eb, "a"), "=", "x"));

    const { sql: compiled, params } = compileClickhouseQuery(qb, projectId);
    expect(compiled.toLowerCase()).toContain("having");
    expect(compiled.toLowerCase()).toContain(
      "mapfromarrays(arrayreverse(e.metadata_names), arrayreverse(e.metadata_values))[",
    );
    expect(Object.values(params)).toContain("a");
  });

  // The routing pass keeps a short metadata `=` / `startsWith` on events_core
  // by trusting the lookup's marker, so the lookup may only read the metadata
  // columns of one relation.
  describe("rejects a lookup over anything but one relation's metadata columns", () => {
    const eb = expressionBuilder<{ e: ClickHouseDatabase["events"] }, "e">();
    it.each([
      // Any expression, not only `input`: the pass doesn't walk the
      // arguments, so a column inside `values` would escape routing.
      [
        "an expression as values",
        () =>
          metadataValue(
            eb.ref("e.metadata_names"),
            arrayMap(() => eb.ref("e.input"), [eb.ref("e.metadata_names")]),
            "k",
          ),
      ],
      // Unqualified, the pass can't resolve which relation it reads.
      [
        "unqualified columns",
        () =>
          metadataValue(
            eb.ref("metadata_names"),
            eb.ref("metadata_values"),
            "k",
          ),
      ],
      // Swapped, the map's keys would be the values.
      [
        "swapped columns",
        () =>
          metadataValue(
            eb.ref("e.metadata_values"),
            eb.ref("e.metadata_names"),
            "k",
          ),
      ],
    ])("%s", (_, build) => {
      expect(build).toThrow(QueryCompileError);
    });

    it.each([
      [
        "the truncated values as the first entry's names",
        () =>
          firstMetadataValue(
            eb.ref("e.metadata_values"),
            eb.ref("e.metadata_values"),
            eb.val("k"),
          ),
      ],
      [
        "another column as the first entry's values",
        () =>
          firstMetadataValue(
            eb.ref("e.metadata_names"),
            eb.ref("e.tags"),
            eb.val("k"),
          ),
      ],
      [
        "another column as a token prefilter's values",
        () => metadataTokenPrefilter(eb.ref("e.tags"), "x", "="),
      ],
      [
        "unqualified values in a substring prefilter",
        () =>
          metadataSubstringPrefilter(
            eb.ref("metadata_values"),
            "x",
            "starts with",
          ),
      ],
    ])("%s", (_, build) => {
      expect(build).toThrow(QueryCompileError);
    });

    it("rejects names and values from two relations", () => {
      const joined = expressionBuilder<
        {
          e: ClickHouseDatabase["events"];
          f: ClickHouseDatabase["events"];
        },
        "e" | "f"
      >();
      expect(() =>
        metadataValue(
          joined.ref("e.metadata_names"),
          joined.ref("f.metadata_values"),
          "k",
        ),
      ).toThrow(QueryCompileError);
    });
  });
});

describe("virtual view (condition 8)", () => {
  const environmentsView = defineView("environments_view")<{
    environment: string;
  }>(() =>
    getClickhouseKysely().selectFrom("events").select("environment").distinct(),
  );

  it("treats the view as a table and emits a WITH CTE", () => {
    const qb = fromView(environmentsView)
      .select("environment")
      .where("environment", "=", "production");

    const { sql: compiled, params } = compileClickhouseQuery(qb, projectId);
    const lower = compiled.toLowerCase();
    expect(lower).toContain("with environments_view as");
    expect(lower).toContain("from events_core");
    expect(lower).toContain("from environments_view");
    expect(lower).toContain("environment =");
    expect(Object.values(params)).toContain("proj-1");
    expect(Object.values(params)).toContain("production");
  });

  it("injects tenancy on the inner physical table, not the view alias", () => {
    const qb = fromView(environmentsView).select("environment");
    const { sql: compiled } = compileClickhouseQuery(qb, projectId);
    const lower = compiled.toLowerCase();
    expect(lower).toMatch(
      /with environments_view as \([\s\S]*project_id[\s\S]*\)[\s\S]*from environments_view/,
    );
    const afterView = lower.split("from environments_view")[1] ?? "";
    expect(afterView).not.toContain("project_id");
  });
});

describe("ArrayIndexNode identity", () => {
  it("is a real node kind", () => {
    expect(
      ArrayIndexNode.is(
        ArrayIndexNode.create(
          {
            kind: "ColumnNode",
            column: { kind: "IdentifierNode", name: "x" },
          } as never,
          { kind: "ValueNode", value: 1 } as never,
        ),
      ),
    ).toBe(true);
  });

  it("reads its key: a truncated column in the key routes the relation to events_full", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events as e")
      .select((eb) => [
        mapValue(eb.ref("e.usage_details"), eb.ref("e.input")).as("usage"),
      ]);

    const { sql: compiled } = compileClickhouseQuery(qb, projectId);
    expect(compiled).toContain("e.usage_details[e.input] as usage");
    expect(compiled).toContain("from events_full as e");
  });
});

describe("leftUTF8", () => {
  it("inlines a positive integer length", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events as e")
      .select((eb) => [leftUTF8(eb.ref("e.input"), 100).as("input")]);

    const { sql: compiled } = compileClickhouseQuery(qb, projectId);
    expect(compiled).toContain("leftUTF8(e.input, 100)");
  });

  it.each([0, -1, 1.5, Number.NaN])("rejects length %s", (length) => {
    expect(() =>
      getClickhouseKysely()
        .selectFrom("events as e")
        .select((eb) => [leftUTF8(eb.ref("e.input"), length).as("input")]),
    ).toThrow(QueryCompileError);
  });
});

describe("arrayReverse", () => {
  it("compiles to a call on the array column", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events as e")
      .select((eb) => [arrayReverse(eb.ref("e.tags")).as("tags")]);

    const { sql: compiled } = compileClickhouseQuery(qb, projectId);
    expect(compiled).toBe(
      "select arrayReverse(e.tags) as tags from events_core as e where e.project_id = {p1:String}",
    );
  });
});

describe("array", () => {
  it("renders constant elements inline and types the array by its elements", () => {
    const keys = array(literal("a"), literal("b"));
    expectTypeOf(keys.expressionType).toEqualTypeOf<
      ("a" | "b")[] | undefined
    >();
    const qb = getClickhouseKysely()
      .selectFrom("events as e")
      .select((eb) => [
        arrayMap((key) => concat(key, eb.ref("e.name")), [keys]).as("keyed"),
      ]);

    const { sql: compiled, params } = compileClickhouseQuery(qb, projectId);
    expect(compiled).toBe(
      "select arrayMap(v -> concat(v, e.name), array('a', 'b')) as keyed from events_core as e where e.project_id = {p1:String}",
    );
    expect(Object.keys(params)).toEqual(["p1"]);
  });
});

describe("tupleArrayField", () => {
  it("reads a named tuple element as a subcolumn and stays on events_core", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events as e")
      .select((eb) => [
        tupleArrayField(eb.ref("e.skills_available"), "skillName").as("names"),
      ]);

    const { sql: compiled } = compileClickhouseQuery(qb, projectId);
    expect(compiled).toContain("e.skills_available.skillName as names");
    expect(compiled).toContain("from events_core as e");
  });

  it("reads its column: a truncated one routes the relation to events_full", () => {
    // `input` is truncated on events_core; `$extendTables` adds an Array(Tuple)
    // type to it so the helper accepts it.
    const qb = getClickhouseKysely()
      .$extendTables<{ events: { input: Array<{ name: string }> } }>()
      .selectFrom("events as e")
      .select((eb) => [tupleArrayField(eb.ref("e.input"), "name").as("names")]);

    const { sql: compiled } = compileClickhouseQuery(qb, projectId);
    expect(compiled).toContain("e.input.name as names");
    expect(compiled).toContain("from events_full as e");
  });

  it.each([
    [
      "not a column reference",
      "FunctionNode",
      (eb: ExpressionBuilder<{ e: ClickHouseDatabase["events"] }, "e">) =>
        arrayDistinct(eb.ref("e.skills_available")),
    ],
    [
      "an unqualified column",
      "skills_available",
      (eb: ExpressionBuilder<{ e: ClickHouseDatabase["events"] }, "e">) =>
        eb.ref("skills_available"),
    ],
    [
      "a star",
      "e.*",
      // e.*
      () =>
        new ExpressionWrapper<
          { e: ClickHouseDatabase["events"] },
          "e",
          ClickHouseDatabase["events"]["skills_available"]
        >(ReferenceNode.createSelectAll(TableNode.create("e"))),
    ],
    [
      "a schema-qualified column",
      "default.e.skills_available",
      // default.e.skills_available
      () =>
        new ExpressionWrapper<
          { e: ClickHouseDatabase["events"] },
          "e",
          ClickHouseDatabase["events"]["skills_available"]
        >(
          ReferenceNode.create(
            ColumnNode.create("skills_available"),
            TableNode.createWithSchema("default", "e"),
          ),
        ),
    ],
  ])("rejects %s", (_name, passed, column) => {
    const build = () =>
      getClickhouseKysely()
        .selectFrom("events as e")
        .select((eb) => [tupleArrayField(column(eb), "skillName").as("names")]);
    expect(build).toThrow(QueryCompileError);
    expect(build).toThrow(`, got ${passed}.`);
  });
});

describe("arraySize", () => {
  it("compares the size0 subcolumn of an array column to a typed bind", () => {
    const qb = getClickhouseKysely()
      .selectFrom("topic_facet_summaries as s")
      .$call(withoutDedup(["topic_facet_summaries"], TEST_FIXTURE_REASON))
      .select("s.trace_id")
      .where((eb) =>
        eb(
          arraySize(eb.ref("s.embedding")),
          "=",
          typedValue<number>(1536, "UInt32"),
        ),
      );

    const { sql: compiled, params } = compileClickhouseQuery(qb, projectId);
    expect(compiled).toBe(
      "select s.trace_id from topic_facet_summaries as s where s.project_id = {p1:String} and s.embedding.size0 = {p2:UInt32}",
    );
    expect(params).toEqual({ p1: projectId, p2: 1536 });
  });

  it("rejects an unqualified column: only a qualified column has subcolumns", () => {
    expect(() =>
      getClickhouseKysely()
        .selectFrom("topic_facet_summaries as s")
        .select((eb) => [arraySize(eb.ref("embedding")).as("n")]),
    ).toThrow(
      'arraySize reads a subcolumn of a qualified column: pass eb.ref("<alias>.<column>"), got embedding.',
    );
  });
});

describe("arrayMap", () => {
  it("names nested lambda parameters apart so the inner one does not shadow", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events as e")
      .select((eb) => [
        arrayMap(
          (name) =>
            arrayMap(
              (tag) => eb.fn<string>("concat", [name, tag]),
              [eb.ref("e.tags")],
            ),
          [eb.ref("e.metadata_names")],
        ).as("nested"),
        arrayMap((value) => leftUTF8(value, 2), [eb.ref("e.tags")]).as(
          "sibling",
        ),
      ]);

    const { sql: compiled } = compileClickhouseQuery(qb, projectId);
    expect(compiled).toContain(
      "arrayMap(v -> arrayMap(v1 -> concat(v, v1), e.tags), e.metadata_names)",
    );
    expect(compiled).toContain("arrayMap(v -> leftUTF8(v, 2), e.tags)");
  });

  it("types each parameter as its array's element", () => {
    const eb = expressionBuilder<{ e: ClickHouseDatabase["events"] }, "e">();
    arrayMap(
      (tag, occurrence) => {
        expectTypeOf(tag.expressionType).toEqualTypeOf<string | undefined>();
        expectTypeOf(occurrence.expressionType).toEqualTypeOf<
          number | undefined
        >();
        return tag;
      },
      [eb.ref("e.tags"), arrayEnumerateUniq(eb.ref("e.tags"))],
    );
    arrayMap((tag) => tag, [eb.ref("e.tags")], {
      // @ts-expect-error -- one name per array
      params: ["k", "u"],
    });
  });
});

describe("lambda helpers", () => {
  const eb = expressionBuilder<{ e: ClickHouseDatabase["events"] }, "e">();
  const names = eb.ref("e.metadata_names");
  const values = eb.ref("e.metadata_values");
  const helpers: [string, (params: [string, string]) => Expression<unknown>][] =
    [
      [
        "arrayFilter",
        (params) =>
          arrayFilter((n, v) => eb(n, "=", v), [names, values], { params }),
      ],
      [
        "arrayExists",
        (params) =>
          arrayExists((n, v) => eb(n, "=", v), [names, values], { params }),
      ],
      [
        "arrayMap",
        (params) =>
          arrayMap((n, v) => concat(n, v), [names, values], { params }),
      ],
    ];

  it.each(helpers)("%s names the parameters as `params` says", (fn, call) => {
    expect(
      renderClickhouseExpression(call(["k", "u"])).startsWith(
        `${fn}((k, u) -> `,
      ),
    ).toBe(true);
  });

  // Nested parameters get the depth as suffix (`x`, then `x1`), so a custom
  // outer `x1` would be shadowed by the default one level down.
  it.each(helpers)(
    "%s rejects a parameter name ending in a digit",
    (_fn, call) => {
      expect(() => call(["x1", "u"])).toThrow(
        /must be a plain identifier that does not end in a digit/,
      );
    },
  );

  it.each(helpers)(
    "%s rejects a parameter name given twice: the second would shadow the first",
    (_fn, call) => {
      expect(() => call(["k", "k"])).toThrow(
        /Lambda parameter "k" is named twice/,
      );
    },
  );

  it("takes one name per array", () => {
    arrayFilter((tag) => eb(tag, "=", literal("a")), [eb.ref("e.tags")], {
      // @ts-expect-error -- one name per array
      params: ["k", "u"],
    });
    arrayExists((tag) => eb(tag, "=", literal("a")), [eb.ref("e.tags")], {
      // @ts-expect-error -- one name per array
      params: ["k", "u"],
    });
  });
});

describe("arrayExists", () => {
  it("names nested lambda parameters apart so the inner one does not shadow", () => {
    const eb = expressionBuilder<{ e: ClickHouseDatabase["events"] }, "e">();
    const nested = arrayExists(
      (name) => arrayExists((tag) => eb(tag, "=", name), [eb.ref("e.tags")]),
      [eb.ref("e.metadata_names")],
    );

    expect(renderClickhouseExpression(nested)).toBe(
      "arrayExists(x -> arrayExists(x1 -> x1 = x, e.tags), e.metadata_names)",
    );
  });

  it("passes one parameter per array, x, y, z", () => {
    const eb = expressionBuilder<{ e: ClickHouseDatabase["events"] }, "e">();
    const exists = arrayExists(
      (name, value, occurrence) => {
        expectTypeOf(occurrence.expressionType).toEqualTypeOf<
          number | undefined
        >();
        return eb.and([eb(name, "=", value), eb(occurrence, "=", literal(1))]);
      },
      [
        eb.ref("e.metadata_names"),
        eb.ref("e.metadata_values"),
        arrayEnumerateUniq(eb.ref("e.metadata_names")),
      ],
    );

    expect(renderClickhouseExpression(exists)).toBe(
      "arrayExists((x, y, z) -> (x = y and z = 1), e.metadata_names, e.metadata_values, arrayEnumerateUniq(e.metadata_names))",
    );
  });
});

describe("arrayFilter", () => {
  const eb = expressionBuilder<{ e: ClickHouseDatabase["events"] }, "e">();

  it("names a nested lambda's parameters apart from the outer one", () => {
    const nested = arrayMap(
      (name) =>
        arrayFilter(
          (tag, occurrence) =>
            eb.and([eb(tag, "!=", name), eb(occurrence, "=", literal(1))]),
          [eb.ref("e.tags"), arrayEnumerateUniq(eb.ref("e.tags"))],
        ),
      [eb.ref("e.metadata_names")],
    );

    expect(renderClickhouseExpression(nested)).toBe(
      "arrayMap(v -> arrayFilter((x1, y1) -> (x1 != v and y1 = 1), e.tags, arrayEnumerateUniq(e.tags)), e.metadata_names)",
    );
  });

  it("types each parameter as its array's element and returns the first array's type", () => {
    const filtered = arrayFilter(
      (tag, occurrence) => {
        expectTypeOf(tag.expressionType).toEqualTypeOf<string | undefined>();
        expectTypeOf(occurrence.expressionType).toEqualTypeOf<
          number | undefined
        >();
        return eb(occurrence, "=", literal(1));
      },
      [eb.ref("e.tags"), arrayEnumerateUniq(eb.ref("e.tags"))],
    );
    expectTypeOf(filtered.expressionType).toEqualTypeOf<string[] | undefined>();

    arrayFilter(
      // @ts-expect-error -- two parameters over one array
      (tag, _occurrence) => eb(tag, "=", literal("a")),
      [eb.ref("e.tags")],
    );
    arrayFilter(
      // @ts-expect-error -- one parameter over two arrays
      (tag) => eb(tag, "=", literal("a")),
      [eb.ref("e.tags"), arrayEnumerateUniq(eb.ref("e.tags"))],
    );
    arrayFilter(
      // @ts-expect-error -- at most three arrays
      (tag, _b, _c, _d) => eb(tag, "=", literal("a")),
      [eb.ref("e.tags"), eb.ref("e.tags"), eb.ref("e.tags"), eb.ref("e.tags")],
    );
  });
});

describe("mapExists", () => {
  it("names both parameters per nesting level so inner ones do not shadow", () => {
    const eb = expressionBuilder<{ e: ClickHouseDatabase["events"] }, "e">();
    const nested = mapExists<string>(
      (key) =>
        mapExists<number>(
          (innerKey, innerValue) =>
            eb.and([eb(innerKey, "=", key), eb(innerValue, ">", literal(0))]),
          eb.ref("e.usage_details"),
        ),
      eb.ref("e.tool_definitions"),
    );

    expect(renderClickhouseExpression(nested)).toBe(
      "mapExists((k, v) -> mapExists((k1, v1) -> (k1 = k and v1 > 0), e.usage_details), e.tool_definitions)",
    );
  });

  // `v` is the lambda's value, not the `UInt16` output alias `v`.
  it("binds a body value without the type of a same-named select alias", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events as e")
      .select("e.prompt_version as v")
      .where((eb) =>
        mapExists<number>(
          (_key, value) => eb(value, ">", 1.5),
          eb.ref("e.cost_details"),
        ),
      );

    expect(compileClickhouseQuery(qb, projectId).sql).not.toMatch(/:UInt16\}/);
  });
});

describe("tupleElement", () => {
  const eb = expressionBuilder<{ e: ClickHouseDatabase["events"] }, "e">();

  it("reads a named element of a lambda parameter and of a tuple-array column", () => {
    expect(
      renderClickhouseExpression(
        arrayMap(
          (skill) => tupleElement<string>(skill, "skillName"),
          [eb.ref("e.skills_available")],
          { params: ["skill"] },
        ),
      ),
    ).toBe("arrayMap(skill -> skill.skillName, e.skills_available)");
    expect(
      renderClickhouseExpression(
        tupleElement(eb.ref("e.skills_available"), "skillName"),
      ),
    ).toBe("e.skills_available.skillName");
  });

  it("builds a subcolumn of its column: a truncated one routes the relation to events_full", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events as e")
      .select((eb) => [tupleElement(eb.ref("e.input"), "name").as("names")]);

    const { sql: compiled } = compileClickhouseQuery(qb, projectId);
    expect(compiled).toContain("e.input.name as names");
    expect(compiled).toContain("from events_full as e");
  });

  it("reads a map entry's key in mapFilter by position", () => {
    expect(
      renderClickhouseExpression(
        mapFilter(
          (entry) => eb(tupleElement(entry, "1"), "=", literal("total")),
          eb.ref("e.usage_details"),
        ),
      ),
    ).toBe("mapFilter(x -> x.1 = 'total', e.usage_details)");
  });

  it("rejects anything but a lambda parameter or a qualified column", () => {
    expect(() => tupleElement(eb.ref("skills_available"), "skillName")).toThrow(
      QueryCompileError,
    );
    expect(() => tupleElement(literal("x"), "skillName")).toThrow(
      QueryCompileError,
    );
  });
});

describe("arrayEnumerateUniq", () => {
  it("compiles through the function guard", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events as e")
      .select((eb) => [arrayEnumerateUniq(eb.ref("e.tags")).as("occurrence")]);

    expect(compileClickhouseQuery(qb, projectId).sql).toBe(
      "select arrayEnumerateUniq(e.tags) as occurrence from events_core as e where e.project_id = {p1:String}",
    );
  });
});

describe("assumeNotNull", () => {
  it("compiles through the function guard inside a lambda", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events as e")
      .select((eb) => [
        arrayMap(
          (skill) =>
            assumeNotNull(
              tupleElement<string | null>(skill, "langfuseSkillId"),
            ),
          [eb.ref("e.skills_available")],
        ).as("skill_ids"),
      ]);

    expect(compileClickhouseQuery(qb, projectId).sql).toBe(
      "select arrayMap(v -> assumeNotNull(v.langfuseSkillId), e.skills_available) as skill_ids" +
        " from events_core as e where e.project_id = {p1:String}",
    );
  });
});

describe("three-part references", () => {
  const events = () => getClickhouseKysely().selectFrom("events as e");

  it.each([
    [
      // Routing would read `input` as the relation, not `e`.
      "a tuple field read in the select list",
      events().select(sql.ref<string>("e.input.name").as("names")),
    ],
    [
      // Rejected by shape alone: tenancy would still scope this join.
      "a project_id predicate on a relation named like a column",
      events()
        .innerJoin(
          "events as skills_available",
          "skills_available.span_id",
          "e.span_id",
        )
        .select("e.span_id")
        .where(sql.ref("e.skills_available.project_id"), "=", projectId),
    ],
  ])("rejects %s", (_name, qb) => {
    expect(() => compileClickhouseQuery(qb, projectId)).toThrow(
      QueryCompileError,
    );
    expect(() => compileClickhouseQuery(qb, projectId)).toThrow(
      /use tupleArrayField\(eb\.ref\("e\.(input|skills_available)"\)/,
    );
  });
});

describe("compiler passes in production", () => {
  const events = () => getClickhouseKysely().selectFrom("events as e");

  // Each pass suite applies its pass alone (passHarness.ts), so only this
  // test catches a pass dropped from, or reordered in, the production list.
  // A new pass goes here, in order, next to its own pass-alone suite.
  it("are the passes the pass suites test, in their order", () => {
    expect(compilerPasses(projectId).map((pass) => pass.constructor)).toEqual([
      StarRejectionPlugin,
      SchemaReferencePlugin,
      DuplicateOutputNamePlugin,
      CteNamePlugin,
      NameShadowingPlugin,
      FunctionAllowlistPlugin,
      EventsTableRoutingPlugin,
      DedupChoicePlugin,
      DedupLoweringPlugin,
      TenancyInjectionPlugin,
    ]);
  });

  // An entry point that skipped a pass would leave its effect out.
  it.each([
    [
      "compileClickhouseQuery",
      () => compileClickhouseQuery(events().select("e.span_id"), projectId),
    ],
    [
      "compileClickhouseCondition",
      () =>
        compileClickhouseCondition(
          events().where("e.name", "=", "x"),
          projectId,
          "f_",
        ),
    ],
  ])("%s runs every pass", (_name, compile) => {
    const spies = compilerPasses(projectId).map((pass) =>
      vi.spyOn(Object.getPrototypeOf(pass), "transformQuery"),
    );
    try {
      compile();
      for (const spy of spies) expect(spy).toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe("mergeClickhouseParams", () => {
  it("merges equal bindings and throws on a name bound to two values", () => {
    expect(
      mergeClickhouseParams(
        { st_1: ["a"], projectId: "proj" },
        { sti_1: "s", projectId: "proj" },
        { st_1: ["a"] },
      ),
    ).toEqual({ st_1: ["a"], sti_1: "s", projectId: "proj" });
    expect(() =>
      mergeClickhouseParams({ p1: "proj", p2: "s" }, { p1: "proj", p2: "t" }),
    ).toThrow(/Parameter "p2" is bound to two different values/);
    const proto = (value: string) => JSON.parse(`{"__proto__": "${value}"}`);
    expect(Object.keys(mergeClickhouseParams(proto("a")))).toEqual([
      "__proto__",
    ]);
    expect(() => mergeClickhouseParams(proto("a"), proto("b"))).toThrow(
      /Parameter "__proto__" is bound to two different values/,
    );
  });
});

describe("compileClickhouseCondition", () => {
  const events = () => getClickhouseKysely().selectFrom("events as e");

  it("compiles the WHERE with what tenancy injects, typing binds from the FROM relation", () => {
    expect(
      compileClickhouseCondition(
        events().where("e.prompt_version", "=", 3).where("e.name", "=", "x"),
        projectId,
        "f_",
      ),
    ).toEqual({
      sql: "e.project_id = {f_1:String} and e.prompt_version = {f_2:UInt16} and e.name = {f_3:String}",
      params: { f_1: projectId, f_2: 3, f_3: "x" },
      requiresEventsFull: false,
    });
  });

  it("rejects sum() over a String column when compiling", () => {
    expect(() =>
      compileClickhouseCondition(
        events().where((eb) => eb(eb.fn.sum("e.environment"), ">", 0)),
        projectId,
        "f_",
      ),
    ).toThrow(TypeCompatibilityError);
  });

  it.each([
    ["a truncated column on events", "events as e", true],
    ["a truncated column on events_truncated", "events_truncated as e", true],
  ] as const)(
    "reports the routing verdict for %s",
    (_name, from, requiresEventsFull) => {
      expect(
        compileClickhouseCondition(
          getClickhouseKysely().selectFrom(from).where("e.input", "=", "x"),
          projectId,
          "f_",
        ).requiresEventsFull,
      ).toBe(requiresEventsFull);
    },
  );

  it("rejects a subquery in the condition", () => {
    expect(() =>
      compileClickhouseCondition(
        events().where("e.trace_id", "in", (eb) =>
          eb
            .selectFrom("traces")
            .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
            .select("id"),
        ),
        projectId,
        "f_",
      ),
    ).toThrow(UnscopedRelationError);
  });

  // Only the WHERE is emitted, so a select field outside FROM and WHERE, or a
  // FROM item that is not a plain table, would be dropped.
  it.each([
    [
      // Spliced alone, `name` would read the caller's `name` column, not the
      // dropped alias of `e.input`.
      "a select list",
      events()
        .select((eb) => eb.ref("e.input").as("name"))
        .where("name", "=", "x"),
    ],
    [
      // Spliced alone, `c.input = …` would read no CTE, carry no tenancy, and
      // report `events_core` although the CTE body reads `events.input`.
      "a WITH",
      getClickhouseKysely()
        .with("c", (db) => db.selectFrom("events as ev").select("ev.input"))
        .selectFrom("c")
        .where("c.input", "=", "x"),
    ],
    ["a GROUP BY", events().where("e.name", "=", "x").groupBy("e.name")],
    [
      "a HAVING",
      events()
        .where("e.name", "=", "x")
        .groupBy("e.name")
        .having("e.name", "=", "y"),
    ],
    ["an ORDER BY", events().where("e.name", "=", "x").orderBy("e.name")],
    ["a LIMIT", events().where("e.name", "=", "x").limit(1)],
    ["a DISTINCT", events().where("e.name", "=", "x").distinct()],
    [
      "a subquery FROM",
      getClickhouseKysely()
        .selectFrom((db) =>
          db.selectFrom("events as ev").select("ev.name").as("e"),
        )
        .where("e.name", "=", "x"),
    ],
    [
      "a FINAL",
      getClickhouseKysely()
        .selectFrom("scores as s")
        .$call(dedup(["scores"], "final"))
        .where("s.name", "=", "x"),
    ],
    [
      "a JOIN",
      events()
        .innerJoin("traces as t", "t.id", "e.trace_id")
        .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
        .where("e.name", "=", "x"),
    ],
    [
      "a LIMIT BY",
      events()
        .where("e.name", "=", "x")
        .$call(limitBy({ count: 1, columns: (eb) => [eb.ref("e.span_id")] })),
    ],
  ])("rejects a select with %s", (_name, query) => {
    expect(() => compileClickhouseCondition(query, projectId, "f_")).toThrow(
      /emits only the WHERE/,
    );
  });

  it.each([
    ["a prefix that is not a plain identifier", "f-1"],
    ["an empty prefix", ""],
    // `f1` + 1 and `f` + 11 would both name `f11`.
    ["a prefix ending in a digit", "f1"],
  ])("rejects %s", (_name, prefix) => {
    expect(() =>
      compileClickhouseCondition(
        events().where("e.name", "=", "x"),
        projectId,
        prefix,
      ),
    ).toThrow(QueryCompileError);
  });

  it("rejects a select without a WHERE", () => {
    expect(() => compileClickhouseCondition(events(), projectId, "f_")).toThrow(
      /compiles the WHERE/,
    );
  });

  it("keeps a typed value's explicit type", () => {
    expect(
      compileClickhouseCondition(
        events().where((eb) =>
          eb(
            "e.start_time",
            ">",
            typedValue<Date>("2026-01-01 00:00:00.000", "DateTime64(3, 'UTC')"),
          ),
        ),
        projectId,
        "f_",
      ).sql,
    ).toMatch(/e\.start_time > \{f_2:DateTime64\(3, 'UTC'\)\}$/);
  });
});

describe("renderClickhouseExpression", () => {
  const eb = expressionBuilder<{ e: ClickHouseDatabase["events"] }, "e">();
  const metadata = metadataMap(
    eb.ref("e.metadata_names"),
    eb.ref("e.metadata_values"),
  );

  it("renders a typed expression as the SQL the compiler emits inline", () => {
    expect(renderClickhouseExpression(metadata)).toBe(
      "mapFromArrays(arrayReverse(e.metadata_names), arrayReverse(e.metadata_values))",
    );
    expect(
      renderClickhouseExpression(
        latestNonEmpty(eb.ref("session_id"), eb.ref("event_ts")),
      ),
    ).toBe("argMaxIf(session_id, event_ts, session_id != '')");
  });

  it("rejects a subquery", () => {
    const subquery = getClickhouseKysely()
      .selectFrom("events")
      .select("trace_id");
    expect(() => renderClickhouseExpression(subquery)).toThrow(
      UnscopedRelationError,
    );
  });

  it("rejects a bound value", () => {
    expect(() => renderClickhouseExpression(mapValue(metadata, "key"))).toThrow(
      /cannot bind parameters/,
    );
  });
});

describe("renderClickhouseSelections", () => {
  const events = getClickhouseKysely().selectFrom("events as e");

  it("keys each select by its output name, in select order", () => {
    const rendered = renderClickhouseSelections(
      events.select((eb) => [
        "e.span_id as id",
        "e.trace_id",
        eb.fn.min("e.start_time").as("start"),
      ]),
    );
    expect(Object.entries(rendered)).toEqual([
      ["id", "e.span_id as id"],
      ["trace_id", "e.trace_id"],
      ["start", "min(e.start_time) as start"],
    ]);
    expectTypeOf(rendered).toEqualTypeOf<
      Record<"id" | "trace_id" | "start", string>
    >();
  });

  it("keys an output name that is also an Object prototype key", () => {
    expect(
      renderClickhouseSelections(
        events.select((eb) => eb.ref("e.trace_id").as("constructor")),
      ),
    ).toEqual({ constructor: "e.trace_id as constructor" });
  });

  it("rejects a select without an output name", () => {
    expect(() =>
      renderClickhouseSelections(
        // @ts-expect-error - Kysely's select needs an alias on a function call
        events.select((eb) => eb.fn.count("e.span_id")),
      ),
    ).toThrow(/no output name/);
  });

  it("rejects two selects with one output name", () => {
    expect(() =>
      renderClickhouseSelections(
        events.select((eb) => [
          "e.trace_id",
          eb.ref("e.span_id").as("trace_id"),
        ]),
      ),
    ).toThrow(/share the output name "trace_id"/);
  });

  it("rejects a select containing a subquery", () => {
    expect(() =>
      renderClickhouseSelections(
        events.select((eb) =>
          eb.selectFrom("events as x").select("x.trace_id").as("t"),
        ),
      ),
    ).toThrow(UnscopedRelationError);
  });
});

describe("columnsOf", () => {
  const db = getClickhouseKysely();
  const scores = db
    .selectFrom("scores as s")
    .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
    .select(["s.value", "s.id as score_id"]);

  // ClickHouse expands `x.*` over a subquery in the subquery's select order.
  it("lists a subquery's columns in its select order, each under its own name", () => {
    const query = db.selectFrom(scores.as("x")).select(columnsOf("x", scores));
    expect(compileClickhouseQuery(query, projectId).sql).toMatchInlineSnapshot(
      `"select x.value as value, x.score_id as score_id from (select s.value, s.id as score_id from scores as s where s.project_id = {p1:String}) as x"`,
    );
    expectTypeOf<InferResult<typeof query>>().toEqualTypeOf<
      InferResult<typeof scores>
    >();
  });

  it("takes only an alias the query reads", () => {
    // @ts-expect-error `y` is no relation of the query
    db.selectFrom(scores.as("x")).select(columnsOf("y", scores));
  });

  // Each column is aliased, so a sibling under its name is caught.
  it("lets the duplicate output name pass reject a sibling under a listed name", () => {
    expect(() =>
      compileClickhouseQuery(
        db
          .selectFrom(scores.as("x"))
          .select((eb) => [
            ...columnsOf("x", scores),
            eb.ref("x.value").as("score_id"),
          ]),
        projectId,
      ),
    ).toThrow(/Output name "score_id" names two different select-list items/);
  });

  it.each<[string, () => unknown, RegExp]>([
    // columnsOf: no selections.
    [
      "a source without selects",
      () => columnsOf("x", db.selectFrom("scores")),
      /source without selects/,
    ],
    // selectOutputNames: a select without an output name.
    [
      "a source selecting *",
      () => columnsOf("x", db.selectFrom("scores").selectAll()),
      /select 1 has no output name/,
    ],
    // selectOutputNames: listing both as `x.id as id` would drop `s.id`.
    [
      "a source with two selects under one output name",
      () =>
        columnsOf(
          "x",
          db
            .selectFrom("scores as s")
            .innerJoin("traces as t", "t.id", "s.trace_id")
            .select(["t.id", "s.id"]),
        ),
      /two selects share the output name "id"/,
    ],
  ])("rejects %s", (_name, build, error) => {
    expect(build).toThrow(error);
  });
});

describe("64-bit results", () => {
  const eb = expressionBuilder<{ e: ClickHouseDatabase["events"] }, "e">();
  const isError = eb("e.level", "=", literal("ERROR"));

  // ClickHouse 25.8+ (Langfuse v4 needs 25.12) sends (U)Int64 as JSON numbers.
  it("types count and length results as number", () => {
    expectTypeOf(count().expressionType).toEqualTypeOf<number | undefined>();
    expectTypeOf(countIf(isError).expressionType).toEqualTypeOf<
      number | undefined
    >();
    expectTypeOf(uniq(eb.ref("e.trace_id")).expressionType).toEqualTypeOf<
      number | undefined
    >();
    expectTypeOf(
      uniqIf(eb.ref("e.trace_id"), isError).expressionType,
    ).toEqualTypeOf<number | undefined>();
    expectTypeOf(
      uniqCombined(eb.ref("e.trace_id")).expressionType,
    ).toEqualTypeOf<number | undefined>();
    expectTypeOf(
      uniqCombinedIf(eb.ref("e.trace_id"), isError).expressionType,
    ).toEqualTypeOf<number | undefined>();
    expectTypeOf(
      cityHash64(eb.ref("e.trace_id"), eb.ref("e.span_id")).expressionType,
    ).toEqualTypeOf<number | undefined>();
    expectTypeOf(arrayLength(eb.ref("e.tags")).expressionType).toEqualTypeOf<
      number | undefined
    >();
    expectTypeOf(
      mapLength(eb.ref("e.tool_definitions")).expressionType,
    ).toEqualTypeOf<number | undefined>();
    expectTypeOf(grouping(eb.ref("e.name")).expressionType).toEqualTypeOf<
      number | undefined
    >();
    expectTypeOf(
      toUnixTimestamp64Milli(eb.ref("e.start_time")).expressionType,
    ).toEqualTypeOf<number | undefined>();
  });

  it("types a result over a Nullable date as nullable", () => {
    const latency = dateDiff(
      "millisecond",
      eb.ref("e.start_time"),
      eb.ref("e.end_time"),
    );
    expectTypeOf(latency.expressionType).toEqualTypeOf<
      number | null | undefined
    >();
    expectTypeOf(
      avgIf(eb.ref("e.total_cost"), isError).expressionType,
    ).toEqualTypeOf<number | null | undefined>();
  });

  it("types a median or quantile as nullable: NaN over no rows arrives as null", () => {
    expectTypeOf(
      medianExact(eb.ref("e.total_cost")).expressionType,
    ).toEqualTypeOf<number | null | undefined>();
    expectTypeOf(
      quantile(0.5, eb.ref("e.total_cost")).expressionType,
    ).toEqualTypeOf<number | null | undefined>();
  });

  it("types sum as its value, a template count or sum as number, any as its value", () => {
    expectTypeOf(sum(eb.ref("e.total_cost")).expressionType).toEqualTypeOf<
      number | undefined
    >();
    expectTypeOf(sum(eb.ref("e.prompt_version")).expressionType).toEqualTypeOf<
      number | null | undefined
    >();
    expectTypeOf(
      templateAggregate("count", eb.ref("e.name")).expressionType,
    ).toEqualTypeOf<number | undefined>();
    expectTypeOf(
      templateAggregate("sum", eb.ref("e.total_cost")).expressionType,
    ).toEqualTypeOf<number | undefined>();
    expectTypeOf(
      templateAggregate("any", eb.ref("e.name")).expressionType,
    ).toEqualTypeOf<string | undefined>();
  });
});

describe("literal", () => {
  it("inlines a string with its quotes doubled", () => {
    expect(renderClickhouseExpression(literal("it's"))).toBe("'it''s'");
  });

  // `t.id = 'a\' or t.id = ') or 1 = 1 --'` would end the tenancy scope.
  it("rejects a backslash, which ClickHouse reads as an escape", () => {
    expect(() =>
      compileClickhouseQuery(
        getClickhouseKysely()
          .selectFrom("traces as t")
          .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
          .select("t.id")
          .where("t.id", "=", literal("a\\")),
        projectId,
      ),
    ).toThrow(QueryCompileError);
  });

  it.each([1.5, NaN, Infinity, 2 ** 53])(
    "rejects %s as a literalInt, which writes only integer digits",
    (value) => {
      expect(() => literalInt(value)).toThrow(QueryCompileError);
    },
  );
});

describe("cast", () => {
  const scoreVariant = "Variant(Array(Float64), Array(String))";

  // The Variant lets the numeric and the string branch of `if` share a type,
  // as the formatted events export needs for its score arrays.
  it("inlines the target type so two branches of different types share it", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events as e")
      .select((eb) => [
        arrayMap(
          (name) =>
            ifElse(
              has(eb.ref("e.tags"), name),
              cast<number[] | string[]>(
                arrayMap((tag) => toFloat64(tag), [eb.ref("e.tags")]),
                scoreVariant,
              ),
              cast<number[] | string[]>(eb.ref("e.tags"), scoreVariant),
            ),
          [eb.ref("e.metadata_names")],
        ).as("scores"),
      ]);

    const { sql: compiled, params } = compileClickhouseQuery(qb, projectId);
    expect(compiled).toContain(
      "arrayMap(v -> if(has(e.tags, v), CAST(arrayMap(v1 -> toFloat64(v1), e.tags), 'Variant(Array(Float64), Array(String))'), CAST(e.tags, 'Variant(Array(Float64), Array(String))')), e.metadata_names) as scores",
    );
    expect(Object.values(params)).not.toContain(scoreVariant);
  });

  it("casts NULL for typedNull", () => {
    expect(renderClickhouseExpression(typedNull("Nullable(Int64)"))).toBe(
      "CAST(null, 'Nullable(Int64)')",
    );
  });

  it("types the result as the caller names it, unknown otherwise", () => {
    const eb = expressionBuilder<{ e: ClickHouseDatabase["events"] }, "e">();
    expectTypeOf(
      cast<number[] | string[]>(eb.ref("e.tags"), scoreVariant).expressionType,
    ).toEqualTypeOf<number[] | string[] | undefined>();
    expectTypeOf(
      cast(eb.ref("e.tags"), scoreVariant).expressionType,
    ).toEqualTypeOf<unknown>();
  });

  // `assertValueType` rejects anything but a type name with optional
  // arguments, so it catches a malformed type at the call.
  it("rejects a type that is not a type name, at the call", () => {
    const eb = expressionBuilder<{ e: ClickHouseDatabase["events"] }, "e">();
    expect(() => cast(eb.ref("e.name"), "String} or 1=1")).toThrow(
      QueryCompileError,
    );
  });
});

describe("startsWith", () => {
  it("binds a string prefix and inlines a literal one", () => {
    const { sql, params } = compileClickhouseQuery(
      getClickhouseKysely()
        .selectFrom("events as e")
        .select("e.span_id")
        .where((eb) => startsWith(eb.ref("e.name"), "caller"))
        .where((eb) => startsWith(eb.ref("e.user_id"), literal("const"))),
      projectId,
    );
    expect(sql).toMatch(/startsWith\(e\.name, \{p\d+:String\}\)/);
    expect(sql).toContain("startsWith(e.user_id, 'const')");
    expect(Object.values(params)).toContain("caller");
  });
});

describe("sha256Hex", () => {
  it("compiles a byte-ordered hex digest", () => {
    const { sql: compiled } = compileClickhouseQuery(
      getClickhouseKysely()
        .selectFrom("events as e")
        .select((eb) => sha256Hex(eb.ref("e.trace_id")).as("digest")),
      projectId,
    );
    expect(compiled).toContain(
      "select hex(SHA256(e.trace_id)) as digest from events_core as e",
    );
  });
});

describe("parametric aggregates", () => {
  it("inline their parameter before the argument list", () => {
    const { sql: compiled } = compileClickhouseQuery(
      getClickhouseKysely()
        .selectFrom("events as e")
        .select((eb) => [
          quantile(0.95, eb.ref("e.total_cost")).as("p95"),
          histogram(25, toFloat64(eb.ref("e.total_cost"))).as("h"),
        ]),
      projectId,
    );
    expect(compiled).toContain(
      "select quantile(0.95)(e.total_cost) as p95, histogram(25)(toFloat64(e.total_cost)) as h from events_core as e",
    );
  });

  it("read their argument: a truncated column routes the relation to events_full", () => {
    const { sql: compiled } = compileClickhouseQuery(
      getClickhouseKysely()
        .selectFrom("events as e")
        .select((eb) => [quantile(0.5, eb.ref("e.input_length")).as("p50")]),
      projectId,
    );
    expect(compiled).toContain("from events_full as e");
  });

  it("check the function name like any identifier", () => {
    const named = new ExpressionWrapper<ClickHouseDatabase, "events", number>(
      asOperationNode(
        ParametricAggregateNode.create(
          IdentifierNode.create("quantile(0.5)(1), x"),
          [],
          [ValueNode.createImmediate(1)],
        ),
      ),
    );
    expect(() =>
      new ClickHouseQueryCompiler().compileExpression(named.toOperationNode()),
    ).toThrow(
      'Identifier name "quantile(0.5)(1), x" is not a plain identifier',
    );
  });

  it.each([-0.1, 1.1, Number.NaN])("quantile rejects level %s", (level) => {
    expect(() => quantile(level, literal(1))).toThrow(QueryCompileError);
  });

  it.each([0, 1.5])("histogram rejects %s bins", (bins) => {
    expect(() => histogram(bins, literal(1))).toThrow(QueryCompileError);
  });
});

describe("withFill", () => {
  const from = new Date("2026-01-01T00:00:00.000Z");
  const to = new Date("2026-01-08T00:00:00.000Z");
  const daily = () =>
    getClickhouseKysely()
      .selectFrom("events as e")
      .select((eb) => [toDate(eb.ref("e.start_time")).as("day")])
      .groupBy(sql.ref("day"));

  it("fills the last order by item, before limit by and limit", () => {
    const { sql: compiled } = compileClickhouseQuery(
      daily()
        .orderBy(sql.ref("day"), "asc")
        .$call(
          withFill({
            from: toDate(from),
            to: toDate(to),
            step: interval(1, "day"),
          }),
        )
        .$call(limitBy({ count: 1, columns: () => [sql.ref("day")] }))
        .limit(10),
      projectId,
    );
    expect(compiled).toMatch(
      /order by day asc with fill from toDate\(\{p\d+:DateTime64\(3\)\}\) to toDate\(\{p\d+:DateTime64\(3\)\}\) step toIntervalDay\(1\) limit 1 by day limit \{p\d+:Int64\}$/,
    );
  });

  it("reads its bounds: a truncated column routes the relation to events_full", () => {
    const eb = expressionBuilder<{ e: ClickHouseDatabase["events"] }, "e">();
    const { sql: compiled } = compileClickhouseQuery(
      daily()
        .orderBy(sql.ref("day"), "asc")
        .$call(
          withFill({
            from: eb.ref("e.input_length"),
            to: toDate(to),
            step: interval(1, "day"),
          }),
        ),
      projectId,
    );
    expect(compiled).toContain("from events_full as e");
  });

  it("rejects a select without order by", () => {
    expect(() =>
      compileClickhouseQuery(
        daily().$call(
          withFill({
            from: toDate(from),
            to: toDate(to),
            step: interval(1, "day"),
          }),
        ),
        projectId,
      ),
    ).toThrow("WITH FILL fills the last ORDER BY item");
  });
});

describe("time buckets", () => {
  it("render the bucket of a date column and inline an interval", () => {
    const { sql: compiled } = compileClickhouseQuery(
      getClickhouseKysely()
        .selectFrom("events as e")
        .select((eb) => [
          toStartOfHour(eb.ref("e.start_time")).as("h"),
          toMonday(eb.ref("e.start_time")).as("w"),
          toStartOfMonth(eb.ref("e.start_time")).as("m"),
          toStartOfInterval(eb.ref("e.start_time"), interval(5, "minute")).as(
            "five",
          ),
          arrayJoinElements(eb.ref("e.tags")).as("tag"),
        ]),
      projectId,
    );
    expect(compiled).toContain(
      "select toStartOfHour(e.start_time) as h, toMonday(e.start_time) as w, toStartOfMonth(e.start_time) as m, toStartOfInterval(e.start_time, toIntervalMinute(5)) as five, arrayJoin(e.tags) as tag from",
    );
  });

  it("renders epoch milliseconds of an aggregated date", () => {
    const { sql: compiled } = compileClickhouseQuery(
      getClickhouseKysely()
        .selectFrom("topic_facet_summaries as s")
        .$call(withoutDedup(["topic_facet_summaries"], TEST_FIXTURE_REASON))
        .select((eb) => [
          toUnixTimestamp64Milli(eb.fn.min("s.unit_start_time")).as("fromMs"),
        ]),
      projectId,
    );
    expect(compiled).toBe(
      "select toUnixTimestamp64Milli(min(s.unit_start_time)) as fromMs from topic_facet_summaries as s where s.project_id = {p1:String}",
    );
  });

  it.each([0, 1.5])("interval rejects count %s", (count) => {
    expect(() => interval(count, "day")).toThrow(QueryCompileError);
  });
});

describe("time ranges", () => {
  const from = new Date("2026-01-01T00:00:00.000Z");
  const to = new Date("2026-01-08T00:00:00.000Z");
  const window = parseTimeWindow({ from, to }, { maxSpanMs: 7 * 86_400_000 });
  const spans = () =>
    getClickhouseKysely().selectFrom("events as e").select("e.span_id");
  type Spans = ReturnType<typeof spans>;
  const cases: {
    name: string;
    step: (qb: Spans) => Spans;
    where: string;
    params: string[];
  }[] = [
    {
      name: "within: half-open",
      step: (qb) => qb.$call(within(column("e.start_time"), window)),
      where:
        "e.project_id = {p1:String} and e.start_time >= {p2:DateTime64(6)} and e.start_time < {p3:DateTime64(6)}",
      params: ["2026-01-01 00:00:00.000", "2026-01-08 00:00:00.000"],
    },
    {
      name: "within: inclusive end",
      step: (qb) =>
        qb.$call(
          within((eb) => eb.ref("e.start_time"), window, { end: "inclusive" }),
        ),
      where:
        "e.project_id = {p1:String} and e.start_time >= {p2:DateTime64(6)} and e.start_time <= {p3:DateTime64(6)}",
      params: ["2026-01-01 00:00:00.000", "2026-01-08 00:00:00.000"],
    },
  ];

  it.each(cases)("$name", ({ step, where, params }) => {
    const compiled = compileClickhouseQuery(step(spans()), projectId);
    expect(compiled.sql).toBe(
      `select e.span_id from events_core as e where ${where}`,
    );
    expect(Object.values(compiled.params).slice(1)).toEqual(params);
  });
});

describe("grouping sets", () => {
  const traces = () =>
    getClickhouseKysely()
      .selectFrom("traces as t")
      .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON));

  it("groups by each set and reads which keys a row rolled up", () => {
    const { sql: compiled } = compileClickhouseQuery(
      traces()
        .select((eb) => [
          "t.id",
          grouping(eb.ref("t.environment")).as("g"),
          grouping(eb.ref("t.id"), eb.ref("t.environment")).as("g2"),
          count().as("n"),
        ])
        .groupBy((eb) => [
          groupingSets([
            [eb.ref("t.id"), eb.ref("t.environment")],
            [eb.ref("t.id")],
          ]),
        ]),
      projectId,
    );
    expect(compiled).toBe(
      "select t.id, grouping(t.environment) as g, grouping(t.id, t.environment) as g2, count() as n from traces as t where t.project_id = {p1:String} group by grouping sets ((t.id, t.environment), (t.id))",
    );
  });

  // The compiler emits GROUPING SETS only as the one item of a GROUP BY.
  it.each([
    [
      "in the select list",
      () => traces().select((eb) => groupingSets([[eb.ref("t.id")]]).as("x")),
    ],
    [
      "in WHERE",
      () =>
        traces()
          .select("t.id")
          .where((eb) => eb(groupingSets([[eb.ref("t.id")]]), "=", 1)),
    ],
    [
      "in HAVING",
      () =>
        traces()
          .select("t.id")
          .groupBy("t.id")
          .having((eb) => eb(groupingSets([[eb.ref("t.id")]]), "=", 1)),
    ],
    [
      "in ORDER BY",
      () =>
        traces()
          .select("t.id")
          .orderBy((eb) => groupingSets([[eb.ref("t.id")]])),
    ],
    [
      "beside a plain GROUP BY key",
      () =>
        traces()
          .select("t.id")
          .groupBy((eb) => [
            eb.ref("t.id"),
            groupingSets([[eb.ref("t.environment")]]),
          ]),
    ],
    [
      "as a key of another grouping set",
      () =>
        traces()
          .select("t.id")
          .groupBy((eb) => [
            groupingSets([[groupingSets([[eb.ref("t.id")]])]]),
          ]),
    ],
  ])("rejects GROUPING SETS %s", (_slot, build) => {
    expect(() => compileClickhouseQuery(build(), projectId)).toThrow(
      "GROUPING SETS compiles only as the one item of a GROUP BY",
    );
  });

  it("rejects GROUPING SETS without a set", () => {
    expect(() =>
      traces()
        .select("t.id")
        .groupBy(() => [groupingSets([])]),
    ).toThrow("groupingSets needs at least one set");
  });

  it.each([
    ["rollup", rollup],
    ["cube", cube],
  ] as const)("compiles %s over its key list", (form, helper) => {
    const { sql: compiled } = compileClickhouseQuery(
      traces()
        .select((eb) => [
          "t.id",
          grouping(eb.ref("t.id"), eb.ref("t.environment")).as("g"),
          count().as("n"),
        ])
        .groupBy((eb) => [helper([eb.ref("t.id"), eb.ref("t.environment")])]),
      projectId,
    );
    expect(compiled).toBe(
      `select t.id, grouping(t.id, t.environment) as g, count() as n from traces as t where t.project_id = {p1:String} group by ${form}(t.id, t.environment)`,
    );
  });

  // The placement check's error names the node's form.
  it.each([
    ["ROLLUP", rollup],
    ["CUBE", cube],
  ] as const)("rejects %s beside a plain GROUP BY key", (label, helper) => {
    expect(() =>
      compileClickhouseQuery(
        traces()
          .select("t.id")
          .groupBy((eb) => [eb.ref("t.id"), helper([eb.ref("t.environment")])]),
        projectId,
      ),
    ).toThrow(`${label} compiles only as the one item of a GROUP BY`);
  });

  it.each([
    ["rollup", rollup],
    ["cube", cube],
  ] as const)("rejects %s without a key", (form, helper) => {
    expect(() => helper([])).toThrow(`${form} needs at least one key`);
  });

  it("rejects a rollup node over more than one key list", () => {
    const [a, b] = [ValueNode.create(1), ValueNode.create(2)];
    expect(() => GroupingSetsNode.create("rollup", [[a], [b]])).toThrow(
      "rollup takes one key list, got 2",
    );
  });
});
