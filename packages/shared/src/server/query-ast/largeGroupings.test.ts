import { describe, expect, it } from "vitest";

import { compileClickhouseQuery, type ClickhouseCompilable } from "./compile";
import { getClickhouseKysely } from "./dialect";
import { QueryCompileError } from "./errors";
import {
  aliasRef,
  anyValue,
  arrayDistinct,
  arrayFilter,
  arrayJoin,
  arrayMap,
  firstMetadataValue,
  lengthUTF8,
  limitBy,
  mapFromArrays,
  literal,
  lowerUTF8,
  mapKeys,
  mapValue,
  mapValues,
  metadataValue,
  rollup,
  toBool,
  tupleElement,
} from "./extensions";
import { LargeGroupingPlugin } from "./largeGroupings";
import { applyPassOnly } from "./__tests__/passHarness";

// The large-grouping pass alone: a GROUP BY, DISTINCT, DISTINCT ON, LIMIT BY
// or PARTITION BY key that carries a metadata value or payload column throws,
// unless the compile opts in.

const db = getClickhouseKysely();
const events = () => db.selectFrom("events as e");
const ownerKey = literal("owner");

const check = (query: ClickhouseCompilable, allow = false) =>
  applyPassOnly(query, new LargeGroupingPlugin(allow));

/** A select of `e.name as v` UNIONed with `e.input as v`, as relation `u`. */
const unionWithInput = () =>
  events()
    .select("e.name as v")
    .unionAll(events().select("e.input as v"))
    .as("u");

const REJECTED: [string, string, () => ClickhouseCompilable][] = [
  [
    "a GROUP BY column",
    "GROUP BY key reads e.input",
    () => events().select("e.trace_id").groupBy("e.input"),
  ],
  [
    "a GROUP BY metadata lookup (carried through ArrayIndexNode)",
    "GROUP BY key reads e.metadata_values",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) =>
          firstMetadataValue(
            eb.ref("e.metadata_names"),
            eb.ref("e.metadata_values"),
            ownerKey,
          ),
        ),
  ],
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
    "a GROUP BY FROM-subquery column (resolved to the subquery's item)",
    "GROUP BY key reads e.output",
    () =>
      db
        .selectFrom(events().select("e.output as o").as("s"))
        .select("s.o")
        .groupBy("s.o"),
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
    "a GROUP BY CTE column",
    "GROUP BY key reads e.tool_calls",
    () =>
      db
        .with("c", () => events().select("e.tool_calls as calls"))
        .selectFrom("c")
        .select("c.calls")
        .groupBy("c.calls"),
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
    "a positional GROUP BY key (resolved to the select item at that position)",
    "GROUP BY key reads e.input",
    () => events().select(["e.trace_id", "e.input"]).groupBy(literal(2)),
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
    "a LIMIT BY key",
    "LIMIT BY key reads e.output",
    () =>
      events()
        .select("e.span_id")
        .$call(limitBy({ count: 1, columns: (eb) => [eb.ref("e.output")] })),
  ],
  [
    "a SELECT DISTINCT item",
    "DISTINCT key reads e.input",
    () => events().select(["e.trace_id", "e.input"]).distinct(),
  ],
  [
    "a DISTINCT ON key",
    "DISTINCT ON key reads e.input",
    () => events().select("e.trace_id").distinctOn("e.input"),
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
    "a scores metadata value",
    "GROUP BY key reads s.metadata",
    () =>
      db
        .selectFrom("scores as s")
        .select("s.name")
        .groupBy((eb) => mapValue(eb.ref("s.metadata"), ownerKey)),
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
    "the values of a map (mapValues is not a non-carrying call)",
    "GROUP BY key reads e.tool_definitions",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) => mapValues(eb.ref("e.tool_definitions"))),
  ],
  [
    "the keys of a map built from metadata values (mapKeys over a non-column)",
    "GROUP BY key reads e.metadata_values",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) =>
          mapKeys(
            mapFromArrays(
              eb.ref("e.metadata_values"),
              eb.ref("e.metadata_names"),
            ),
          ),
        ),
  ],
  [
    "a pass-through function not on the non-carrying list",
    "GROUP BY key reads e.input",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) => lowerUTF8(eb.ref("e.input"))),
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
    "a CTE column named by position in the CTE's column list",
    "GROUP BY key reads e.tool_calls",
    () =>
      db
        .with("c(a, b)", () =>
          events().select(["e.tool_calls as b", "e.trace_id as a"]),
        )
        .selectFrom("c")
        .select("c.a")
        .groupBy("c.a"),
  ],
  [
    "a scalar subquery key",
    "GROUP BY key reads e2.output",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) =>
          eb.selectFrom("events as e2").select("e2.output").limit(1),
        ),
  ],
];

const ALLOWED: [string, () => ClickhouseCompilable][] = [
  [
    "metadata keys",
    () => events().select("e.trace_id").groupBy("e.metadata_names"),
  ],
  [
    "an ARRAY JOIN alias over the distinct metadata keys",
    () =>
      events()
        .$call(
          arrayJoin((eb) => ({
            key: arrayDistinct(eb.ref("e.metadata_names")),
          })),
        )
        .select(aliasRef("key").as("name"))
        .groupBy(aliasRef("key")),
  ],
  [
    "map keys (mapKeys is a non-carrying call)",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) => mapKeys(eb.ref("e.tool_definitions"))),
  ],
  [
    "a comparison of a metadata value, grouped through its alias",
    () =>
      db
        .selectFrom("scores as s")
        .select((eb) =>
          toBool(
            eb(mapValue<string>(eb.ref("s.metadata"), ownerKey), "=", "true"),
          ).as("flag"),
        )
        .groupBy("flag"),
  ],
  [
    "the length of a payload",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) => lengthUTF8(eb.ref("e.input"))),
  ],
  [
    "an alias that reads the relation column of its own name",
    () => events().select(aliasRef("name").as("name")).groupBy("name"),
  ],
  [
    "nested lambdas over metadata keys, reading both parameters",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) =>
          arrayMap(
            (name) =>
              arrayFilter((tag) => eb(tag, "=", name), [eb.ref("e.tags")]),
            [eb.ref("e.metadata_names")],
          ),
        ),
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
    "a NOT of a payload",
    () =>
      events()
        .select("e.trace_id")
        .groupBy((eb) => eb.not(eb.ref("e.input"))),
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

  it.each(REJECTED)("accepts %s with the opt-in", (_name, _message, query) => {
    expect(() => check(query(), true)).not.toThrow();
  });

  it.each(ALLOWED)("accepts %s", (_name, query) => {
    expect(() => check(query())).not.toThrow();
  });

  it("throws when a key names neither a column nor an alias", () => {
    expect(() =>
      check(events().select("e.trace_id").groupBy(aliasRef("missing"))),
    ).toThrow('cannot resolve "missing"');
  });

  it("throws when a star column exists in two of its relations", () => {
    const joined = db
      .selectFrom("events as e")
      .innerJoin("scores as s", "s.trace_id", "e.trace_id")
      .selectAll()
      .as("x");
    expect(() =>
      check(db.selectFrom(joined).select("x.trace_id").groupBy("x.name")),
    ).toThrow('cannot resolve "name"');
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
