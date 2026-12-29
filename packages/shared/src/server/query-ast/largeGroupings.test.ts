import { sql } from "kysely";
import { describe, expect, it } from "vitest";

import {
  AI_GATEWAY_KEY_ID_METADATA_KEY,
  AI_GATEWAY_KEY_OWNER_USER_ID_METADATA_KEY,
} from "../../features/ai-gateway/constants";

import { compileClickhouseQuery, type ClickhouseCompilable } from "./compile";
import { getClickhouseKysely } from "./dialect";
import { QueryCompileError } from "./errors";
import {
  aliasRef,
  anyValue,
  arrayJoin,
  arrayElement,
  arrayMap,
  firstMetadataValue,
  indexOf,
  lengthUTF8,
  limitBy,
  mapFromArrays,
  literal,
  literalInt,
  lowerUTF8,
  mapKeys,
  metadataValue,
  quantile,
  rollup,
  tupleElement,
} from "./extensions";
import { LargeGroupingPlugin } from "./largeGroupings";
import { applyPassOnly } from "./__tests__/passHarness";

// The large-grouping pass alone: a GROUP BY, DISTINCT, DISTINCT ON, LIMIT BY
// or PARTITION BY key that carries a metadata value or payload column throws,
// unless the compile opts in.

const db = getClickhouseKysely();
const events = () => db.selectFrom("events as e");

const check = (query: ClickhouseCompilable) =>
  applyPassOnly(query, new LargeGroupingPlugin(false));

/** A select of `e.name as v` UNIONed with `e.input as v`, as relation `u`. */
const unionWithInput = () =>
  events()
    .select("e.name as v")
    .unionAll(events().select("e.input as v"))
    .as("u");

const REJECTED: [string, string, () => ClickhouseCompilable][] = [
  [
    "a GROUP BY select alias (resolved to its select-list item)",
    "GROUP BY key reads e.metadata_values",
    () =>
      events()
        .select((eb) =>
          metadataValue(
            eb.ref("e.metadata_names"),
            eb.ref("e.metadata_values"),
            "model",
          ).as("model"),
        )
        .groupBy("model"),
  ],
  [
    "a GROUP BY ARRAY JOIN alias (resolved to its array)",
    "GROUP BY key reads e.metadata_values",
    () =>
      events()
        .$call(arrayJoin((eb) => ({ v: eb.ref("e.metadata_values") })))
        .select(aliasRef("v").as("value"))
        .groupBy(aliasRef("v")),
  ],
  [
    "a FROM subquery's own GROUP BY key",
    "GROUP BY key reads e.input",
    () =>
      db
        .selectFrom(
          events()
            .select((eb) => eb.fn.count("e.span_id").as("n"))
            .groupBy("e.input")
            .as("s"),
        )
        .select("s.n"),
  ],
  [
    "a GROUP BY subquery column that an aggregate passes through (any)",
    "GROUP BY key reads e.input",
    () =>
      db
        .selectFrom(
          events()
            .select((eb) => anyValue(eb.ref("e.input")).as("i"))
            .groupBy("e.span_id")
            .as("s"),
        )
        .select("s.i")
        .groupBy("s.i"),
  ],
  [
    "a GROUP BY column of a subquery's * (resolved to its relation)",
    "GROUP BY key reads scores.metadata",
    () =>
      db
        .selectFrom(db.selectFrom("scores").selectAll().as("s"))
        .select("s.id")
        .groupBy("s.metadata"),
  ],
  [
    "a GROUP BY UNION column carried by a later branch only",
    "GROUP BY key reads e.input",
    () => db.selectFrom(unionWithInput()).select("u.v").groupBy("u.v"),
  ],
  [
    "a GROUP BY column of a subquery's * over a UNION",
    "GROUP BY key reads e.input",
    () =>
      db
        .selectFrom(db.selectFrom(unionWithInput()).selectAll("u").as("x"))
        .select("x.v")
        .groupBy("x.v"),
  ],
  [
    "a GROUP BY subquery column that a parametric aggregate passes through",
    "GROUP BY key reads e.input",
    () =>
      db
        .selectFrom(
          events()
            .select((eb) => quantile(0.5, eb.ref("e.input")).as("q"))
            .groupBy("e.trace_id")
            .as("s"),
        )
        .select("s.q")
        .groupBy("s.q"),
  ],
  [
    "a raw column reference",
    "GROUP BY key reads e.input",
    () => events().select("e.trace_id").groupBy(sql.ref("e.input")),
  ],
  [
    "a column inside a value-list operand",
    "GROUP BY key reads e.input",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) => eb(eb.ref("e.name"), "||", [eb.ref("e.input")])),
  ],
  [
    "a ROLLUP key",
    "GROUP BY key reads e.output",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) => rollup([eb.ref("e.trace_id"), eb.ref("e.output")])),
  ],
  [
    "a SELECT DISTINCT item",
    "DISTINCT key reads e.input",
    () => events().select(["e.trace_id", "e.input"]).distinct(),
  ],
  [
    "a window PARTITION BY key",
    "PARTITION BY key reads e.input",
    () =>
      events().select((eb) =>
        eb.fn
          .count("e.span_id")
          .over((over) => over.partitionBy("e.input"))
          .as("n"),
      ),
  ],
  [
    "a traces payload column",
    "GROUP BY key reads t.input",
    () => db.selectFrom("traces as t").select("t.id").groupBy("t.input"),
  ],
  [
    "a topics metadata column",
    "GROUP BY key reads t.metadata",
    () => db.selectFrom("topics as t").select("t.id").groupBy("t.metadata"),
  ],
  [
    "a topic facet summary metadata column",
    "GROUP BY key reads f.metadata",
    () =>
      db
        .selectFrom("topic_facet_summaries as f")
        .select("f.trace_id")
        .groupBy("f.metadata"),
  ],
  [
    "the keys of a CTE's map column built from metadata values",
    "GROUP BY key reads e.metadata_values",
    () =>
      db
        .with("c", () =>
          events().select((eb) =>
            mapFromArrays(
              eb.ref("e.metadata_values"),
              eb.ref("e.metadata_names"),
            ).as("m"),
          ),
        )
        .selectFrom("c")
        .select("c.m")
        .groupBy((eb) => mapKeys(eb.ref("c.m"))),
  ],
  [
    "the events_truncated relation",
    "GROUP BY key reads e.experiment_item_expected_output",
    () =>
      db
        .selectFrom("events_truncated as e")
        .select("e.trace_id")
        .groupBy("e.experiment_item_expected_output"),
  ],
  [
    "a lambda body over a large array (the array argument carries)",
    "GROUP BY key reads e.experiment_metadata_values",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) =>
          arrayMap(
            (v) => lowerUTF8(v),
            [eb.ref("e.experiment_metadata_values")],
          ),
        ),
  ],
  [
    "a CTE column whose name is also a lambda parameter of the key",
    "GROUP BY key reads traces.metadata",
    () =>
      db
        .with("c", () =>
          db.selectFrom("traces").select(["metadata as m", "tags as t"]),
        )
        .selectFrom("c")
        .select("c.t")
        .groupBy((eb) =>
          arrayMap(() => eb.ref("c.m"), [eb.ref("c.t")], {
            params: ["metadata"],
          }),
        ),
  ],
  [
    "a subquery's key over a * of its relation, named like an enclosing alias",
    "GROUP BY key reads t.input",
    () =>
      db
        .selectFrom(
          db
            .selectFrom(db.selectFrom("traces as t").selectAll("t").as("q"))
            .select((eb) => eb.fn.countAll().as("c"))
            .groupBy("input")
            .as("x"),
        )
        .select(["x.c", literal(1).as("input")]),
  ],
  [
    "a column of a nested UNION's third branch",
    "GROUP BY key reads t3.input",
    () =>
      db
        .with("c", () =>
          db
            .selectFrom("traces as t1")
            .select("t1.session_id as k")
            .unionAll(
              db
                .selectFrom("traces as t2")
                .select("t2.session_id as k")
                .unionAll(
                  db.selectFrom("traces as t3").select("t3.input as k"),
                ),
            ),
        )
        .selectFrom("c")
        .select("c.k")
        .groupBy("c.k"),
  ],
  [
    "a metadata value of a key not declared short",
    "GROUP BY key reads e.metadata_values",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) =>
          firstMetadataValue(
            eb.ref("e.metadata_names"),
            eb.ref("e.metadata_values"),
            literal(AI_GATEWAY_KEY_ID_METADATA_KEY),
          ),
        ),
  ],
  [
    "a short key's position into another large array (not a metadata lookup)",
    "GROUP BY key reads e.experiment_metadata_values",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) =>
          arrayElement(
            eb.ref("e.experiment_metadata_values"),
            indexOf(
              eb.ref("e.metadata_names"),
              literal(AI_GATEWAY_KEY_OWNER_USER_ID_METADATA_KEY),
            ),
          ),
        ),
  ],
  [
    "a short key's lookup over a subquery that outputs a large column as metadata_values",
    "GROUP BY key reads e.experiment_metadata_values",
    () =>
      db
        .selectFrom(
          events()
            .select([
              "e.metadata_names",
              "e.experiment_metadata_values as metadata_values",
            ])
            .as("x"),
        )
        .select("x.metadata_names")
        .groupBy((eb) =>
          firstMetadataValue(
            eb.ref("x.metadata_names"),
            eb.ref("x.metadata_values"),
            literal(AI_GATEWAY_KEY_OWNER_USER_ID_METADATA_KEY),
          ),
        ),
  ],
];

const ALLOWED: [string, () => ClickhouseCompilable][] = [
  [
    "a short metadata key's value (firstMetadataValue, through its alias)",
    () =>
      events()
        .select((eb) =>
          firstMetadataValue(
            eb.ref("e.metadata_names"),
            eb.ref("e.metadata_values"),
            literal(AI_GATEWAY_KEY_OWNER_USER_ID_METADATA_KEY),
          ).as("owner"),
        )
        .groupBy("owner"),
  ],
  [
    "a short metadata key's value (metadataValue)",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) =>
          metadataValue(
            eb.ref("e.metadata_names"),
            eb.ref("e.metadata_values"),
            AI_GATEWAY_KEY_OWNER_USER_ID_METADATA_KEY,
          ),
        ),
  ],
  [
    "metadata keys",
    () => events().select("e.trace_id").groupBy("e.metadata_names"),
  ],
  [
    "an ARRAY JOIN alias named like the column it unnests",
    () =>
      events()
        .$call(
          arrayJoin((eb) => ({ metadata_names: eb.ref("metadata_names") })),
        )
        .select("e.trace_id")
        .groupBy(aliasRef("metadata_names")),
  ],
  [
    "the length of a payload",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) => lengthUTF8(eb.ref("e.input"))),
  ],
  [
    "a tuple element of a lambda parameter",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) =>
          arrayMap(
            (skill) => tupleElement<string>(skill, "skillName"),
            [eb.ref("e.skills_resource_loaded")],
            { params: ["skill"] },
          ),
        ),
  ],
  [
    "a bare comparison of a payload",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) => eb("e.input", "=", "x")),
  ],
  [
    "a BETWEEN of a payload",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) => eb.between("e.input", "a", "b")),
  ],
  [
    "a NOT of a payload",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) => eb.not(eb.ref("e.input"))),
  ],
  [
    "an enclosing select's alias inside the key's lambda, whose parameter its column names",
    () =>
      db.selectFrom("traces").select((eb) => [
        "metadata as m",
        eb
          .selectFrom("traces as i")
          .select((inner) => inner.fn.countAll().as("n"))
          .groupBy((inner) =>
            arrayMap(() => aliasRef("m"), [inner.ref("i.tags")], {
              params: ["metadata"],
            }),
          )
          .limit(1)
          .as("n"),
      ]),
  ],
  [
    "a subquery column that counts a payload",
    () =>
      db
        .selectFrom(
          events()
            .select((eb) => eb.fn.count("e.input").as("n"))
            .groupBy("e.trace_id")
            .as("s"),
        )
        .select("s.n")
        .groupBy("s.n"),
  ],
  [
    "an outer key over a subquery whose window partitions by its own column",
    () =>
      db
        .selectFrom(
          events()
            .select((eb) =>
              eb.fn
                .count("e.span_id")
                .over((over) => over.partitionBy("e.trace_id"))
                .as("n"),
            )
            .as("s"),
        )
        .select("s.n")
        .groupBy("s.n"),
  ],
];

describe("large-grouping pass alone", () => {
  it.each(REJECTED)("rejects %s", (_name, message, query) => {
    expect(() => check(query())).toThrow(QueryCompileError);
    expect(() => check(query())).toThrow(message);
    expect(() => check(query())).toThrow("allowLargeGroupings: true");
  });

  it.each(ALLOWED)("accepts %s", (_name, query) => {
    expect(() => check(query())).not.toThrow();
  });

  const twoColumns = () => events().select(["e.trace_id", "e.input"]);
  it.each<[string, () => ClickhouseCompilable]>([
    ["GROUP BY 2", () => twoColumns().groupBy(literal(2))],
    [
      "LIMIT BY (2)",
      () =>
        twoColumns().$call(
          limitBy({ count: 1, columns: (eb) => [eb.parens(literalInt(2))] }),
        ),
    ],
    [
      "DISTINCT ON - 1",
      () => twoColumns().distinctOn((eb) => eb.neg(literalInt(1))),
    ],
  ])("throws on a key that names no column: %s", (_name, query) => {
    expect(() => check(query())).toThrow("names no column or alias");
  });

  it("throws on a key read by position through a star in a UNION branch", () => {
    const query = db
      .selectFrom(
        db
          .selectFrom(events().select("e.trace_id as a").as("q"))
          .selectAll("q")
          .unionAll(events().select("e.trace_id as a"))
          .as("u"),
      )
      .select("u.a")
      .groupBy("u.a");
    expect(() => check(query)).toThrow("hides the column's position");
  });

  // ClickHouse would reject both; the pass must throw, not overflow the stack.
  const selfReading = db.$extendTables<{ c: { a: string } }>();
  it.each<[string, () => ClickhouseCompilable]>([
    [
      "an alias read through its own name as a qualifier",
      () => events().select(aliasRef("v.x").as("v")).groupBy(aliasRef("v")),
    ],
    [
      "a CTE that reads itself",
      () =>
        selfReading
          .with("c", (qb) => qb.selectFrom("c").select("c.a as a"))
          .selectFrom("c")
          .select("c.a")
          .groupBy("c.a"),
    ],
  ])("throws on a resolution cycle: %s", (_name, query) => {
    expect(() => check(query())).toThrow(QueryCompileError);
    expect(() => check(query())).toThrow("cycle");
  });

  it.each<[string, string, () => ClickhouseCompilable]>([
    [
      "a missing name",
      "missing",
      () => events().select("e.trace_id").groupBy(aliasRef("missing")),
    ],
    [
      "a subquery column it does not output",
      "s.missing",
      () =>
        db
          .selectFrom(events().select("e.trace_id").as("s"))
          .select("s.trace_id")
          .groupBy(aliasRef("s.missing")),
    ],
    [
      // A CTE body sees none of the declaring select's aliases.
      "a name only the CTE's declaring select aliases",
      "m",
      () =>
        db
          .with("c", () =>
            db
              .selectFrom("traces as t")
              .select((eb) => eb.fn.countAll().as("n"))
              .groupBy(aliasRef("m")),
          )
          .selectFrom("traces as r")
          .select("r.metadata as m"),
    ],
  ])(
    "throws when a key names neither a column nor an alias: %s",
    (_name, name, query) => {
      expect(() => check(query())).toThrow(`cannot resolve "${name}"`);
    },
  );

  it("throws on a scalar subquery key, even one shadowing an outer alias", () => {
    expect(() =>
      check(
        db
          .selectFrom("scores as s")
          .select("s.id")
          .groupBy((eb) =>
            eb.selectFrom("events as s").select("s.input").limit(1),
          ),
      ),
    ).toThrow("cannot read a scalar subquery");
  });
});

describe("compileClickhouseQuery runs the large-grouping pass", () => {
  const query = () => events().select("e.trace_id").groupBy("e.input");

  it("rejects a large key without the opt-in and compiles it with it", () => {
    expect(() => compileClickhouseQuery(query(), "project")).toThrow(
      "GROUP BY key reads e.input",
    );
    expect(
      compileClickhouseQuery(query(), "project", "p", {
        allowLargeGroupings: true,
      }).sql,
    ).toContain("group by e.input");
  });
});
